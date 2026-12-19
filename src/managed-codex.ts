import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { CodexAttribution, pendingUsage } from "./codex-attribution.js";
import { codexPlan, readCodexCatalog } from "./codex.js";
import type { ExecutionHost, Principal } from "./execution.js";
import { candidate, check, modelId } from "./live.js";
import { readJson } from "./managed.js";
import { CodexServer } from "./rpc.js";
import { absolute, createWorker, digest, employee, isolated, workerFiles } from "./worker.js";

const config = z.strictObject({ ...workerFiles, codexPath: absolute });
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

const disabled = [
  "shell_tool",
  "unified_exec",
  "shell_snapshot",
  "apps",
  "plugins",
  "hooks",
  "memories",
  "multi_agent",
  "multi_agent_v2",
  "image_generation",
  "view_image",
  "tool_suggest",
];
const overrides = [
  'model_provider="openai"',
  'forced_login_method="chatgpt"',
  'cli_auth_credentials_store="file"',
  'web_search="disabled"',
  'approval_policy="never"',
  'sandbox_mode="read-only"',
  'history.persistence="none"',
  ...disabled.map((key) => "features." + key + "=false"),
];
const settings = z.object({
  config: z.object({
    model_provider: z.literal("openai"),
    forced_login_method: z.literal("chatgpt"),
    chatgpt_base_url: z.literal("https://chatgpt.com/backend-api/"),
    cli_auth_credentials_store: z.literal("file"),
    history: z.object({ persistence: z.literal("none") }),
    approval_policy: z.literal("never"),
    sandbox_mode: z.literal("read-only"),
    web_search: z.literal("disabled"),
    mcp_servers: z.strictObject({}),
    plugins: z.strictObject({}),
    model_providers: z.strictObject({}),
    features: z
      .record(z.string(), z.unknown())
      .refine((flags) => disabled.every((key) => flags[key] === false)),
  }),
});

async function withServer<T>(
  executable: string,
  home: string,
  signal: AbortSignal,
  run: (server: CodexServer, cwd: string) => Promise<T>,
) {
  return isolated(executable, home, "codex", async (context) => {
    signal.throwIfAborted();
    const dir = join(home, ".codex");
    // Reject user customizations before startup. An administrator owns the dedicated home.
    for (const name of [
      "config.toml",
      "hooks.json",
      "AGENTS.md",
      "AGENTS.override.md",
      "../.agents/skills",
    ]) {
      if (existsSync(join(dir, name))) throw new Error("Expected a dedicated Codex login");
    }
    const skills = join(dir, "skills");
    if (existsSync(skills)) {
      // Codex installs bundled skills here on first start.
      if (
        !lstatSync(skills).isDirectory() ||
        readdirSync(skills, { withFileTypes: true }).some(
          (entry) => entry.name !== ".system" || !entry.isDirectory(),
        )
      )
        throw new Error("Unexpected custom skills");
    }
    const auth = join(dir, "auth.json");
    if (existsSync(auth)) {
      const file = lstatSync(auth);
      if (!file.isFile() || file.nlink !== 1 || file.mode & 0o077) throw new Error("Expected private login");
    }
    const server = new CodexServer(false, {
      ...context,
      env: {
        ...context.env,
        CODEX_HOME: dir,
        LOG_FORMAT: "json",
        RUST_LOG: "off,codex_core::session=info,codex_core::tasks=info",
      },
      overrides,
    });
    const close = () => server.close();
    signal.addEventListener("abort", close, { once: true });
    try {
      z.object({ codexHome: z.literal(dir) }).parse(await server.initialize(true));
      return await run(server, context.cwd);
    } finally {
      signal.removeEventListener("abort", close);
      close();
    }
  });
}

async function inspect(server: CodexServer, cwd: string) {
  const info = await readCodexCatalog(server, cwd);
  settings.parse(info.configuration);
  check(
    info.limits.spendControlReached === false && info.limits.rateLimitReachedType === null,
    "Cannot verify ordinary usage.",
  );
  z.object({ data: z.tuple([]), nextCursor: z.null() }).parse(await server.call("mcpServerStatus/list"));
  return info;
}

export async function codexIdentity(executable: string, home: string, signal = AbortSignal.timeout(30000)) {
  return withServer(executable, home, signal, async (server, cwd) => {
    const { identity, subscriptionType } = await inspect(server, cwd);
    return { identity, subscriptionType };
  });
}

