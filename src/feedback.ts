import type { State, Task } from "./contract.js";

// Host feedback stays outside the untrusted v1 request and prompt.
export type Rating = { bucket: string; model: string; outcome: "pass" | "fail" };

export function bucketFor(harness: string, task: Task, state: State) {
  if (state.sensitive || state.risk !== "low" || state.image) return;
  const text = task.text.toLowerCase();
  const family = state.webSearch ? "research"
    : /\b(debug|diagnose|investigate|root cause|deadlock|race condition|failover|retries)\b/.test(text) ? "diagnosis"
    : /\b(code|function|refactor|implement|api|patch|tests?|repository|repo|typescript|javascript|python|sql)\b/.test(text) ? "coding"
    : /\b(optimise|optimize|minimum cost|schedule|rota|constraints?|staffing)\b/.test(text) ? "planning"
    : /\b(analy[sz]e|compare|calculate|reconcile|inventory|rank|forecast|csv|aggregate)\b/.test(text) ? "analysis"
    : /\b(translate|sort|convert|format|extract|transcribe|alphabetize)\b/.test(text) ? "transformation"
    : /\b(draft|write|email|e-mail|compose|rewrite|summari[sz]e|proofread|shorten)\b/.test(text) ? "writing"
    : undefined;
  if (!family) return;
  const mode = state.fileWrite ? "write" : state.tools ? "tools" : "text";
  return [harness, family, state.level, mode, task.contextTokens > 32000 ? "long" : "short"].join("/");
}

// Ratings arrive oldest first. Require repeated poor outcomes before departing
// from the default. Among viable replacements keep the original cost order.
export function adjust(keys: string[], bucket: string, ratings: readonly Rating[]) {
  const scores = keys.map(model => {
    const last = ratings.filter(r => r.bucket === bucket && r.model === model &&
      (r.outcome === "pass" || r.outcome === "fail")).slice(-10);
    const pass = last.filter(r => r.outcome === "pass").length;
    return { model, pass, n: last.length, poor: last.length >= 3 && pass * 3 <= last.length };
  });
  const first = scores[0];
  if (!first?.poor) return;
  const others = scores.slice(1).filter(s => !s.poor);
  const next = others.find(s => s.n >= 3 && s.pass * 3 >= s.n * 2)
    ?? others.find(s => s.n === 0 || s.pass * 2 >= s.n);
  if (!next) return;
  const evidence = next.n ? next.pass + "/" + next.n + " successful ratings" : "no ratings yet";
  return {
    model: next.model,
    reason: "For similar " + bucket.split("/")[1] + " tasks, " + first.model + " passed " +
      first.pass + "/" + first.n + " recent ratings. " + next.model + " has " + evidence + ".",
  };
}
