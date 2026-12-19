import { prepareCheck, finishCheck, type Run } from "./verification.js";
import { choiceBucket } from "./feedback.js";
import { openPickerTeam } from "./live-team.js";
import type { History } from "./history.js";
import { offer, permittedCatalog, teamStop, assertFresh, candidate, check, choices, inclusionPrompt, message, modelId, type Catalog } from "./live.js";

// Narrow public Pi extension surface. Pi supplies the runtime, including auth.
type Model = { id: string; provider: string; api: string; baseUrl: string; contextWindow: number; input: string[] };
type Context = {
  hasUI: boolean;
  ui: {
    input(title: string, placeholder?: string, options?: { timeout: number }): Promise<string | undefined>;
    select(title: string, options: string[], settings?: { timeout: number }): Promise<string | undefined>;
    notify(text: string, level?: "info" | "warning" | "error"): void;
  };
  isIdle(): boolean;
  hasPendingMessages(): boolean;
  getContextUsage(): { tokens: number | null } | undefined;
  sessionManager: {
    getSessionId(): string;
    getLeafId(): string | null;
    getBranch(): { type: string; id: string }[];
  };
  model?: Model;
  scopedModels: { model: Model; thinkingLevel?: string }[];
  modelRegistry: {
    getAvailable(): Model[];
    getProviderAuthStatus(provider: string): { configured: boolean; source?: string };
    getProvider(provider: string): { auth: { oauth?: { isSubscription?: boolean } } } | undefined;
    isUsingOAuth(model: Model): boolean;
    refresh(options: { providers: string[]; signal: AbortSignal }): Promise<{ aborted: boolean; errors: Map<string, Error> }>;
  };
};
type PiMessage = {
  role:string; provider?:string; model?:string; stopReason?:string;
  content:string | {type:string; text?:string}[];
  usage?:{totalTokens?:number};
};
type Pi = {
  on(event:"message_end", handler:(event:{message:PiMessage},ctx:Context)=>void):void;
  on(event:"agent_settled", handler:(event:{aborted:boolean},ctx:Context)=>Promise<void>):void;
  on(event:"session_shutdown", handler:()=>void):void;
  registerCommand(name: string, options: { description: string; handler(args: string, ctx: Context): Promise<void> }): void;
  getActiveTools(): string[];
  setModel(model: Model): Promise<boolean>;
  sendUserMessage(text: string, options: { expandPromptTemplates: boolean }): void;
};

const timeout = { timeout: 120_000 };
const provider = "openai-codex";

function snapshot(pi: Pi, ctx: Context) {
  check(ctx.isIdle() && !ctx.hasPendingMessages(), "Pi is busy. Wait for the current task to finish.");
  const reg = ctx.modelRegistry;
  const auth = reg.getProviderAuthStatus(provider);
  check(auth.configured && auth.source === "stored" && reg.getProvider(provider)?.auth.oauth?.isSubscription === true,
    "Pi needs a stored OpenAI Codex subscription login. Check /login.");
  const tokens = ctx.getContextUsage()?.tokens;
  check(tokens != null && Number.isSafeInteger(tokens) && tokens >= 0, "Pi cannot estimate this conversation yet.");
  const tools = [...pi.getActiveTools()].sort();
  const available = reg.getAvailable().filter(m =>
    m.provider === provider && reg.isUsingOAuth(m) && m.api === "openai-codex-responses" &&
    m.baseUrl.replace(/\/$/, "") === "https://chatgpt.com/backend-api" &&
    (!ctx.scopedModels.length || ctx.scopedModels.some(s => s.model.provider === m.provider && s.model.id === m.id))
  );
  const models = available.flatMap(m => candidate(m.id, {
    contextTokens: m.contextWindow, image: m.input.includes("image"), tools: !!tools.length,
    fileWrite: tools.includes("write"), webSearch: tools.includes("web_search"),
  })).sort((a,b) => a.key.localeCompare(b.key));
  const catalog: Catalog = {
    harness: "pi", active: ctx.model && ctx.model.provider + "/" + ctx.model.id,
    session: JSON.stringify([ctx.sessionManager.getSessionId(), ctx.sessionManager.getLeafId(), tools]),
    historyTokens: tokens, models,
  };
  return { catalog, available, tools };
}

