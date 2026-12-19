import { memoryAudit, type ExecutionAudit } from "./audit.js";
import { randomUUID } from "node:crypto";
import { createServer } from "node:https";
import type { IncomingMessage } from "node:http";
import { z } from "zod";
import { identifier, modelKey, request } from "./contract.js";
import { fetchManaged, managedClient, managedServer, peer } from "./managed.js";
import { prepareTeamSelection, type TeamScope, type TeamSnapshot } from "./team.js";

const bytes = 1_048_576;
const lifetime = 120_000;
const ticket = z.uuid();
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("preview"), text: request.shape.task.shape.text }),
  z.strictObject({ action: z.literal("confirm"), ticket, model: modelKey }),
  z.strictObject({ action: z.literal("cancel"), ticket }),
]);
const catalog = request
  .pick({ harness: true, models: true, allowedProviders: true, active: true })
  .extend({ session: z.string().min(1) });
export type Principal = TeamScope & { fingerprint256: string };

// Only fixed failure codes may cross the worker boundary. Never forward provider errors.
const evidenceCode = z.enum(["MODEL_ATTRIBUTION_UNAVAILABLE", "THREAD_USAGE_UNAVAILABLE"]);
export class MissingExecutionEvidence extends Error {
  constructor(readonly code: z.infer<typeof evidenceCode>) {
    super();
  }
}

export interface ExecutionHost {
  inspect(principal: Principal, signal: AbortSignal): Promise<z.input<typeof catalog>>;
  // The implementation owns the credential and must enforce an isolated,
  // tool-free session, exact model, and no fallback or automatic retries.
  execute(job: {
    principal: Principal;
    // Revalidate the grant just before sending text after asynchronous provider setup.
    assertCurrent(): void;
    model: string;
    text: string;
    session: string;
    signal: AbortSignal;
  }): Promise<{ model: string; output: string }>;
}

const common = {
  version: z.int().min(1).max(1),
  policyVersion: identifier,
  requestId: z.uuid(),
  state: request.shape.task.shape.previous.unwrap(),
  reviewRequired: z.boolean(),
  code: identifier,
  reason: z.string().min(1),
};
const decision = z.discriminatedUnion("decision", [
  z.strictObject({
    ...common,
    decision: z.literal("recommend"),
    model: modelKey,
    alternatives: z.array(modelKey).max(511),
  }),
  z.strictObject({ ...common, decision: z.enum(["abstain", "clarify"]) }),
]);
const response = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("preview"), result: decision, ticket: ticket.nullable() }),
  z.strictObject({ status: z.literal("completed"), model: modelKey, output: z.string().min(1) }),
  z.strictObject({ status: z.literal("unconfirmed"), code: evidenceCode.optional() }),
  z.strictObject({ status: z.enum(["cancelled", "denied", "busy"]) }),
]);
export type ExecutionAction = z.input<typeof action>;
export type ExecutionReply = z.output<typeof response>;

function prepare(initial: TeamSnapshot) {
  let current = initial;
  const choice = prepareTeamSelection(() => current);
  return {
    result: choice.result,
    confirm(snapshot: TeamSnapshot, model: string) {
      current = snapshot;
      return choice.confirm(model);
    },
  };
}

async function body(req: IncomingMessage) {
  if (
    req.headers["content-type"]?.split(";")[0]?.trim() !== "application/json" ||
    req.headers["content-encoding"] ||
    Number(req.headers["content-length"]) > bytes
  )
    throw new Error();
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    if ((length += chunk.length) > bytes) throw new Error();
    chunks.push(chunk);
  }
  return action.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
}

type Pending = {
  owner: string;
  text: string;
  trace: Trace;
  expires: number;
  confirm: ReturnType<typeof prepare>["confirm"];
};
type Trace = TeamScope & { id: string; revision: number };

