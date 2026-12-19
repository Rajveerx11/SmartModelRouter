import type { LiveTeam } from "./live-team.js";
import { randomUUID } from "node:crypto";
import { recommend, type Rating, type Request, type State } from "./router.js";

// These are provisional task profiles, not provider entitlements. Exact IDs only.
const profiles = new Map<string, State["level"]>([
  ["gpt-6-luna", "routine"], ["gpt-6.1-sol", "standard"],
  ["gpt-6.2-sol", "standard"], ["gpt-6.3-astra", "complex"],
]);

export type Candidate = Request["models"][number];
export type Catalog = {
  harness: "pi" | "codex";
  active?: string;
  models: Candidate[];
  historyTokens: number;
  // Internal only. Correlates a choice to a particular host session and account.
  session: string;
};

export function candidate(id: string, capabilities: Pick<Candidate, "contextTokens" | "image" | "tools" | "webSearch" | "fileWrite">): Candidate[] {
  const level = profiles.get(id);
  if (!level) return [];
  return [{
    key: "openai-codex/" + id, level, ...capabilities,
    allowed: true, connection: "subscription", billing: "unknown", access: "unknown",
  }];
}

export class HostError extends Error {}

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new HostError(message);
}

export function message(error: unknown) {
  return error instanceof HostError ? error.message : "Could not verify the host response. No automatic retry.";
}

export function modelId(key: string) {
  return key.slice(key.indexOf("/") + 1);
}

// Host catalogues alone cannot prove per-model billing. The user confirms a
// subset for this request only, after the adapter verifies the connection.
export function includedModels(catalog: Catalog, answer: string) {
  const ids = catalog.models.map(m => modelId(m.key));
  const selected = answer.trim() === "included" ? ids : answer.trim().split(/[ ,]+/);
  check(selected.length && selected.every(id => ids.includes(id)), "No valid included model selection. Cancelled.");
  return catalog.models.filter(m => selected.includes(modelId(m.key))).map(m => ({
    ...m, billing: "included" as const, access: "available" as const,
  }));
}

export function inclusionPrompt(catalog: Catalog) {
  check(catalog.models.length, "No profiled subscription models available in this session.");
  return "Listed models: " + catalog.models.map(m => modelId(m.key)).join(", ") +
    "\nConfirm plan access without extra credits. Type included for all, or enter only included IDs. Enter cancels.";
}

export async function permittedCatalog(catalog: Catalog, team: LiveTeam): Promise<Catalog> {
  if (!team) return catalog;
  await team.assertCurrent();
  const models = catalog.models.filter(m => team.allows(m.key));
  check(models.length, "No profiled models are permitted for this team and session.");
  return { ...catalog, models };
}

function liveRequest(catalog: Catalog, text: string, answer: string, previous?: State): Request {
  return {
    version: 1, requestId: randomUUID(), harness: catalog.harness,
    active: catalog.active, allowedProviders: ["openai-codex"],
    models: includedModels(catalog, answer),
    // Conservative prompt estimate plus headroom for system instructions and output.
    task: { text, contextTokens: catalog.historyTokens + Buffer.byteLength(text) + 16384, previous },
  };
}

export function advise(catalog: Catalog, text: string, answer: string, previous?: State, ratings?: readonly Rating[]) {
  return recommend(liveRequest(catalog, text, answer, previous), ratings);
}

export async function offer(catalog: Catalog, text: string, answer: string, team: LiveTeam, ratings?: readonly Rating[]) {
  if (!team) return { result: advise(catalog, text, answer, undefined, ratings), confirm: undefined };
  return team.prepare(liveRequest(catalog, text, answer), catalog.session);
}

export function teamStop(team: LiveTeam, review: boolean) {
  if (!team) return;
  if (review) return "Team mode requires review. Selection stopped.";
  if (team.previewOnly) return "Preview only. This host cannot enforce the team's capability restrictions.";
}

type Recommendation = Extract<ReturnType<typeof recommend>, { decision: "recommend" }>;
export function choices(result: Recommendation, active?: string) {
  return [result.model, ...result.alternatives].map(key => ({
    key, label: modelId(key) + (key === result.model ? " (recommended)" : "") +
      (key === active ? " (current)" : ""),
  }));
}

export function assertFresh(before: Catalog, after: Catalog) {
  check(JSON.stringify(before) === JSON.stringify(after),
    "Session, model access or capabilities changed. Start a fresh selection.");
}
