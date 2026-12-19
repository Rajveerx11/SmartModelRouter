import { prepareCheck, finishCheck } from "./verification.js";
import { choiceBucket } from "./feedback.js";
import type { LiveTeam } from "./live-team.js";
import type { History } from "./history.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { z } from "zod";
import { check, HostError } from "./live.js";
import { recommend, type Request, type State } from "./router.js";
import type { Ask } from "./codex.js";

const aliases = new Map<string, State["level"]>([
  ["haiku", "routine"], ["sonnet", "standard"], ["opus", "complex"], ["fable", "extended"],
]);

export const claudeLogin = z.object({
  loggedIn: z.literal(true), authMethod: z.literal("claude.ai"), apiProvider: z.literal("firstParty"),
  subscriptionType: z.enum(["pro", "max", "ultra", "team", "enterprise"]),
  email: z.string().min(1), orgId: z.string().nullish(),
});

export function claudeSession(input: unknown) {
  const status = claudeLogin.safeParse(input);
  check(status.success, "Claude Code could not confirm a first-party subscription.");
  return createHash("sha256").update(JSON.stringify(status.data)).digest("hex");
}

export function claudeLevel(alias: string) {
  return aliases.get(alias);
}

async function session() {
  const { stdout } = await promisify(execFile)("claude", ["auth", "status", "--json"], { timeout: 10_000 });
  return claudeSession(JSON.parse(stdout));
}

// Use the signed-in native client only after confirmation. Pass the task on
// stdin. Multiple billed models or an unexpected model make attribution unsafe.
export async function submitClaude(alias: string, text: string, signal?: AbortSignal,
  worker?: { executable: string; cwd: string; env: NodeJS.ProcessEnv; modelId: string }) {
  const child = promisify(execFile)(worker?.executable ?? "claude", [
    "-p", "--model", worker?.modelId ?? alias, "--output-format", "json", "--no-session-persistence",
    "--safe-mode", "--tools", "", "--strict-mcp-config", "--permission-mode", "dontAsk",
    ...(worker ? ["--disable-slash-commands", "--setting-sources", "", "--permission-prompts", "none"] : []),
  ], {cwd:worker?.cwd, env:worker?.env, timeout:180_000, maxBuffer:2_097_152, signal, encoding:"utf8"});
  child.child.stdin?.on("error", () => {});
  child.child.stdin?.end(text);
  const {stdout} = await child.catch(error => {
    const limited = /hit your .*limit|rate.limit|usage limit/i.test(error.stdout ?? "");
    throw new HostError(limited ? "Claude usage limit reached. No result recorded."
      : "Claude did not confirm completion. No result recorded or automatic retry.");
  });
  const raw: unknown = JSON.parse(stdout);
  const response = z.object({
    type:z.literal("result"), subtype:z.literal("success"), is_error:z.literal(false),
    result:z.string(), modelUsage:z.record(z.string(),z.unknown()).optional(),
    stop_reason:z.string().nullish(),
  }).parse(raw);
  const models = Object.keys(response.modelUsage ?? {});
  const matched = models.length === 1 && (worker ? models[0] === worker.modelId
    : new RegExp("^claude-" + alias + "(?:-|$)").test(models[0]!));
  if (worker) {
    // A model key alone is not evidence of generated text.
    const receipt = z.object({
      num_turns: z.literal(1),
      usage: z.object({ output_tokens: z.int().positive() }),
      modelUsage: z.record(z.string(), z.object({
        inputTokens: z.int().nonnegative(), outputTokens: z.int().positive(),
      })),
    }).safeParse(raw);
    if (!receipt.success || receipt.data.modelUsage[worker.modelId]?.outputTokens !== receipt.data.usage.output_tokens)
      return { answer: "", verified: false };
  }
  return {answer:response.result, verified:matched && response.stop_reason === "end_turn"};
}

