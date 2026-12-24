import { prepareCheck, finishCheck } from "./verification.js";
import type { LiveTeam } from "./live-team.js";
import { choiceBucket, preferenceAllowed } from "./feedback.js";
import type { History } from "./history.js";
import { z } from "zod";
import { createHash } from "node:crypto";
import { offer, permittedCatalog, teamStop, assertFresh, candidate, check, choices, HostError, inclusionPrompt, modelId, type Catalog } from "./live.js";
import type { Notice, Server } from "./rpc.js";

export const codexPlan = z.enum([
  "go", "plus", "pro", "prolite", "promax", "team", "business", "enterprise", "edu", "edu_plus", "edu_pro",
]);
const account = z.object({
  account: z.object({ type: z.literal("chatgpt"), planType: codexPlan }),
  userId: z.string().min(1),
});
const limits = z.object({
  ordinaryUsageAllowed: z.literal(true), accountId: z.string().min(1),
  rateLimits: z.object({ spendControlReached: z.boolean().nullish(), rateLimitReachedType: z.string().nullish() }),
});
const config = z.object({ config: z.object({
  model: z.string().nullish(), model_provider: z.string().nullish(),
  model_context_window: z.number().positive().int().nullish(),
  web_search: z.string().nullish(), sandbox_mode: z.string().nullish(),
  service_tier: z.string().nullish(),
}) });
const requirements = z.object({ requirements: z.object({
  modelProvider: z.string().nullish(), allowedModelProviders: z.array(z.string()).nullish(),
  allowedLoginMethods: z.array(z.string()).nullish(), allowLocal: z.boolean().optional(),
  allowedWebSearchModes: z.array(z.string()).nullish(),
}).nullable() });
const page = z.object({
  data: z.array(z.object({
    model: z.string(), hidden: z.boolean(), isDefault: z.boolean(),
    inputModalities: z.array(z.string()), defaultServiceTier: z.string().nullish(),
  })),
  nextCursor: z.string().nullable(),
});

export async function discover(server: Server): Promise<Catalog> {
  return (await readCodexCatalog(server, process.cwd())).catalog;
}

export async function readCodexCatalog(server: Server, cwd: string) {
  const identity = account.safeParse(await server.call("account/read", { refreshToken: false }));
  check(identity.success,
    "Sign in to a supported ChatGPT subscription with Codex. API keys are excluded.");
  const configuration = await server.call("config/read", { cwd });
  const { config: settings } = config.parse(configuration);
  const policy = requirements.parse(await server.call("configRequirements/read")).requirements;
  check((settings.model_provider ?? "openai") === "openai" && (policy?.modelProvider ?? "openai") === "openai" &&
    policy?.allowedModelProviders?.includes("openai") !== false && policy?.allowedLoginMethods?.includes("chatgpt") !== false &&
    policy?.allowLocal !== false, "Local OpenAI subscription access is not available under the current policy.");
  check(!settings.service_tier || settings.service_tier === "default", "Use the standard Codex service tier for Smart mode.");
  const usage = limits.safeParse(await server.call("account/rateLimits/read", { excludeResetCreditDetails: true }));
  check(usage.success && !usage.data.rateLimits.spendControlReached && !usage.data.rateLimits.rateLimitReachedType,
    "Codex could not confirm ordinary included usage. No credits or fallback will be requested.");
  const caps = z.object({ webSearch: z.boolean() }).parse(await server.call("modelProvider/capabilities/read"));
  const models: Catalog["models"] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  let active = settings.model;
  do {
    const response = page.parse(await server.call("model/list", { cursor, includeHidden: false }));
    for (const m of response.data) {
      if (m.hidden || !m.inputModalities.includes("text") || (m.defaultServiceTier && m.defaultServiceTier !== "default")) continue;
      if (!active && m.isDefault) active = m.model;
      models.push(...candidate(m.model, {
        // Conservative pilot ceiling for known profiles. Honor lower configured limits.
        contextTokens: Math.min(64000, settings.model_context_window ?? 64000),
        image: m.inputModalities.includes("image"), tools: true,
        webSearch: caps.webSearch && settings.web_search === "live" && policy?.allowedWebSearchModes?.includes("live") !== false,
        fileWrite: settings.sandbox_mode === "workspace-write",
      }));
    }
    cursor = response.nextCursor;
    if (cursor !== null) {
      check(cursor.length && !seen.has(cursor) && seen.size < 20, "Invalid Codex catalog pagination.");
      seen.add(cursor);
    }
  } while (cursor !== null);
  check(new Set(models.map(m => m.key)).size === models.length, "Ambiguous Codex catalog.");
  const session = createHash("sha256").update(JSON.stringify([identity.data, usage.data.accountId, settings, policy])).digest("hex");
  const catalog: Catalog = {
    harness: "codex", session, historyTokens: 0, active: active ? "openai-codex/" + active : undefined,
    models: models.sort((a, b) => a.key.localeCompare(b.key)),
  };
  return {
    catalog, configuration, limits: usage.data.rateLimits,
    subscriptionType: identity.data.account.planType,
    identity: createHash("sha256").update(JSON.stringify([identity.data.userId, usage.data.accountId])).digest("hex"),
  };
}

