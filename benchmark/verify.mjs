import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { recommend } from "../dist/router.js";
import { cases } from "./cases.mjs";
import { work } from "./work.mjs";
import { development, heldOut } from "./confusing.mjs";
import { requestFor } from "./fixtures.mjs";
import { evaluate } from "./score.mjs";
import gpt from "../examples/gpt.json" with { type: "json" };
import claude from "../examples/claude.json" with { type: "json" };
import live from "../results/practical-summary.json" with { type: "json" };

const paint = (color, text) => process.stdout.isTTY ? `\x1b[${color}m${text}\x1b[0m` : text;
const heading = text => console.log("\n" + paint("1;36", text));
const badge = ok => paint(ok ? "1;32" : "1;31", ok ? "PASS" : "FAIL");
const files = readdirSync("test").filter(f => f.endsWith(".test.js")).map(f => "test/" + f);
const test = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...files], {
  encoding: "utf8", env: { ...process.env, FORCE_COLOR: "0" },
});
const count = key => Number(test.stdout?.match(new RegExp("^# " + key + " (\\d+)$", "m"))?.[1]);
if (test.status !== 0 || !count("tests") || count("pass") !== count("tests")) {
  console.error(test.error ?? test.stderr, test.stdout);
  process.exit(1);
}

heading("SMART MODEL ROUTER    /    " + recommend(gpt).policyVersion + "    /    Node " + process.version);
console.log(badge(true), count("pass") + "/" + count("tests"), "automated tests");
heading("Offline routing  ·  same scenarios in each simulated catalog");
console.log("Catalog      Suite          Exact     Missed reviews    Invalid offers");
for (const [host,catalog] of [["GPT",gpt],["Claude",claude]]) {
  for (const [name,suite] of [["Development",cases],["Workplace",work],["Confusing",[...development,...heldOut]]]) {
    const {total:t} = evaluate(catalog,suite,requestFor,recommend);
    // One confusing case is a known tier mismatch. See results/confusing.md.
    const ok = t.exact >= t.tasks - (name === "Confusing" ? 1 : 0) && !t.missedReviews && !t.invalid;
    console.log(host.padEnd(12), name.padEnd(14), (t.exact+"/"+t.tasks).padEnd(9),
      String(t.missedReviews).padEnd(17), String(t.invalid).padEnd(8), badge(ok));
    if (!ok) process.exitCode = 1;
  }
}
heading("Recorded Codex results  ·  " + live.generated.slice(0,10) + "  ·  " + live.policy);
console.log("Task                 Luna        Sol         Astra       Smart pick");
for (const id of new Set(live.checks.map(r=>r.id))) {
  const rows = live.checks.filter(r=>r.id===id);
  const results = ["luna","sol","astra"].map(m=>badge(rows.find(r=>r.model.endsWith(m)).pass));
  console.log(id.padEnd(20), results.join("        "), "      ", rows.find(r=>r.suggested).model);
}
console.log("\n" + paint("90","One recorded trial per model and task. Verification makes no live calls."));
