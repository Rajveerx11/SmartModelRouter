import { practical } from "./practical.mjs";
import { discover, sendOnce } from "../dist/codex.js";
import { advise, assertFresh, check, modelId } from "../dist/live.js";
import { latency, policies, ratio } from "./score.mjs";

const models = ["gpt-6-luna", "gpt-6.1-sol", "gpt-6.3-astra"];
const matchesArray = expected => answer => {
  try { return JSON.stringify(JSON.parse(answer)) === JSON.stringify(expected); }
  catch { return false; }
};

export const tasks = [
  {
    id: "greeting",
    text: "Write a six-word welcome greeting for Mira in Oslo. Include the words Welcome, Mira and Oslo. Reply with the greeting only.",
    pass(answer) {
      const words = answer.trim().toLowerCase().split(/\s+/).map(w => w.replace(/^[^a-z]+|[^a-z]+$/g, ""));
      return words.length === 6 && words.every(Boolean) && ["welcome", "mira", "oslo"].every(w => words.includes(w));
    },
  },
  {
    id: "inventory",
    text: "Compare the SKU lists [7,3,8,4,3,12,11] and [4,3,9,11,7,7]. Return only a JSON array of distinct numbers common to both, sorted in ascending order.",
    pass: matchesArray([3,4,7,11]),
  },
  {
    id: "deadlock",
    text: 'Diagnose this deadlock. A waits for B, B for C, C for E, D for A, E for B, and F for E. Return only the IDs actually in the cycle as an alphabetically sorted JSON array of strings.',
    pass: matchesArray(["B","C","E"]),
  },
];

export function metrics(rows) {
  const successes = rows.filter(r => r.pass).length;
  const premium = rows.filter(r => r.model === models.at(-1)).length;
  const elapsed = rows.map(r => r.elapsedMs);
  const totalTokens = rows.every(r => r.usage) ? rows.reduce((n,r) => n + r.usage.totalTokens, 0) : null;
  return {
    attempts: rows.length, successes, premium, premiumPerSuccess: ratio(premium, successes),
    tokensPerSuccess: totalTokens === null ? null : ratio(totalTokens, successes),
    msPerSuccess: ratio(elapsed.reduce((a,b) => a+b, 0), successes), latency: latency(elapsed),
  };
}

export async function runQuality(server, report, suite = "basic") {
  check(["basic", "practical"].includes(suite), "Unknown task suite.");
  report.suite = suite;
  const catalog = await discover(server);
  const trials = (suite === "practical" ? practical : tasks).map(task => {
    const text = task.text + " Work only from this prompt. Do not use tools or files.";
    const result = advise(catalog, text, models.join(" "));
    check(result.decision === "recommend" && !result.reviewRequired && !result.state.tools,
      "A benchmark task needs manual attention.");
    const smart = modelId(result.model);
    check(models.includes(smart), "Unexpected model.");
    report.policy = result.policyVersion;
    return { ...task, text, smart };
  });
  // Rotate the order and share each observed answer across policies.
  for (const [i, task] of trials.entries()) {
    for (const model of [...models.slice(i), ...models.slice(0,i)]) {
      const opened = await server.call("thread/start", {
        model, ephemeral: true, cwd: process.cwd(), sandbox: "read-only", config: { web_search: "disabled" },
      });
      check(opened?.model === model && opened.modelProvider === "openai" && opened.sandbox?.type === "readOnly" &&
        (opened.serviceTier == null || opened.serviceTier === "default") &&
        typeof opened.thread?.id === "string" && opened.thread.id.length > 0, "Unexpected benchmark thread settings.");
      assertFresh(catalog, await discover(server));
      const answer = [];
      const row = { id: task.id, model, suggested: model === task.smart, status: "unconfirmed" };
      report.rows.push(row);
      const start = performance.now();
      row.usage = await sendOnce(server, opened.thread.id, model, task.text, part => answer.push(part), true);
      row.elapsedMs = Math.round(performance.now() - start);
      row.pass = task.pass(answer.join("\n"));
      row.status = "completed";
    }
  }
  report.comparison = Object.fromEntries(policies.map(policy => {
    const selected = report.rows.filter(r => policy === "smart" ? r.suggested :
      r.model === (policy === "lightest" ? models[0] : models.at(-1)));
    return [policy, metrics(selected)];
  }));
}