const thread = z.object({
  thread: z.object({ id: z.string().min(1) }), model: z.string(), modelProvider: z.literal("openai"),
  serviceTier: z.string().nullish(), sandbox: z.object({ type: z.enum(["readOnly", "workspaceWrite"]) }),
});
const turn = z.object({ turn: z.object({ id: z.string().min(1), status: z.string() }) });
const event = z.object({
  threadId: z.string(), turnId: z.string().optional(),
  turn: turn.shape.turn.optional(), item: z.object({ type: z.string(), text: z.string().optional(), phase: z.string().nullish() }).optional(),
});
const totals = z.object({
  inputTokens: z.int().nonnegative(), cachedInputTokens: z.int().nonnegative(),
  outputTokens: z.int().nonnegative(), totalTokens: z.int().nonnegative(),
});
const usageNotice = z.object({ tokenUsage: z.object({ total: totals }) });

// Responses and notifications share stdout. A fast server may finish before
// the turn/start response, so buffer only matching thread events until its ID arrives.
export async function sendOnce(server: Server, threadId: string, model: string, text: string,
  print: Print, benchmark = false, onAnswer?: (output:string)=>void): Promise<z.infer<typeof totals> | null> {
  let turnId: string | undefined;
  let usage: z.infer<typeof totals> | null = null;
  let searchReported = false;
  const early: Notice[] = [];
  let finish!: (status: string) => void;
  const done = new Promise<string>(resolve => { finish = resolve; });
  const timeout = setTimeout(() => finish("timeout"), 300_000);
  server.onDisconnect = () => finish("disconnected");
  function receive(notice: Notice) {
    if (!["item/completed", "turn/completed", "model/rerouted", "thread/tokenUsage/updated"].includes(notice.method) &&
        !(benchmark && notice.method === "item/started")) return;
    const parsed = event.safeParse(notice.params);
    if (!parsed.success || parsed.data.threadId !== threadId) return;
    if (!turnId) {
      if (early.length < 256) early.push(notice);
      else finish("overflow");
      return;
    }
    const data = parsed.data;
    if ((data.turnId ?? data.turn?.id) !== turnId) return;
    if (notice.method === "thread/tokenUsage/updated") {
      usage = usageNotice.safeParse(notice.params).data?.tokenUsage.total ?? null;
    }
    if (benchmark && notice.method.startsWith("item/") &&
        !["userMessage", "agentMessage", "reasoning", "plan"].includes(data.item?.type ?? "")) {
      finish("tool");
      return;
    }
    if (notice.method === "model/rerouted") finish("rerouted");
    if (notice.method === "turn/completed") finish(data.turn?.status ?? "unknown");
    if (notice.method === "item/completed" && data.item?.type === "webSearch" && !searchReported) {
      searchReported = true;
      print("Codex completed a web search.");
    }
    if (notice.method === "item/completed" && data.item?.type === "agentMessage" &&
        (!data.item.phase || data.item.phase === "final_answer")) onAnswer?.(data.item.text ?? "");
    if (notice.method === "item/completed" && data.item?.type === "agentMessage" && data.item.text &&
        (!benchmark || data.item.phase !== "commentary"))
      print(data.item.text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""));
  }
  server.onNotice = receive;
  try {
    const response = turn.parse(await server.call("turn/start", {
      threadId, model, ...(benchmark ? { effort: "medium" } : {}), input: [{ type: "text", text, text_elements: [] }],
    }));
    turnId = response.turn.id;
    for (const e of early) receive(e);
    if (response.turn.status !== "inProgress") finish(response.turn.status);
    const status = await done;
    if (["timeout", "rerouted", "overflow", "tool"].includes(status)) {
      await server.call("turn/interrupt", { threadId, turnId }).catch(() => {});
    }
    check(status === "completed", "Turn incomplete.");
    return usage;
  } catch {
    throw new HostError("Codex did not confirm completion. Check for side effects before retrying. Nothing was replayed.");
  } finally {
    clearTimeout(timeout);
    server.onNotice = undefined;
    server.onDisconnect = undefined;
  }
}

export type Ask = (question: string) => Promise<string>;
type Print = (text: string) => void;

