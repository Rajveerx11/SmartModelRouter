import { createInterface } from "node:readline/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { recommend } from "../dist/router.js";
import { tasks } from "./quality.mjs";
import { eligible, premium, ratio } from "./score.mjs";
import gpt from "../examples/gpt.json" with {type:"json"};
import claude from "../examples/claude.json" with {type:"json"};

const name = process.argv[2];
if (!["gpt","claude"].includes(name)) {
  console.error("Choose gpt or claude for this offline exercise.");
  process.exit(2);
}

const catalog = name === "gpt" ? gpt : claude;
const rl = createInterface({ input: process.stdin, output: process.stdout });
const lines = rl[Symbol.asyncIterator]();
console.log("Offline exercise. No prompts sent. Only choice IDs and timings are saved locally.");
async function pick(models, label) {
  for (;;) {
    process.stdout.write(label + " (number or Enter to skip) ");
    const line = await lines.next();
    if (line.done) process.exit(0);
    const answer = line.value.trim();
    if (!answer) return null;
    const option = models.find((_,i) => String(i+1) === answer);
    if (option) return option.key;
  }
}
const rows = [];
try {
  // Collect every unaided choice before showing the first suggestion.
  for (const reveal of [false,true]) {
    for (const [i,task] of tasks.entries()) {
      const req = structuredClone(catalog);
      req.task.text = task.text;
      const options = eligible(req,task);
      console.log("\n" + task.text);
      options.forEach((m,j) => console.log(j+1, m.key));
      if (!reveal) {
        const start = performance.now();
        const manual = await pick(options, "Your unaided pick");
        rows.push({ id:task.id, manual, manualMs:Math.round(performance.now()-start) });
        continue;
      }
      const result = recommend(req);
      const row = rows[i];
      row.decision = result.decision;
      if (result.decision !== "recommend") continue;
      row.suggested = result.model;
      console.log("Smart suggests", result.model, result.reason);
      const start = performance.now();
      row.final = await pick(options, "Your final pick");
      row.finalMs = Math.round(performance.now()-start);
    }
  }
  const shown = rows.filter(r => r.suggested);
  const accepted = shown.filter(r => r.final === r.suggested).length;
  const paired = shown.filter(r => r.final && r.manual);
  const summary = {
    shown: shown.length, accepted, acceptanceRate: ratio(accepted,shown.length),
    overrides: shown.filter(r => r.final && r.final !== r.suggested).length,
    cancelled: shown.filter(r => !r.final).length, paired: paired.length,
    premiumChoices: Object.fromEntries(["manual","suggested","final"].map(key =>
      [key, paired.filter(r => premium(catalog.models.find(m => m.key === r[key]).level)).length])),
  };
  mkdirSync("results", {recursive:true});
  const file = "results/choices-" + Date.now() + ".json";
  writeFileSync(file, JSON.stringify({catalog:name, policy:recommend(catalog).policyVersion, rows, summary},null,2)+"\n",
    {mode:0o600, flag:"wx"});
  console.log(summary, file);
} finally {
  rl.close();
}