export async function runClaude(ask: Ask, print: (s: string) => void, inspectOnly = false, history?: History, team?: LiveTeam, outcomes = false, verify = false, signal?: AbortSignal) {
  check(!team || !history, "Personal feedback is unavailable in team mode.");
  const initial = await session();
  print("Claude Code subscription detected. Verify access and usage credits in /model.");
  if (team) await team.assertCurrent();
  const allowed = [...aliases.keys()].filter(id => !team || team.allows("anthropic/" + id));
  check(allowed.length, "No Claude aliases permitted by team policy.");
  if (team) print("Manual advice only. Permitted aliases: " + allowed.join(" "));
  if (inspectOnly) return;
  const answer = (await ask("Enter only included aliases from /model (" + allowed.join(" ") + "). Enter cancels")).trim();
  if (!answer) return;
  const ids = [...new Set(answer.split(/[ ,]+/))];
  check(ids.every(id => allowed.includes(id)), "Unknown or restricted alias. Check /model.");
  const tools = verify ? "neither" : (await ask("Which tools are enabled for these aliases? Enter search, write, both or neither")).trim();
  check(["search","write","both","neither"].includes(tools), "Tool access unconfirmed. Cancelled.");
  const text = (await ask(verify ? "Task for a text-only Claude Code run" : "Task for local advice only")).trim();
  if (!text) return;
  const request: Request = {
    version: 1, requestId: "claude-handoff", harness: "claude-code", allowedProviders: ["anthropic"],
    models: ids.map(id => ({
      key: "anthropic/" + id, level: aliases.get(id), contextTokens: 64000, allowed: true,
      connection: "subscription", billing: "included", access: "available",
      tools: tools !== "neither", webSearch: ["both","search"].includes(tools), fileWrite: ["both","write"].includes(tools),
    })),
    task: { text, contextTokens: Buffer.byteLength(text) + 16384 },
  };
  check(initial === await session(), "Claude account changed. Start again.");
  const ratings = history?.ratings();
  const initialResult = team ? (await team.prepare(request, initial)).result : recommend(request, ratings);
  const result = outcomes && history && initialResult.decision === "recommend"
    ? history.outcomes.suggest(initialResult, text, ratings) : initialResult;
  print(result.reason);
  if (result.decision !== "recommend") return;
  if (team && result.reviewRequired) {
    print("Team mode requires review. No handoff provided.");
    return;
  }
  if (team?.previewOnly) {
    print("Preview only. Capability restrictions require a managed host. Suggested alias: " + result.model.split("/")[1]);
    return;
  }
  if (verify) {
    check(history && result.feedbackBucket && !team, "Task is ineligible for verification. Nothing sent.");
    const keys = [result.model, ...result.alternatives];
    keys.forEach((key,i) => print((i+1) + ". " + key + (i ? "" : " (recommended)")));
    const choice = (await ask("Choose a model by number, or Enter to cancel")).trim();
    const model = keys.find((_,i) => String(i+1) === choice);
    if (!model) return;
    const checker = await prepareCheck(text, ask);
    if (!checker) return;
    if ((await ask("Claude Code · " + model + " · no tools. Type send to submit once")).trim() !== "send") return;
    check(initial === await session(), "Claude account changed. Nothing sent.");
    const run = await submitClaude(model.split("/")[1]!, text, signal);
    print(run.answer.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""));
    const outcome = await finishCheck(history, {
      harness:"claude-code", model, bucket:result.feedbackBucket, task:text, verify:checker,
    }, run.verified ? run.answer : undefined, {toolCalls:0});
    print("Verification " + outcome);
    return;
  }
  print("Risk: " + result.state.risk + ". Select inside Claude Code before submitting your task:");
  [result.model, ...result.alternatives].forEach((key, i) =>
    print("/model " + key.split("/")[1] + (i === 0 ? " (recommended)" : "")));
  if (history && result.feedbackBucket) {
    if (outcomes) {
      const ticket = history.outcomes.issue(choiceBucket(result.feedbackBucket,text),[result.model,...result.alternatives]);
      print("Outcome hook " + JSON.stringify({ticket,harness:"claude-code"}));
      return;
    }
    const id = history.ticket(result.feedbackBucket, [result.model, ...result.alternatives]);
    print("After completing the task, rate the alias you used from the router directory.");
    print("npm run feedback -- rate " + id + " <pass|fail> <alias>");
  }
}
