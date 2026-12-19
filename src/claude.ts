import type { LiveTeam } from "./live-team.js";
import type { History } from "./history.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { z } from "zod";
import { check } from "./live.js";
import { recommend, type Request, type State } from "./router.js";
import type { Ask } from "./codex.js";

const aliases = new Map<string, State["level"]>([
  ["haiku", "routine"], ["sonnet", "standard"], ["opus", "complex"], ["fable", "extended"],
]);

export function claudeSession(input: unknown) {
  const status = z.object({
    loggedIn: z.literal(true), authMethod: z.literal("claude.ai"), apiProvider: z.literal("firstParty"),
    subscriptionType: z.enum(["pro", "max", "ultra", "team", "enterprise"]),
    email: z.string().min(1), orgId: z.string().nullish(),
  }).safeParse(input);
  check(status.success, "Claude Code could not confirm a first-party subscription.");
  return createHash("sha256").update(JSON.stringify(status.data)).digest("hex");
}

async function session() {
  const { stdout } = await promisify(execFile)("claude", ["auth", "status", "--json"], { timeout: 10_000 });
  return claudeSession(JSON.parse(stdout));
}

// Native handoff only. No prompts or Claude credentials cross into another client.
export async function runClaude(ask: Ask, print: (s: string) => void, inspectOnly = false, history?: History, team?: LiveTeam) {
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
  const tools = (await ask("Which tools are enabled for these aliases? Enter search, write, both or neither")).trim();
  check(["search","write","both","neither"].includes(tools), "Tool access unconfirmed. Cancelled.");
  const text = (await ask("Task for local advice only")).trim();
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
  const result = team ? (await team.prepare(request, initial)).result : recommend(request, history?.ratings());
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
  print("Risk: " + result.state.risk + ". Select inside Claude Code before submitting your task:");
  [result.model, ...result.alternatives].forEach((key, i) =>
    print("/model " + key.split("/")[1] + (i === 0 ? " (recommended)" : "")));
  if (history && result.feedbackBucket) {
    const id = history.ticket(result.feedbackBucket, [result.model, ...result.alternatives]);
    print("After completing the task, rate the alias you used from the router directory.");
    print("npm run feedback -- rate " + id + " <pass|fail> <alias>");
  }
}
