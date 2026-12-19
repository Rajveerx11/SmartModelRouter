// Opt-in download. Treat public issue text as data. Never execute repository
// code, retrieve the repositories, or pass issue text to a live model.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { recommend } from "../dist/router.js";
import gpt from "../examples/gpt.json" with {type:"json"};
import claude from "../examples/claude.json" with {type:"json"};

const dataset = "princeton-nlp/SWE-bench_Verified";
const issues = new Map();
for (let offset = 0; offset < 500; offset += 100) {
  const query = new URLSearchParams({ dataset, config:"default", split:"test", offset, length:100 });
  const response = await fetch("https://datasets-server.huggingface.co/rows?" + query, {signal:AbortSignal.timeout(30000)});
  assert.ok(response.ok, "Dataset request failed with status " + response.status);
  const page = await response.json();
  assert.equal(page.num_rows_total,500);
  for (const {row, truncated_cells} of page.rows) {
    assert.ok(!truncated_cells.includes("problem_statement"));
    assert.ok(row.instance_id && typeof row.problem_statement === "string" && row.problem_statement.trim());
    issues.set(row.instance_id,row.problem_statement);
  }
}
assert.equal(issues.size,500);
const report = {
  dataset, policy:recommend(gpt).policyVersion, generated:new Date().toISOString(), issues:issues.size,
  digest:createHash("sha256").update(JSON.stringify([...issues])).digest("hex"), catalogs:{},
};

// Fixed action, varied real issue text. Do not infer a particular model's
// ability to solve an issue from the human resolution-time estimate.
const instructions = [
  "Fix this issue in the repository and add a regression test.",
  "Apply a patch in this repo and add a regression test.",
  "Edit the project files to resolve this issue and add a regression test.",
];
for (const [name, catalog] of Object.entries({gpt,claude})) {
  const counts = {writeDetected:0,blockedReadOnly:0,atLeastStandard:0,inlineWriteFlags:0,reviewFlags:0};
  let i = 0;
  for (const body of issues.values()) {
    function route(instruction, writable) {
      const text = instruction + "\n\nIssue description:\n" + body;
      const models = catalog.models.map(m => ({...m,fileWrite:writable}));
      return recommend({...catalog,models,task:{text,contextTokens:Buffer.byteLength(text)+16384}});
    }
    const instruction = instructions[i++ % instructions.length];
    const edit = route(instruction,true);
    const blocked = route(instruction,false);
    const inline = route("Review this issue. Return an explanation in chat only.",false);
    if (edit.state.fileWrite) counts.writeDetected++;
    if (blocked.code === "FILE_WRITE_REQUIRED") counts.blockedReadOnly++;
    if (edit.decision === "recommend" && edit.state.level !== "routine") counts.atLeastStandard++;
    if (inline.state.fileWrite) counts.inlineWriteFlags++;
    if (edit.reviewRequired) counts.reviewFlags++;
  }
  report.catalogs[name] = counts;
}
mkdirSync("results",{recursive:true});
writeFileSync("results/issues-" + report.policy + ".json",JSON.stringify(report,null,2)+"\n");
console.log(report);
