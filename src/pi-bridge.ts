// Trusted extension loaded only by the isolated managed Pi process. Bypass the
// agent loop entirely: no commands, template expansion, steering or tool turns.
import { createHash } from "node:crypto";
import { writeSync } from "node:fs";
import { createInterface } from "node:readline";
import { z } from "zod";

const provider = "openai-codex";
const api = "openai-codex-responses";
const base = "https://chatgpt.com/backend-api";
type Model = {
  provider: string;
  id: string;
  api: string;
  baseUrl: string;
  contextWindow: number;
  input: string[];
};
type Registry = {
  getError(): string | undefined;
  getProviderAuthStatus(provider: string): { configured: boolean; source?: string };
  getProvider(provider: string): { auth: { oauth?: { isSubscription?: boolean } } } | undefined;
  isUsingOAuth(model: Model): boolean;
  getAvailable(): Model[];
  getApiKeyAndHeaders(model: Model): Promise<{ ok: boolean; apiKey?: string; baseUrl?: string }>;
  complete(model: Model, context: object, options: object): Promise<unknown>;
};
type Pi = {
  getActiveTools(): string[];
  on(event: "session_start", fn: (event: unknown, ctx: { modelRegistry: Registry }) => Promise<void>): void;
};

function requireMatch(value: unknown): asserts value {
  if (!value) throw new Error("Invalid Pi evidence");
}

const nonempty = z.string().min(1);
const count = z.int().nonnegative();
// The provider reports "auto" until it settles the tier. The final receipt must
// name a standard tier, so a pending or missing value never releases an answer.
const tier = z.enum(["default", "standard"]);
const pendingTier = z.enum([...tier.options, "auto"]);
const item = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reasoning") }),
  z.object({
    type: z.literal("message"),
    role: z.literal("assistant"),
    phase: z.literal("final_answer").nullish(),
    content: z.array(z.object({ type: z.literal("output_text"), text: z.string() })).min(1),
  }),
]);
const receipt = z.object({
  id: nonempty,
  model: nonempty,
  status: z.literal("completed"),
  service_tier: tier,
  error: z.null().optional(),
  incomplete_details: z.null().optional(),
  end_turn: z.literal(true).optional(),
  usage: z.object({
    input_tokens: count,
    output_tokens: z.int().positive(),
    total_tokens: z.int().positive(),
  }),
  output: z.array(item).optional(),
});
const answer = z.object({
  role: z.literal("assistant"),
  provider: z.literal(provider),
  api: z.literal(api),
  model: nonempty,
  responseModel: nonempty.optional(),
  responseId: nonempty,
  stopReason: z.literal("stop"),
  usage: z.object({ input: count, output: count, cacheRead: count, cacheWrite: count, totalTokens: count }),
  content: z.array(
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("text"), text: z.string() }),
      z.object({ type: z.literal("thinking") }),
    ]),
  ),
});