export async function runCodex(server: Server, ask: Ask, print: Print, inspectOnly = false, history?: History, team?: LiveTeam,
  mode: {learn: boolean; feedback: boolean; outcomes?: boolean; verify?: boolean} = { learn: false, feedback: true }) {
  check(!team || !history, "Personal feedback is unavailable in team mode.");
  const before = await discover(server);
  const catalog = await permittedCatalog(before, team);
  if (inspectOnly) {
    print("Codex subscription detected. Profiled candidates (per-model inclusion unverified):");
    for (const m of catalog.models) print(modelId(m.key) + " · live search " + !!m.webSearch + " · write " + !!m.fileWrite);
    if (team?.previewOnly) print("Capability restrictions active. Preview only.");
    return;
  }
  const answer = (await ask(inclusionPrompt(catalog))).trim();
  if (!answer) return;
  let text = (await ask("Task")).trim();
  if (!text) return;
  const ratings = history?.ratings();
  let pending = await offer(catalog, text, answer, team, ratings);
  while (pending.result.decision === "clarify") {
    const more = (await ask(pending.result.reason)).trim();
    if (!more) return;
    text += "\n" + more;
    pending = await offer(catalog, text, answer, team, ratings);
  }
  const result = mode.outcomes && history && pending.result.decision === "recommend"
    ? history.outcomes.suggest(pending.result, text, ratings) : pending.result;
  if (result.decision !== "recommend") {
    print(result.reason);
    if (result.code === "WEB_SEARCH_REQUIRED") print("If allowed, start Codex Smart mode with --search for live search.");
    return;
  }
  const stop = teamStop(team, result.reviewRequired);
  if (stop) {
    print(result.reason);
    print(stop + " Suggested model: " + modelId(result.model));
    return;
  }
  const bucket = mode.learn && history && result.feedbackBucket && result.code !== "FEEDBACK" &&
    result.alternatives.length ? choiceBucket(result.feedbackBucket, text) : undefined;
  const preferred = bucket && history?.preferred(bucket, result.model);
  const learned = preferred && result.feedbackBucket && result.alternatives.includes(preferred) &&
    preferenceAllowed(result.feedbackBucket, preferred, ratings ?? []);
  const suggestion = learned ? {
    ...result, model: preferred,
    alternatives: [result.model, ...result.alternatives.filter(key => key !== preferred)],
    reason: "You chose " + modelId(preferred) + " over " + modelId(result.model) +
      " on three similar tasks. You can still choose another model.",
  } : result;
  print(suggestion.reason);
  if (result.state.image) {
    print("Attach the image in native Codex. The text-only picker did not submit this task.");
    return;
  }
  const options = choices(suggestion, before.active);
  print("Risk: " + result.state.risk);
  options.forEach((o, i) => print((i + 1) + ". " + o.label));
  const index = (await ask("Choose a model by number, or Enter to cancel")).trim();
  const selected = options.find((_, i) => String(i + 1) === index);
  if (!selected) return;
  const model = modelId(selected.key);
  if (result.reviewRequired) {
    print("Review required. Use the native Codex UI for this task. Nothing sent.");
    return;
  }
  if (mode.verify && (!result.feedbackBucket || !history)) {
    print("Task is ineligible for verification. Nothing sent.");
    return;
  }
  const verify = mode.verify ? await prepareCheck(text, ask) : undefined;
  if (mode.verify && !verify) return;
  if (team) await team.assertCurrent();
  const opened = thread.parse(await server.call("thread/start", { model, ephemeral: true, cwd: process.cwd() }));
  check(opened.model === model && (!opened.serviceTier || opened.serviceTier === "default"),
    "Codex selected a different model or service tier. Nothing sent.");
  check(!result.state.fileWrite || opened.sandbox.type === "workspaceWrite", "The thread cannot write files.");
  const permission = opened.sandbox.type === "workspaceWrite" ? "workspace writes allowed" : "read-only";
  const confirmation = await ask("New Codex thread · " + model + " · " + permission +
    ". Extra permission requests will be declined. Type send to submit once");
  if (confirmation.trim() !== "send") return;
  assertFresh(before, await discover(server));
  if (pending.confirm) await pending.confirm(selected.key);
  let output: string | undefined;
  const usage = await sendOnce(server, opened.thread.id, model, text, print, false, answer => { output = answer; });
  if (verify && history && result.feedbackBucket) {
    const outcome = await finishCheck(history, {
      harness:"codex", model:selected.key, bucket:result.feedbackBucket, task:text, steps:result.steps, verify,
    }, output, {totalTokens:usage?.totalTokens});
    print("Verification " + outcome);
    return;
  }
  if (mode.outcomes && history && result.feedbackBucket) {
    try {
      const ticket = history.outcomes.issue({bucket:result.feedbackBucket,text,steps:result.steps},[selected.key]);
      print("Outcome hook " + JSON.stringify({ticket,harness:"codex",model:selected.key,totalTokens:usage?.totalTokens}));
    } catch {
      print("Turn completed. No outcome ticket was saved.");
    }
  }
  if (history && bucket && (!learned || selected.key !== preferred)) {
    try {
      history.recordChoice(bucket, result.model, selected.key);
    } catch {
      print("Turn completed. Preference was not saved.");
    }
  }
  if (mode.feedback && history && result.feedbackBucket) {
    try {
      const outcome = (await ask("Did " + model + " solve this task? Type pass or fail, or Enter to skip")).trim();
      if (outcome !== "pass" && outcome !== "fail") return;
      history.save(result.feedbackBucket, selected.key, outcome);
      print("Rating saved locally.");
    } catch {
      print("Turn completed. Rating was not saved.");
    }
  }
}
