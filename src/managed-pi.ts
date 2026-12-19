import { execFile } from "node:child_process";
import { lstatSync, realpathSync, symlinkSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { codexPlan } from "./codex.js";
import type { ExecutionHost, Principal } from "./execution.js";
import { candidate, check, modelId } from "./live.js";
import { readJson } from "./managed.js";
import { absolute, createWorker, digest, employee, isolated, workerFiles } from "./worker.js";

const config = z.strictObject({ ...workerFiles, piPath: absolute });
const account = z.strictObject({
  ...employee,
  subscriptionType: codexPlan,
  includedModels: z
    .array(z.string().refine((id) => candidate(id, { contextTokens: 64000 }).length === 1))
    .min(1)
    .max(32)
    .refine((ids) => new Set(ids).size === ids.length),
});
type Account = z.infer<typeof account>;
const ready = z.strictObject({
  identity: employee.identity,
  subscriptionType: codexPlan,
  models: z
    .array(z.strictObject({ id: z.string().min(1), contextWindow: z.int().positive() }))
    .min(1)
    .max(256)
    .refine((ms) => new Set(ms.map((m) => m.id)).size === ms.length),
});
type Snapshot = z.infer<typeof ready>;
type Job = { id: string; text: string };
const bridge = fileURLToPath(new URL("./pi-bridge.js", import.meta.url));

// Pi supports command-backed keys and provider-specific environment overrides.
// Reject those *before* Pi starts. Only the dedicated OAuth file is linked into
// the disposable agent directory, never settings, models, extensions or history.
function login(home: string) {
  const file = join(home, ".pi", "agent", "auth.json");
  const stat = lstatSync(file);
  check(
    realpathSync(file) === file && stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o077),
    "Unsafe Pi login",
  );
  const valid = z
    .strictObject({
      "openai-codex": z.strictObject({
        type: z.literal("oauth"),
        access: z.string().min(1),
        refresh: z.string().min(1),
        expires: z.int().positive(),
        accountId: z.string().min(1),
      }),
    })
    .safeParse(readJson(file));
  check(valid.success, "Expected a dedicated Pi subscription");
  return file;
}

// No Pi prompt command is ever sent. Only the explicitly loaded bridge reads
// this one frame during session_start, after the worker validates its snapshot.
async function runPi(
  executable: string,
  home: string,
  signal: AbortSignal,
  authorize?: (s: Snapshot) => Job,
) {
  return isolated(executable, home, "pi", async ({ cwd, env }) => {
    signal.throwIfAborted();
    const agent = join(cwd, "agent");
    mkdirSync(agent, { mode: 0o700 });
    symlinkSync(login(home), join(agent, "auth.json"));
    const args = [
      "--mode",
      "rpc",
      "--agent-dir",
      agent,
      "--offline",
      "--no-session",
      "--no-tools",
      "--no-builtin-tools",
      "--no-mcp",
      "--no-extensions",
      "--no-skills",
      "--no-prompt-templates",
      "--no-context-files",
      "--no-themes",
      "--no-approve",
      "--extension",
      bridge,
    ];
    return new Promise<{ snapshot: Snapshot; output?: string }>((resolve, reject) => {
      let first = "";
      let snapshot: Snapshot | undefined;
      let job: Job | undefined;
      let failed = false;
      const child = execFile(
        executable,
        args,
        {
          cwd,
          env: { ...env, HOME: cwd },
          signal,
          timeout: 110000,
          maxBuffer: 2_097_152,
          encoding: "utf8",
          killSignal: "SIGKILL",
        },
        (error, stdout) => {
          try {
            const frames = stdout.trimEnd().split("\n");
            check(!failed && !error && snapshot && frames.length === (job ? 2 : 1), "Invalid Pi result");
            if (!job) return resolve({ snapshot });
            const result = z
              .strictObject({
                id: z.literal(job.id),
                output: z.string().min(1),
                identity: z.literal(snapshot.identity),
              })
              .parse(JSON.parse(frames[1]!));
            resolve({ snapshot, output: result.output });
          } catch {
            reject(new Error("Unconfirmed Pi response"));
          }
        },
      );
      const fail = () => {
        failed = true;
        child.kill("SIGKILL");
      };
      child.stdin!.on("error", fail);
      child.stdout!.on("data", (chunk: string) => {
        if (snapshot || failed) return;
        try {
          first += chunk;
          check(first.length < 65536, "Oversized Pi catalog");
          if (!first.includes("\n")) return;
          check(first.indexOf("\n") === first.length - 1, "Unexpected Pi output");
          snapshot = ready.parse(JSON.parse(first));
          signal.throwIfAborted();
          job = authorize?.(snapshot);
          child.stdin!.end(JSON.stringify(job ?? {}) + "\n");
        } catch {
          fail();
        }
      });
    });
  });
}

export async function piIdentity(executable: string, home: string, signal = AbortSignal.timeout(30000)) {
  const {
    snapshot: { identity, subscriptionType },
  } = await runPi(executable, home, signal);
  return { identity, subscriptionType };
}

function piHost(executable: string, binding: (p: Principal) => Account): ExecutionHost {
  function catalog(principal: Principal, current: Snapshot) {
    const entry = binding(principal);
    check(
      current.identity === entry.identity && current.subscriptionType === entry.subscriptionType,
      "Account changed",
    );
    const models = current.models
      .filter((m) => entry.includedModels.includes(m.id))
      .flatMap((m) => candidate(m.id, { contextTokens: Math.min(64000, m.contextWindow) }))
      .map((m) => ({ ...m, access: "available" as const, billing: "included" as const }))
      .sort((a, b) => a.key.localeCompare(b.key));
    check(models.length, "No included models");
    return {
      session: digest([entry, models]),
      harness: "pi" as const,
      allowedProviders: ["openai-codex"],
      models,
    };
  }
  return {
    async inspect(principal, signal) {
      const { snapshot } = await runPi(executable, binding(principal).home, signal);
      return catalog(principal, snapshot);
    },
    async execute({ principal, model, session, text, signal, assertCurrent }) {
      const home = binding(principal).home;
      const { output } = await runPi(executable, home, signal, (snapshot) => {
        const current = catalog(principal, snapshot);
        check(current.session === session && current.models.some((m) => m.key === model), "Stale selection");
        assertCurrent();
        return { id: modelId(model), text };
      });
      const { snapshot } = await runPi(executable, home, signal);
      check(output && catalog(principal, snapshot).session === session, "Pi account or eligibility changed");
      assertCurrent();
      return { model, output };
    },
  };
}

export function createPiService(path: string) {
  const settings = config.parse(readJson(path));
  return createWorker(path, settings, settings.piPath, account, piHost);
}