async function inspect(registry: Registry) {
  const auth = registry.getProviderAuthStatus(provider);
  requireMatch(
    !registry.getError() &&
      auth.configured &&
      auth.source === "stored" &&
      registry.getProvider(provider)?.auth.oauth?.isSubscription === true,
  );
  const models = registry
    .getAvailable()
    .filter(
      (m) =>
        m.provider === provider &&
        m.api === api &&
        m.baseUrl === base &&
        m.input.includes("text") &&
        registry.isUsingOAuth(m),
    );
  requireMatch(models[0]);
  const login = await registry.getApiKeyAndHeaders(models[0]);
  requireMatch(login.ok && login.apiKey && (!login.baseUrl || login.baseUrl === base));
  // Claims bind an employee to an account. Require the first-party service to
  // accept this same credential and confirm ordinary usage before offering it.
  const parts = login.apiKey.split(".");
  requireMatch(parts.length === 3 && parts[1]);
  const claims = z
    .object({
      exp: z.int().positive(),
      "https://api.openai.com/auth": z.object({
        chatgpt_account_id: nonempty,
        chatgpt_user_id: nonempty,
        chatgpt_plan_type: nonempty,
      }),
    })
    .parse(JSON.parse(Buffer.from(parts[1], "base64url").toString()));
  requireMatch(claims.exp * 1000 > Date.now());
  const account = claims["https://api.openai.com/auth"];
  const headers = {
    authorization: "Bearer " + login.apiKey,
    "chatgpt-account-id": account.chatgpt_account_id,
  };
  const response = await fetch(base + "/wham/usage", {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  requireMatch(response.status === 200);
  const allowed = z.object({ allowed: z.literal(true), limit_reached: z.literal(false) });
  z.object({
    plan_type: z.literal(account.chatgpt_plan_type),
    rate_limit: allowed,
    additional_rate_limits: z.array(z.object({ rate_limit: allowed.nullish() })).nullish(),
    spend_control: z.object({ reached: z.literal(false) }),
    rate_limit_reached_type: z.null().optional(),
  }).parse(await response.json());
  const identity = createHash("sha256")
    .update(JSON.stringify([account.chatgpt_user_id, account.chatgpt_account_id]))
    .digest("hex");
  return { identity, subscriptionType: account.chatgpt_plan_type, models, headers };
}

async function execute(
  registry: Registry,
  snapshot: Awaited<ReturnType<typeof inspect>>,
  id: string,
  text: string,
) {
  const selected = snapshot.models.find((m) => m.id === id);
  requireMatch(selected);
  let prepared = false;
  let sent = false;
  let created: string | undefined;
  let final: string | undefined;
  let completed: z.infer<typeof receipt> | undefined;
  function checkHeaders(headers: Headers) {
    for (const key of ["openai-model", "x-openai-model"])
      requireMatch(!headers.has(key) || headers.get(key) === id);
  }
  let accepted = false;
  const result = answer.parse(
    await registry.complete(
      selected,
      {
        messages: [{ role: "user", content: text, timestamp: Date.now() }],
      },
      {
        transport: "sse",
        maxRetries: 0,
        cacheRetention: "none",
        serviceTier: "default",
        toolChoice: "none",
        onPayload(payload: unknown) {
          requireMatch(!prepared);
          z.object({
            model: z.literal(id),
            store: z.literal(false),
            stream: z.literal(true),
            tools: z.tuple([]).optional(),
            service_tier: z.literal("default"),
            tool_choice: z.literal("none"),
          }).parse(payload);
          prepared = true;
        },
        async fetch(url: string, init: RequestInit) {
          requireMatch(prepared && !sent && url === base + "/codex/responses" && init.method === "POST");
          sent = true;
          const headers = new Headers(init.headers);
          for (const [name, value] of Object.entries(snapshot.headers))
            requireMatch(headers.get(name) === value);
          const response = await fetch(url, { ...init, redirect: "error" });
          requireMatch(response.status === 200);
          checkHeaders(response.headers);
          accepted = true;
          return response;
        },
        onProviderStreamEvent(value: unknown) {
          const event = z
            .object({
              type: nonempty,
              item: z.unknown().optional(),
              response_id: nonempty.optional(),
              headers: z.record(z.string(), z.string()).optional(),
              response: z
                .object({
                  id: nonempty,
                  model: z.literal(id).optional(),
                  service_tier: pendingTier.nullish(),
                })
                .passthrough()
                .optional(),
            })
            .parse(value);
          requireMatch(
            accepted && !completed && !/call|tool|reroute|error|failed|incomplete/.test(event.type),
          );
          if (event.headers) checkHeaders(new Headers(event.headers));
          if (event.response?.headers) checkHeaders(new Headers(event.response.headers as HeadersInit));
          if (event.type === "response.created") {
            requireMatch(!created && event.response);
            created = event.response.id;
          }
          if (event.response) requireMatch(event.response.id === created);
          if (event.response_id) requireMatch(event.response_id === created);
          if (event.type === "response.output_item.added" || event.type === "response.output_item.done") {
            requireMatch(created);
            const kind = z.object({ type: z.enum(["message", "reasoning"]) }).parse(event.item);
            if (event.type.endsWith(".done") && kind.type === "message") {
              const message = item.parse(event.item);
              requireMatch(message.type === "message" && final === undefined);
              final = message.content.map((c) => c.text).join("");
            }
          }
          if (event.type === "response.completed" || event.type === "response.done")
            completed = receipt.parse(event.response);
        },
      },
    ),
  );
  requireMatch(
    sent &&
      created &&
      completed &&
      completed.id === created &&
      completed.model === id &&
      result.responseId === created &&
      result.model === id &&
      (!result.responseModel || result.responseModel === id),
  );
  const { input_tokens, output_tokens, total_tokens } = completed.usage;
  const u = result.usage;
  requireMatch(
    total_tokens === input_tokens + output_tokens &&
      u.output === output_tokens &&
      u.totalTokens === total_tokens &&
      u.input + u.cacheRead + u.cacheWrite === input_tokens,
  );
  const texts = result.content.filter((c) => c.type === "text");
  requireMatch(final?.trim() && texts.length === 1 && texts[0]?.text === final);
  if (completed.output) {
    const messages = completed.output.filter((c) => c.type === "message");
    requireMatch(messages.length === 1 && messages[0]?.content.map((c) => c.text).join("") === final);
  }
  return final;
}

function emit(value: object) {
  const line = Buffer.from(JSON.stringify(value) + "\n");
  requireMatch(line.length <= 1_048_576 && writeSync(1, line) === line.length);
}

export default function managedPi(pi: Pi) {
  pi.on("session_start", async (_, { modelRegistry }) => {
    try {
      requireMatch(pi.getActiveTools().length === 0);
      const snapshot = await inspect(modelRegistry);
      const { identity, subscriptionType, models } = snapshot;
      const lines = createInterface({ input: process.stdin });
      emit({
        identity,
        subscriptionType,
        models: models.map(({ id, contextWindow }) => ({ id, contextWindow })),
      });
      for await (const line of lines) {
        if (line === "{}") process.exit(0);
        const { id, text } = z.strictObject({ id: nonempty, text: nonempty }).parse(JSON.parse(line));
        const output = await execute(modelRegistry, snapshot, id, text);
        emit({ identity, id, output });
        process.exit(0);
      }
    } catch {
      /* Keep credentials, provider events and errors inside this process. */
    }
    process.exit(1);
  });
}