// A separate listener. No existing policy-only endpoint accepts task text.
export function createExecutionService(path: string, host: ExecutionHost, audit: ExecutionAudit = memoryAudit()) {
  const config = managedServer(path);
  const pending = new Map<string, Pending>();
  function log(trace: Trace, status: string, model?: string, at = Date.now()) {
    audit.append({ ...trace, at, status, model });
  }
  function prune() {
    const now = Date.now();
    for (const [key, p] of pending)
      if (p.expires <= now) {
        pending.delete(key);
        log(p.trace, "expired", undefined, p.expires);
      }
    audit.prune(now);
  }
  let active = 0;
  const server = createServer(config.tls, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Connection", "close");
    res.setHeader("Content-Type", "application/json");
    const reply = (data: ExecutionReply) => res.end(JSON.stringify(data));
    if (active >= 32) return reply({ status: "busy" });
    active++;
    let submitted = false;
    let trace: Trace | undefined;
    let selected: string | undefined;
    const disconnect = new AbortController();
    res.once("close", () => disconnect.abort());
    const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(lifetime)]);
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error()), { once: true });
    });
    // Cancellation may arrive before the adapter has started.
    aborted.catch(() => {});
    try {
      const match = /^\/v1\/execution\/([^/]+)\/([^/]+)$/.exec(req.url ?? "");
      if (!match || req.method !== "POST") throw new Error();
      const organization = identifier.parse(match[1]);
      const project = identifier.parse(match[2]);
      const fingerprint = peer(req);
      const owner = JSON.stringify([organization, project, fingerprint]);
      const input = await body(req);
      let saved: Pending | undefined;
      if (input.action !== "preview") {
        saved = pending.get(input.ticket);
        if (!saved || saved.owner !== owner) throw new Error();
        // Consume before any asynchronous work, even if access has been revoked.
        pending.delete(input.ticket);
        trace = saved.trace;
        if (saved.expires <= Date.now()) {
          log(trace, "expired", undefined, saved.expires);
          return reply({ status: "denied" });
        }
      }
      prune();
      if (input.action === "cancel") {
        log(saved!.trace, "cancelled");
        return reply({ status: "cancelled" });
      }
      const access = () => {
        const value = config.grant(fingerprint, organization, project);
        if (!value.canExecute || value.sensitive) throw new Error();
        return value;
      };
      const grant = access();
      trace ??= { ...grant.scope, id: randomUUID(), revision: grant.document.revision };
      const principal = Object.freeze({ ...grant.scope, fingerprint256: fingerprint });
      signal.throwIfAborted();
      const { session, ...available } = catalog.parse(
        await Promise.race([host.inspect(principal, signal), aborted]),
      );
      // Re-check directory and policy after discovery, immediately before dispatch.
      const assertCurrent = () => {
        signal.throwIfAborted();
        if (JSON.stringify(access()) !== JSON.stringify(grant)) throw new Error();
      };
      assertCurrent();
      const text = input.action === "preview" ? input.text : saved!.text;
      const snapshot: TeamSnapshot = {
        scope: grant.scope,
        policy: grant.document,
        session,
        request: {
          ...available,
          version: 1,
          requestId: trace.id,
          models: available.models.map((m) => ({
            ...m,
            tools: false,
            fileWrite: false,
            webSearch: false,
            image: false,
          })),
          task: { text, contextTokens: Buffer.byteLength(text) + 16384 },
        },
      };
      signal.throwIfAborted();
      if (input.action === "preview") {
        const { result, confirm } = prepare(snapshot);
        if (result.decision !== "recommend" || result.reviewRequired) {
          log(trace, result.reviewRequired ? "review" : result.code);
          return reply({ status: "preview", result, ticket: null });
        }
        if (pending.size >= 256 || [...pending.values()].filter((p) => p.owner === owner).length >= 8)
          return reply({ status: "busy" });
        const key = randomUUID();
        log(trace, "offered", result.model);
        pending.set(key, { owner, text, trace, confirm, expires: Date.now() + lifetime });
        return reply({ status: "preview", result, ticket: key });
      }
      if (!saved || saved.expires <= Date.now()) throw new Error();
      const { model } = saved.confirm(snapshot, input.model);
      selected = model;
      log(trace, "submitted", model);
      submitted = true;
      const result = await Promise.race([host.execute({ principal, assertCurrent, model, text, session, signal }), aborted]);
      if (
        result.model !== model ||
        typeof result.output !== "string" ||
        !result.output.trim() ||
        Buffer.byteLength(JSON.stringify(result.output)) > bytes - 1024
      )
        throw new Error();
      log(trace, "completed", model);
      return reply({ status: "completed", model, output: result.output });
    } catch (error) {
      const status = submitted ? "unconfirmed" : "denied";
      try {
        if (trace) log(trace, status, selected);
      } catch {
        // A failed audit write must never cause a second submission or expose storage errors.
        console.error("Execution audit unavailable.");
      }
      if (submitted && error instanceof MissingExecutionEvidence)
        return reply({ status: "unconfirmed", code: evidenceCode.safeParse(error.code).data });
      return reply({ status });
    } finally {
      active--;
    }
  });
  const timer = setInterval(() => {
    try {
      prune();
    } catch {
      console.error("Execution audit maintenance failed.");
    }
  }, 10_000).unref();
  server.once("close", () => {
    clearInterval(timer);
    pending.clear();
    audit.close();
  });
  return {
    server,
    host: config.host,
    port: config.port,
    audit: () => {
      prune();
      return audit.read();
    },
  };
}

// Hosts can also post the same strict JSON directly from any language.
export async function executeManaged(path: string, input: ExecutionAction): Promise<ExecutionReply> {
  const { url, tls, organization, project } = managedClient(path);
  url.pathname = "/v1/execution/" + organization + "/" + project;
  const sent = action.parse(input);
  const reply = response.parse(await fetchManaged(url, tls, JSON.stringify(sent)));
  if (reply.status === "preview") {
    const { result, ticket } = reply;
    if (
      sent.action !== "preview" ||
      (ticket !== null &&
        (result.decision !== "recommend" ||
          result.reviewRequired ||
          result.state.risk !== "low" ||
          result.state.sensitive ||
          result.state.tools ||
          result.state.image ||
          result.state.webSearch ||
          result.state.fileWrite))
    )
      throw new Error("Unexpected execution preview");
  }
  if (reply.status === "completed" && (sent.action !== "confirm" || sent.model !== reply.model))
    throw new Error("Unconfirmed execution");
  if (reply.status === "cancelled" && sent.action !== "cancel") throw new Error("Unexpected cancellation");
  return reply;
}