const thread = z.object({
  thread: z.object({
    id: z.string().min(1),
    ephemeral: z.literal(true),
    path: z.null(),
    environments: z.tuple([]),
    model: z.string(),
    modelProvider: z.literal("openai"),
    cwd: z.string(),
  }),
  model: z.string(),
  modelProvider: z.literal("openai"),
  serviceTier: z.literal("default").nullable(),
  cwd: z.string(),
  approvalPolicy: z.literal("never"),
  instructionSources: z.tuple([]),
  sandbox: z.object({ type: z.literal("readOnly"), networkAccess: z.literal(false) }),
});
const item = z.object({
  type: z.enum(["userMessage", "reasoning", "agentMessage"]),
  phase: z.enum(["commentary", "partial_answer", "final_answer"]).nullish(),
  text: z.string().optional(),
});
const completed = z.object({
  threadId: z.string(),
  turn: z.object({
    id: z.string(),
    status: z.literal("completed"),
    error: z.null(),
    items: z.array(item),
  }),
});
// A single ephemeral thread owns this connection. Never stream unverified output to the client.
// Notifications can precede the reply to turn/start, so correlate both before releasing text.
async function runTurn(
  server: CodexServer,
  threadId: string,
  model: string,
  text: string,
  signal: AbortSignal,
) {
  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let ended = false;
  let turnId: string | undefined;
  let answer: string | undefined;
  const evidence = new CodexAttribution(threadId, model);
  server.onServerModel = (value) => evidence.diagnostic(value);
  server.onDisconnect = finish;
  server.onNotice = ({ method, params }) => {
    if (
      [
        "model/rerouted",
        "error",
        "account/updated",
        "thread/environment/connected",
        "hook/started",
        "modelProvider/authRecoveryStarted",
        "item/autoApprovalReview/started",
      ].includes(method)
    )
      return server.close();
    if (method === "thread/settings/updated") {
      z.object({
        threadId: z.literal(threadId),
        threadSettings: z.object({
          model: z.literal(model),
          modelProvider: z.literal("openai"),
          serviceTier: thread.shape.serviceTier,
          environments: z.tuple([]),
          approvalPolicy: z.literal("never"),
          sandboxPolicy: thread.shape.sandbox,
        }),
      }).parse(params);
    }
    if (
      ![
        "turn/completed",
        "item/started",
        "item/completed",
        "rawResponse/completed",
        "thread/tokenUsage/updated",
      ].includes(method)
    )
      return;
    const event = z
      .object({
        threadId: z.literal(threadId),
        turnId: z.string().optional(),
        turn: z.object({ id: z.string() }).optional(),
      })
      .parse(params);
    const id = method === "turn/completed" ? event.turn?.id : event.turnId;
    if (ended || !id || (turnId && turnId !== id) || (event.turnId && event.turnId !== id))
      return server.close();
    turnId = id;
    if (method === "rawResponse/completed" || method === "thread/tokenUsage/updated") {
      evidence.record(method, params);
    } else if (method === "turn/completed") {
      const { turn } = completed.parse(params);
      const finals = turn.items.filter((i) => i.type === "agentMessage" && i.phase === "final_answer");
      if (turn.id !== id || finals.length > 1 || (finals.length && finals[0]?.text !== answer))
        return server.close();
      ended = true;
      finish();
    } else {
      const value = z.object({ item }).parse(params).item;
      if (method === "item/completed" && value.type === "agentMessage" && value.phase === "final_answer") {
        if (answer !== undefined || !value.text?.trim()) return server.close();
        answer = value.text;
      }
    }
  };
  const start = z
    .object({ turn: z.object({ id: z.string().min(1), status: z.enum(["inProgress", "completed"]) }) })
    .parse(
      await server.call("turn/start", {
        threadId,
        model,
        serviceTierForTurn: "default",
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
        input: [{ type: "text", text, text_elements: [] }],
      }),
    );
  await done;
  check(ended && turnId === start.turn.id && answer, "Unconfirmed turn");
  // Some versions return null for a forbidden or unavailable billing route.
  // Preserve the bounded read-only checks. Never replay turn/start.
  let report = await server.call("account/usage/read", { threadId });
  for (const ms of [1000, 3000, 6000, 10000]) {
    if (!pendingUsage.safeParse(report).success) break;
    await delay(ms, undefined, { signal });
    report = await server.call("account/usage/read", { threadId });
  }
  evidence.verify(report, turnId);
  return answer;
}

function codexHost(executable: string, binding: (principal: Principal) => Account): ExecutionHost {
  async function snapshot(server: CodexServer, cwd: string, principal: Principal, entry: Account) {
    const { identity, subscriptionType, catalog } = await inspect(server, cwd);
    check(
      identity === entry.identity &&
        subscriptionType === entry.subscriptionType &&
        digest(binding(principal)) === digest(entry),
      "Account changed",
    );
    const models = catalog.models
      .filter((m) => entry.includedModels.includes(modelId(m.key)))
      .map((m) => ({
        key: m.key,
        level: m.level,
        contextTokens: m.contextTokens,
        allowed: true,
        connection: "subscription" as const,
        billing: "included" as const,
        access: "available" as const,
      }));
    check(models.length > 0, "No included models");
    return {
      session: digest([entry, catalog.session, models]),
      harness: "codex" as const,
      allowedProviders: ["openai-codex"],
      models,
    };
  }
  return {
    async inspect(principal, signal) {
      const entry = binding(principal);
      return withServer(executable, entry.home, signal, (server, cwd) =>
        snapshot(server, cwd, principal, entry),
      );
    },
    async execute({ principal, model, session, text, signal, assertCurrent }) {
      const entry = binding(principal);
      const id = modelId(model);
      check(entry.includedModels.includes(id), "Stale model");
      return withServer(executable, entry.home, signal, async (server, cwd) => {
        const opened = thread.parse(
          await server.call("thread/start", {
            model: id,
            modelProvider: "openai",
            allowProviderModelFallback: false,
            ephemeral: true,
            experimentalRawEvents: true,
            cwd,
            sandbox: "read-only",
            approvalPolicy: "never",
            environments: [],
            dynamicTools: [],
            config: { web_search: "disabled" },
          }),
        );
        check(
          opened.model === id &&
            opened.thread.model === id &&
            opened.cwd === cwd &&
            opened.thread.cwd === cwd,
          "Unexpected thread",
        );
        const verify = async () => {
          const fresh = await snapshot(server, cwd, principal, entry);
          check(fresh.session === session && fresh.models.some((m) => m.key === model), "Stale session");
        };
        await verify();
        assertCurrent();
        const output = await runTurn(server, opened.thread.id, id, text, signal);
        await verify();
        assertCurrent();
        return { model, output };
      });
    },
  };
}

export function createCodexService(path: string) {
  const settings = config.parse(readJson(path));
  return createWorker(path, settings, settings.codexPath, account, codexHost);
}
