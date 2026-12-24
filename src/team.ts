import { z } from "zod";
import { identifier, modelKey, request, type Request } from "./contract.js";
import { recommend } from "./router.js";

const capability = z.enum(["webSearch", "fileWrite", "image", "tools"]);
const rules = z.strictObject({
  allowedModels: z.array(modelKey).max(512).optional(),
  denyCapabilities: z.array(capability).max(4).optional(),
  allowSensitive: z.boolean().optional(),
  requireReview: z.boolean().optional(),
});
const scope = z.strictObject({ organization: identifier, team: identifier, project: identifier });
const policy = z.strictObject({
  version: z.literal(1),
  organization: identifier,
  revision: z.int().positive(),
  defaults: rules.required({ allowedModels: true }),
  teams: z.array(z.strictObject({ id: identifier, rules })).min(1).max(512),
  projects: z.array(z.strictObject({
    id: identifier, teams: z.array(identifier).min(1).max(512), rules,
  })).min(1).max(512),
}).refine(p => {
  const teams = new Set(p.teams.map(t => t.id));
  return teams.size === p.teams.length &&
    new Set(p.projects.map(t => t.id)).size === p.projects.length &&
    p.projects.every(project => project.teams.every(id => teams.has(id)));
});

export type TeamPolicy = z.input<typeof policy>;
export type TeamScope = z.input<typeof scope>;
export type TeamSnapshot = { request: Request; policy: TeamPolicy; scope: TeamScope; session: string };

export class TeamError extends Error {
  constructor(readonly code: "INVALID_POLICY" | "UNKNOWN_SCOPE" | "INVALID_REQUEST" | "STALE_SELECTION" |
    "CHOICE_DENIED" | "ALREADY_USED") {
    super(code);
  }
}

export function parsePolicy(document: unknown) {
  const p = policy.safeParse(document);
  if (!p.success) throw new TeamError("INVALID_POLICY");
  return p.data;
}

// The host supplies scope separately. It must never be parsed from a task or
// selected by a model. A project explicitly lists which teams can use it.
export function resolveTeam(document: unknown, context: unknown) {
  const p = parsePolicy(document);
  const s = scope.safeParse(context);
  if (!s.success || s.data.organization !== p.organization) throw new TeamError("UNKNOWN_SCOPE");
  const team = p.teams.find(t => t.id === s.data.team);
  const project = p.projects.find(t => t.id === s.data.project);
  if (!team || !project?.teams.includes(team.id)) throw new TeamError("UNKNOWN_SCOPE");
  const layers = [
    ["organization", p.defaults], ["team", team.rules], ["project", project.rules],
  ] as const;
  return { context: s.data, document: p, layers };
}

function validate(input: unknown, document: unknown, context: unknown) {
  const resolved = resolveTeam(document, context);
  const req = request.safeParse(input);
  if (!req.success) throw new TeamError("INVALID_REQUEST");
  return { req: req.data, ...resolved };
}

function evaluate({req, context, document, layers}: ReturnType<typeof validate>) {
  const applied: string[] = [];
  let models = req.models;
  let review = false;
  for (const [layer, rule] of layers) {
    if (rule.allowedModels) {
      const allowed = new Set(rule.allowedModels);
      const remaining = models.filter(model => allowed.has(model.key));
      if (remaining.length < models.length) applied.push(layer + ".allowedModels");
      models = remaining;
    }
    if (rule.requireReview) {
      review = true;
      applied.push(layer + ".requireReview");
    }
  }
  // Preserve higher host floors and prior-turn risk. Team requests never use
  // a personal feedback store, even when the host also offers personal mode.
  const task = { ...req.task };
  if (review && task.minRisk !== "critical") task.minRisk = "review";
  const routed = recommend({ ...req, task, models });
  const { state } = routed;
  const blocked: string[] = [];
  for (const [layer, rule] of layers) {
    if (state.sensitive && (rule.allowSensitive === false ||
        (layer === "organization" && rule.allowSensitive !== true))) {
      blocked.push(layer + ".sensitive");
    }
    for (const key of new Set(rule.denyCapabilities)) {
      if (state[key]) blocked.push(layer + "." + key);
    }
  }
  // Distinguish a policy exclusion from a subscription or capability gap.
  if (models.length < req.models.length && routed.decision === "abstain" &&
      recommend({ ...req, task }).decision === "recommend") blocked.push("models");
  const result = blocked.length ? {
    version: routed.version, policyVersion: routed.policyVersion, requestId: routed.requestId,
    decision: "abstain" as const, code: "POLICY_BLOCKED" as const, state,
    reviewRequired: routed.reviewRequired, reason: "Blocked by team policy (" + blocked.join(", ") + ").",
  } : routed;
  const audit = {
    ...context, revision: document.revision, policyVersion: result.policyVersion,
    decision: result.decision, code: result.code, reviewRequired: result.reviewRequired,
    ...(result.decision === "recommend" ? { suggested: result.model } : {}),
    applied, blocked,
  };
  return { result, audit };
}

export function evaluateTeam(input: unknown, document: unknown, context: unknown) {
  return evaluate(validate(input, document, context));
}

// Run in a trusted host. Keep the original validated values private so a
// mutated preview cannot grant access. Even a rejected confirmation is final.
export function prepareTeamSelection(read: () => TeamSnapshot) {
  function snapshot() {
    const data = read();
    if (typeof data.session !== "string" || !data.session) throw new TeamError("INVALID_REQUEST");
    const checked = validate(data.request, data.policy, data.scope);
    const identity = JSON.stringify([data.session, checked.req, checked.document, checked.context]);
    return { identity, ...evaluate(checked) };
  }
  const initial = snapshot();
  let used = false;
  return {
    result: initial.result,
    audit: initial.audit,
    confirm(selected: string) {
      if (used) throw new TeamError("ALREADY_USED");
      used = true;
      const fresh = snapshot();
      if (fresh.identity !== initial.identity) throw new TeamError("STALE_SELECTION");
      const { result, audit } = fresh;
      if (result.decision !== "recommend" || result.reviewRequired ||
          ![result.model, ...result.alternatives].includes(selected)) throw new TeamError("CHOICE_DENIED");
      return { model: selected, audit: { ...audit, selected, override: selected !== result.model } };
    },
  };
}
