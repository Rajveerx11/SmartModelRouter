import { X509Certificate } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer, request } from "node:https";
import { dirname, resolve } from "node:path";
import type { IncomingMessage } from "node:http";
import { TLSSocket } from "node:tls";
import { z } from "zod";
import { identifier } from "./contract.js";
import { check, HostError } from "./live.js";
import { releasedPolicy } from "./rollout.js";
import { resolveTeam } from "./team.js";

const limit = 1_048_576;
const file = z.string().trim().min(1);
const certificates = { caFile: file, certFile: file, keyFile: file };
const service = z.strictObject({
  ...certificates, membersFile: file,
  // Read one policy file, or the staged releases written by `smr rollout`.
  policyFile: file.optional(), policyStore: file.optional(),
  host: z.string().min(1).default("127.0.0.1"), port: z.int().min(0).max(65535).default(8443),
}).refine(s => (s.policyFile === undefined) !== (s.policyStore === undefined));
const client = z.strictObject({
  ...certificates, endpoint: z.string().url(), organization: identifier, project: identifier,
});
export const fingerprint256 = z.string().regex(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
const directory = z.strictObject({
  organization: identifier,
  members: z.array(z.strictObject({
    fingerprint256,
    executionProjects: z.array(identifier).max(512).default([]),
    team: identifier, projects: z.array(identifier).min(1).max(512), sensitive: z.boolean().default(false),
  })),
}).refine(d => new Set(d.members.map(m => m.fingerprint256)).size === d.members.length);
const response = z.strictObject({ team: identifier, sensitive: z.boolean(), policy: z.unknown() });

function read(path: string) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > limit) throw new Error("Invalid file");
  return readFileSync(path);
}
export function readJson(path: string): unknown {
  return JSON.parse(read(path).toString("utf8"));
}
function tlsFiles(base: string, paths: Record<keyof typeof certificates, string>) {
  return {
    ca: read(resolve(base, paths.caFile)), cert: read(resolve(base, paths.certFile)),
    key: read(resolve(base, paths.keyFile)), rejectUnauthorized: true,
  };
}

// One organization per service. Re-read membership and policy on each
// request so removing a grant takes effect without restarting the service.
export function managedServer(path: string) {
  const config = service.parse(readJson(path));
  const base = dirname(path);
  const tls = {
    ...tlsFiles(base, config), requestCert: true, handshakeTimeout: 5000,
    headersTimeout: 5000, requestTimeout: 10000,
  };
  function grant(fingerprint: string, organization: string, project: string) {
    const roster = directory.parse(readJson(resolve(base, config.membersFile)));
    const member = roster.members.find(m => m.fingerprint256 === fingerprint);
    if (organization !== roster.organization || !member?.projects.includes(project)) throw new Error();
    const scope = { organization, team: member.team, project };
    const policy = config.policyStore === undefined ? readJson(resolve(base, config.policyFile!))
      : releasedPolicy(resolve(base, config.policyStore), member.team);
    const { document } = resolveTeam(policy, scope);
    return { document, scope, sensitive: member.sensitive, canExecute: member.executionProjects.includes(project) };
  }
  return { tls, host: config.host, port: config.port, grant };
}

export function peer(req: IncomingMessage) {
  if (!(req.socket instanceof TLSSocket) || !req.socket.authorized) throw new Error();
  return req.socket.getPeerCertificate().fingerprint256;
}

export function createPolicyService(path: string) {
  const { tls, host, port, grant } = managedServer(path);
  const server = createServer(tls, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Connection", "close");
    try {
      const route = /^\/v1\/policy\/([^/]+)\/([^/]+)$/.exec(req.url ?? "");
      if (req.method !== "GET" || !route ||
          req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) !== 0)
        throw new Error();
      const organization = identifier.parse(route[1]);
      const project = identifier.parse(route[2]);
      const { document, scope: { team }, sensitive } = grant(peer(req), organization, project);
      // Return only the applicable rows. Never expose the employee directory.
      const policy = {
        ...document, teams: document.teams.filter(t => t.id === team),
        projects: document.projects.filter(p => p.id === project).map(p => ({ ...p, teams: [team] })),
      };
      const body = JSON.stringify({ team, sensitive, policy });
      if (Buffer.byteLength(body) > limit) throw new Error();
      res.writeHead(200, { "Content-Type": "application/json" }).end(body);
    } catch {
      res.writeHead(403).end();
    }
  });
  return { server, host, port };
}

// Use a fresh mutually authenticated connection for each check, no redirects.
export function fetchManaged(url: URL, tls: ReturnType<typeof tlsFiles>, body?: string): Promise<unknown> {
  return new Promise((accept, reject) => {
    const options = body === undefined ? { method: "GET" } : {
      method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
    };
    const req = request(url, { ...tls, ...options, agent: false,
      signal: AbortSignal.timeout(body === undefined ? 5000 : 125_000) }, res => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("error", reject);
      if (res.statusCode !== 200) {
        res.destroy();
        return reject(new Error());
      }
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) return res.destroy(new Error());
        chunks.push(chunk);
      });
      res.on("end", () => {
        try { accept(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
        catch { reject(new Error()); }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

export function managedClient(path: string) {
  const config = client.parse(readJson(path));
  const url = new URL(config.endpoint);
  check(url.protocol === "https:" && !url.username && !url.password &&
    url.pathname === "/" && !url.search && !url.hash, "Invalid endpoint");
  return { url, tls: tlsFiles(dirname(path), config), organization: config.organization, project: config.project };
}

export async function readManaged(path: string) {
  try {
    const { url, tls, organization, project } = managedClient(path);
    const identity = new X509Certificate(tls.cert).fingerprint256;
    url.pathname = "/v1/policy/" + organization + "/" + project;
    const grant = response.parse(await fetchManaged(url, tls));
    return {
      source: [url.origin, identity], sensitive: grant.sensitive,
      ...resolveTeam(grant.policy, { organization, team: grant.team, project }),
    };
  } catch {
    throw new HostError("Managed access unavailable. Check the service, employee certificate and project grant.");
  }
}
