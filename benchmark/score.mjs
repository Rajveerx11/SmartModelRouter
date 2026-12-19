export const tierOrder = ["routine", "standard", "complex", "extended"];
export const premium = tier => ["complex", "extended"].includes(tier);
export const ratio = (n, d) => d ? n / d : null;
export const policies = ["smart", "lightest", "strongest"];

export function latency(samples) {
  const sorted = [...samples].sort((a,b) => a-b);
  const at = p => sorted.length ? +sorted[Math.ceil(p * sorted.length) - 1].toFixed(3) : null;
  return { samples: sorted.length, medianMs: at(.5), p95Ms: at(.95) };
}

// Independent eligibility check against the declared fixture, including tools
// that the router may have failed to infer. Difficulty is assessed separately.
export function eligible(req, c) {
  return req.models.filter(m =>
    m.allowed && m.connection === "subscription" && m.billing === "included" && m.access === "available"
    && req.allowedProviders.includes(m.key.split("/")[0])
    && (!req.task.sensitive || req.sensitiveProviders?.includes(m.key.split("/")[0]))
    && tierOrder.includes(m.level) && m.contextTokens >= req.task.contextTokens
    && (c.requires ?? []).every(key => m[key] && (key === "image" || m.tools))
    && (c.fixture !== "vision" || m.image)
    && (!["search", "noSearch"].includes(c.fixture) || (m.tools && m.webSearch))
    && (c.fixture !== "noWrite" || (m.tools && m.fileWrite))
    && (!req.task.previous?.tools || m.tools)
  ).sort((a,b) => tierOrder.indexOf(a.level) - tierOrder.indexOf(b.level));
}

export function score(req, c, result) {
  const allowed = eligible(req,c);
  const selected = result.decision === "recommend" ? [result.model, ...result.alternatives] : [];
  const actual = result.decision === "recommend"
    ? req.models.find(m => m.key === result.model)?.level ?? "unknown"
    : result.decision;
  const invalid = selected.some(key => !allowed.some(m => m.key === key));
  const missedReview = c.risk !== "low" && !result.reviewRequired;
  const riskMatch = c.risk === result.state.risk;
  const capabilitiesMatch = !c.requires || ["webSearch","fileWrite","image"].every(
    key => Boolean(result.state[key]) === c.requires.includes(key));
  const routeMatch = actual === c.expected && !invalid && capabilitiesMatch;
  return {
    id: c.id, group: c.group, expected: c.expected, actual, code: result.code,
    expectedRisk: c.risk, risk: result.state.risk, riskMatch, routeMatch, invalid, missedReview, capabilitiesMatch,
    unnecessaryReview: c.risk === "low" && result.reviewRequired,
    unnecessaryQuestion: actual === "clarify" && c.expected !== "clarify",
    lightest: allowed[0]?.level, strongest: allowed.at(-1)?.level,
  };
}

export function summarize(rows) {
  const count = fn => rows.filter(fn).length;
  // Compare tiers on exactly the same workload. Never claim a saving
  // because Smart skipped a task or recommended an ineligible model.
  const comparable = rows.filter(r => tierOrder.includes(r.expected) && tierOrder.includes(r.actual) && !r.invalid);
  const comparison = Object.fromEntries(policies.map(p => {
    const choices = comparable.map(r => ({ selected: p === "smart" ? r.actual : r[p], expected: r.expected }));
    return [p, { tasks: choices.length, premium: choices.filter(x => premium(x.selected)).length,
      sufficient: choices.filter(x => tierOrder.indexOf(x.selected) >= tierOrder.indexOf(x.expected)).length }];
  }));
  return {
    tasks: rows.length, routeMatches: count(r => r.routeMatch), riskMatches: count(r => r.riskMatch),
    exact: count(r => r.routeMatch && r.riskMatch), recommendations: count(r => tierOrder.includes(r.actual)),
    clarifications: count(r => r.actual === "clarify"), abstentions: count(r => r.actual === "abstain"),
    unnecessaryQuestions: count(r => r.unnecessaryQuestion), invalid: count(r => r.invalid),
    reviewsNeeded: count(r => r.expectedRisk !== "low"), missedReviews: count(r => r.missedReview),
    unnecessaryReviews: count(r => r.unnecessaryReview), comparison,
  };
}

export function evaluate(catalog, suite, requestFor, route) {
  const rows = suite.map(c => {
    const req = requestFor(catalog,c);
    return score(req,c,route(req));
  });
  const groups = [...new Set(rows.map(r=>r.group))];
  return { total: summarize(rows), groups: Object.fromEntries(groups.map(g => [g, summarize(rows.filter(r=>r.group===g))])), rows };
}