export default function smart(pi: Pi) {
  const setting = process.env.SMR_TEAM_CONFIG;
  const managed = process.env.SMR_MANAGED_CONFIG;
  let running = false;
  // agent_end is provisional in Pi. Wait through tool turns and retry
  // boundaries, and reject steering, session changes or model substitutions.
  let pendingCheck: (Run & {session:string; started:boolean; output?:string;
    tokens:number|undefined; calls:number; invalid:boolean}) | undefined;
  pi.on?.("session_shutdown", () => { pendingCheck = undefined; });
  pi.on?.("message_end", ({message:m},ctx) => {
    const run = pendingCheck;
    if (!run || run.invalid || m.role === "system") return;
    if (ctx.sessionManager.getSessionId() !== run.session) { run.invalid = true; return; }
    const parts = typeof m.content === "string" ? [{type:"text",text:m.content}] : m.content;
    if (!Array.isArray(parts)) { run.invalid = true; return; }
    const text = parts.filter(p=>p.type==="text").map(p=>p.text).join("");
    if (m.role === "user") {
      run.invalid = run.started || text !== run.task || parts.some(p=>p.type!=="text");
      run.started = true;
    } else if (m.role === "assistant") {
      if (!run.started || m.provider + "/" + m.model !== run.model) { run.invalid = true; return; }
      run.output = m.stopReason === "stop" ? text : undefined;
      run.calls += parts.filter(p=>p.type==="toolCall").length;
      const tokens = m.usage?.totalTokens;
      run.tokens = run.tokens !== undefined && tokens && tokens > 0 ? run.tokens + tokens : undefined;
    } else if (m.role !== "toolResult") run.invalid = true;
  });
  pi.on?.("agent_settled", async (event,ctx) => {
    const run = pendingCheck;
    pendingCheck = undefined;
    if (!run) return;
    let outcome = "ignored";
    if (event.aborted === false && !run.invalid && run.output && ctx.sessionManager.getSessionId() === run.session &&
        ctx.model?.provider + "/" + ctx.model?.id === run.model) {
      let history: History | undefined;
      try {
        history = (await import("./history.js")).openHistory();
        outcome = await finishCheck(history,run,run.output,{totalTokens:run.tokens,toolCalls:run.calls});
      } catch { /* a completed task must never be replayed */ }
      finally { history?.close(); }
    }
    ctx.ui.notify("Verification " + outcome, "info");
  });
  pi.registerCommand("smart", {
    description: "Recommend a subscription model. Switch or send only after confirmation.",
    async handler(args, ctx) {
      if (!ctx.hasUI) return;
      if (running) return ctx.ui.notify("A model choice is already pending.", "warning");
      running = true;
      let history: History | undefined;
      try {
        const team = await openPickerTeam(setting, managed);
        if (team) ctx.ui.notify("Team mode · " + team.label);
        const before = snapshot(pi, ctx).catalog;
        const catalog = await permittedCatalog(before, team);
        const verify = /^--verify(?:\s+|$)/.test(args);
        const outcomes = verify || /^--outcomes(?:\s+|$)/.test(args);
        const feedback = /^--(?:feedback|outcomes|verify)(?:\s+|$)/;
        if (feedback.test(args)) {
          check(!team, "Personal feedback is unavailable in team mode.");
          args = args.replace(feedback, "");
          check(!feedback.test(args), "Choose a single learning mode.");
          try {
            history = (await import("./history.js")).openHistory();
          } catch {
            if (outcomes) return ctx.ui.notify("Outcome storage unavailable.", "error");
            ctx.ui.notify("Local feedback unavailable. Using the default rules.", "warning");
          }
        }
        let text = (args || await ctx.ui.input("Task for Smart mode", "", timeout))?.trim();
        if (!text) return;
        const answer = await ctx.ui.input(inclusionPrompt(catalog), "included or model IDs", timeout);
        if (!answer?.trim()) return;
        const ratings = history?.ratings();
        let pending = await offer(catalog, text, answer, team, ratings);
        while (pending.result.decision === "clarify") {
          const detail = await ctx.ui.input(pending.result.reason, "", timeout);
          if (!detail?.trim()) return;
          text += "\n" + detail;
          pending = await offer(catalog, text, answer, team, ratings);
        }
        const result = outcomes && history && pending.result.decision === "recommend"
          ? history.outcomes.suggest(pending.result, text, ratings) : pending.result;
        if (result.decision === "abstain") return ctx.ui.notify(result.reason, "warning");
        const stop = teamStop(team, result.reviewRequired);
        if (stop) return ctx.ui.notify(stop + " Suggested model: " + modelId(result.model), "warning");
        const options = choices(result, before.active);
        const label = await ctx.ui.select(result.reason + " Risk: " + result.state.risk,
          ["Cancel", ...options.map(o => o.label)], timeout);
        const chosen = options.find(o => o.label === label);
        if (!chosen) return;
        const send = "Switch and send once";
        const selectOnly = "Select model only";
        const manual = result.reviewRequired || result.state.image;
        const notice = result.state.image ? "Attach the image in native Pi."
          : result.reviewRequired ? "Review required. Use the native Pi prompt to proceed." : "Pi's active tools and permissions apply.";
        const action = await ctx.ui.select(
          modelId(chosen.key) + " stays selected in this Pi session. Sending includes this conversation. " + notice,
          manual ? ["Cancel", selectOnly] : ["Cancel", selectOnly, send], timeout);
        if (action !== selectOnly && (action !== send || manual)) return;
        let checker;
        if (verify && action === send) {
          check(typeof pi.on === "function" && result.feedbackBucket && history && !pendingCheck, "Cannot verify this task. Nothing sent.");
          checker = await prepareCheck(text,title=>ctx.ui.input(title,"",timeout));
          if (!checker) return;
        }
        const signal = AbortSignal.timeout(20_000);
        const refresh = await ctx.modelRegistry.refresh({ providers: [provider], signal });
        check(!signal.aborted && !refresh.aborted && !refresh.errors.has(provider), "Could not refresh Pi access.");
        if (pending.confirm) await pending.confirm(chosen.key);
        const fresh = snapshot(pi, ctx);
        assertFresh(before, fresh.catalog);
        const model = fresh.available.find(m => m.id === modelId(chosen.key));
        check(model, "Pi no longer offers this model.");
        // Pi appends model/thinking changes when setModel succeeds. Ignore only
        // those entries when checking whether the underlying conversation moved.
        const conversation = () => ctx.sessionManager.getBranch()
          .filter(entry => !["model_change", "thinking_level_change"].includes(entry.type)).at(-1)?.id;
        const leaf = conversation();
        const session = ctx.sessionManager.getSessionId();
        if (before.active !== chosen.key) {
          check(await pi.setModel(model), "Pi declined the model selection.");
        }
        if (team) await team.assertCurrent();
        const { catalog: selected, tools } = snapshot(pi, ctx);
        check(session === ctx.sessionManager.getSessionId() && leaf === conversation() && chosen.key === selected.active &&
          JSON.stringify(before.models) === JSON.stringify(selected.models), "Pi changed during selection. Check the current model.");
        if (team) {
          check(before.historyTokens === selected.historyTokens && JSON.stringify(fresh.tools) === JSON.stringify(tools),
            "Pi context or tools changed during selection. Nothing sent. Check the current model.");
        }
        if (action === selectOnly) return ctx.ui.notify("Selected " + model.id + ". No prompt sent.");
        if (checker && result.feedbackBucket) {
          pendingCheck = {harness:"pi",session,model:chosen.key,bucket:result.feedbackBucket,task:text,
            verify:checker,started:false,tokens:0,calls:0,invalid:false};
          try { pi.sendUserMessage(text, { expandPromptTemplates:false }); }
          catch (error) { pendingCheck = undefined; throw error; }
          return;
        }
        pi.sendUserMessage(text, { expandPromptTemplates: false });
        if (history && result.feedbackBucket) {
          try {
            if (outcomes) {
              const ticket = history.outcomes.issue(choiceBucket(result.feedbackBucket,text),[chosen.key]);
              return ctx.ui.notify("Outcome hook " + JSON.stringify({ticket,harness:"pi",model:chosen.key}), "info");
            }
            const id = history.ticket(result.feedbackBucket, [chosen.key]);
            ctx.ui.notify("After completion, rate from the router directory with npm run feedback -- rate " +
              id + " pass (or fail).", "info");
          } catch {
            ctx.ui.notify("Handed off to Pi. Feedback unavailable.", "warning");
          }
        }
      } catch (error) {
        ctx.ui.notify(message(error), "error");
      } finally {
        running = false;
        history?.close();
      }
    },
  });
}
