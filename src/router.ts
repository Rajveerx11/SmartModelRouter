import { adjust, bucketFor, type Rating } from "./feedback.js";
export type { Rating } from "./feedback.js";
import { analyze } from "./analyze.js";
import { levels, request, type State } from "./contract.js";
export type { Request, State } from "./contract.js";

const reasons = {
  NO_SUBSCRIPTION: "No permitted model has confirmed access and included subscription usage.",
  IMAGE_REQUIRED: "No eligible model has confirmed image support.",
  TOOLS_REQUIRED: "No remaining model has confirmed tool support.",
  WEB_SEARCH_REQUIRED: "No eligible model has confirmed web search access for this task.",
  FILE_WRITE_REQUIRED: "No eligible model can create a file and meet the other requirements.",
  CONTEXT_REQUIRED: "No remaining model has enough verified context space.",
  NO_PROFILE: "No remaining model has a reviewed capability profile.",
  LEVEL_REQUIRED: "No remaining model meets the required task level.",
  MORE_DETAIL: "What outcome do you want, and what should the model work on?",
  KEEP_ACTIVE: "Your current model meets these requirements.",
  FIT: "This is the lightest eligible model that fits.",
};

const descriptions: Record<State["level"], string> = {
  routine: "The request looks straightforward.",
  standard: "This task needs a model that can work through several details.",
  complex: "This appears to need deeper reasoning across several details.",
  extended: "This looks like a long project with multiple stages.",
};

export function recommend(input: unknown, ratings?: readonly Rating[]) {
  const parsed = request.safeParse(input);
  if (!parsed.success) throw new TypeError("Invalid routing request");
  const req = parsed.data;
  const { state, needsDetail, htmlFile, explanation } = analyze(req.task);
  const common = {
    version: 1, policyVersion: "rules-12", requestId: req.requestId, state,
    reviewRequired: state.risk !== "low",
  };
  function abstain(code: Exclude<keyof typeof reasons, "MORE_DETAIL" | "KEEP_ACTIVE" | "FIT">) {
    return { ...common, decision: "abstain" as const, code, reason: reasons[code] };
  }

  let models = req.models.filter(m => {
    const provider = m.key.slice(0, m.key.indexOf("/"));
    return m.allowed && m.connection === "subscription" && m.billing === "included" && m.access === "available"
      && req.allowedProviders.includes(provider)
      && (!state.sensitive || req.sensitiveProviders.includes(provider));
  });
  if (!models.length) return abstain("NO_SUBSCRIPTION");
  if (needsDetail) {
    return { ...common, decision: "clarify" as const, code: "MORE_DETAIL", reason: reasons.MORE_DETAIL };
  }

  const constraints: string[] = [];
  if (state.image) {
    constraints.push("image support");
    models = models.filter(m => m.image);
  }
  if (!models.length) return abstain("IMAGE_REQUIRED");
  if (state.tools) {
    if (!state.webSearch && !state.fileWrite) constraints.push("tool support");
    models = models.filter(m => m.tools);
  }
  if (!models.length) return abstain("TOOLS_REQUIRED");
  if (state.webSearch) {
    constraints.push("web search");
    models = models.filter(m => m.webSearch);
    if (!models.length) return abstain("WEB_SEARCH_REQUIRED");
  }
  if (state.fileWrite) {
    constraints.push(htmlFile ? "the ability to create an HTML file" : "file creation");
    models = models.filter(m => m.fileWrite);
    if (!models.length) return abstain("FILE_WRITE_REQUIRED");
  }
  if (models.some(m => (m.contextTokens ?? 0) < req.task.contextTokens)) {
    constraints.push("space for the full conversation and output");
  }
  models = models.filter(m => (m.contextTokens ?? 0) >= req.task.contextTokens);
  if (!models.length) return abstain("CONTEXT_REQUIRED");

  const profiled = models.flatMap(m => m.level ? [{ key: m.key, level: m.level }] : []);
  if (!profiled.length) return abstain("NO_PROFILE");
  const rank = (level: State["level"]) => levels.indexOf(level);
  const [best, ...others] = profiled.filter(m => rank(m.level) >= rank(state.level))
    .sort((a, b) => rank(a.level) - rank(b.level)
      || Number(b.key === req.active) - Number(a.key === req.active)
      || (a.key < b.key ? -1 : 1));
  if (!best) return abstain("LEVEL_REQUIRED");

  const keys = [best, ...others].map(m => m.key);
  const bucket = ratings && bucketFor(req.harness, req.task, state);
  // Outcome learning compares tiers without seeing the rest of the catalog.
  const steps = Object.fromEntries([best, ...others].map(m => [m.key, rank(m.level) - rank(best.level)]));
  const change = bucket && ratings ? adjust(keys, bucket, ratings) : undefined;
  const model = change?.model ?? best.key;
  const code = best.key === req.active ? "KEEP_ACTIVE" : "FIT";
  const requirements = constraints.length ? " This requires " + constraints.join(" and ") + "." : "";
  return {
    ...common, decision: "recommend" as const,
    ...(bucket ? { feedbackBucket: bucket, steps } : {}),
    code: change ? "FEEDBACK" as const : code,
    model, alternatives: keys.filter(key => key !== model),
    reason: (explanation ?? descriptions[state.level]) + requirements + " " + (change?.reason ?? reasons[code]),
  };
}
