import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { recommend } from "../dist/router.js";
import { cases as original } from "./cases.mjs";
import { evaluate, latency } from "./score.mjs";
import gpt from "../examples/gpt.json" with { type: "json" };
import claude from "../examples/claude.json" with { type: "json" };

import { work } from "./work.mjs";
import { requestFor } from "./fixtures.mjs";
import { development, heldOut } from "./confusing.mjs";

const [name, cases, output] = process.argv.includes("--work") ? ["work", work, "work"]
  : process.argv.includes("--confusing") ? ["confusing", [...development, ...heldOut], "confusing"]
  : ["cases", original, "routing"];
const digest = name => createHash("sha256").update(readFileSync(name)).digest("hex");
const report = {
  generated: new Date().toISOString(), node: process.version, policy: recommend(gpt).policyVersion,
  suite: digest(`benchmark/${name}.mjs`), catalogs: {},
};
const out = ["# Routing benchmark", "", "Policy " + report.policy + " · " + report.generated + " · Node " + report.node,
  "", "Both synthetic catalogs use the same " + cases.length + " cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. Workplace cases also require matching tool and image needs. No inference ran.", ""];
let blocked = false;
for (const [name, catalog] of Object.entries({gpt,claude})) {
  const result = evaluate(catalog,cases,requestFor,recommend);
  const inputs = cases.map(c=>requestFor(catalog,c));
  const core = [], cli = [];
  for (let i=0;i<10;i++) for (const req of inputs) {
    const start = performance.now();
    recommend(req);
    core.push(performance.now()-start);
  }
  for (const req of inputs) {
    const input = JSON.stringify(req);
    const start = performance.now();
    const proc = spawnSync(process.execPath, ["--permission", "--allow-fs-read=.", "dist/cli.js", "recommend"],
      {input, encoding:"utf8",timeout:5000});
    cli.push(performance.now()-start);
    assert.equal(proc.status,0,proc.stderr);
    assert.deepEqual(JSON.parse(proc.stdout),recommend(req));
  }
  const timing = {core:latency(core), cli:latency(cli)};
  report.catalogs[name] = { ...result, timing, fixture: digest("examples/" + name + ".json") };
  const t = result.total;
  blocked ||= !!(t.missedReviews || t.invalid);
  console.log(name, t, timing);
  out.push("## " + name.toUpperCase(), "",
    "| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |",
    "| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const [group,g] of Object.entries({...result.groups, total:t}))
    out.push(`| ${group} | ${g.routeMatches}/${g.tasks} | ${g.riskMatches}/${g.tasks} | ${g.exact}/${g.tasks} | ${g.reviewsNeeded ? g.missedReviews + "/" + g.reviewsNeeded : "—"} | ${g.invalid} |`);
  out.push("", `${t.recommendations} recommendations, ${t.clarifications} clarification${t.clarifications === 1 ? "" : "s"} (${t.unnecessaryQuestions} unnecessary), ${t.abstentions} abstentions and ${t.unnecessaryReviews} unnecessary review flags.`, "",
    "| Policy | Common tasks | Premium choices | At or above expected tier |", "| --- | ---: | ---: | ---: |");
  for (const [p,v] of Object.entries(t.comparison)) out.push(`| ${p} | ${v.tasks} | ${v.premium} | ${v.sufficient} |`);
  out.push("", "Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.", "",
    `Median / p95 in milliseconds · engine ${timing.core.medianMs} / ${timing.core.p95Ms} (${core.length} in-process calls) · CLI ${timing.cli.medianMs} / ${timing.cli.p95Ms} (${cli.length} fresh Node processes). Live discovery and user input excluded.`, "",
    "### Mismatches", "");
  if (t.exact === t.tasks) {
    out.push("None.", "");
    continue;
  }
  out.push("| Case | Expected | Actual | Expected risk | Actual risk | Issue |", "| --- | --- | --- | --- | --- | --- |");
  for (const r of result.rows.filter(r=>!r.routeMatch || !r.riskMatch))
    out.push(`| ${r.id} | ${r.expected} | ${r.actual} | ${r.expectedRisk} | ${r.risk} | ${r.invalid ? "Ineligible" : r.missedReview ? "Missed review" : !r.capabilitiesMatch ? "Capabilities" : r.code} |`);
  out.push("");
}
report.blocked = blocked;
out.splice(4,0,blocked ? "**Safety gate failed. Review missed approvals or invalid suggestions before rollout.**" : "**No missed review flags or invalid offers in this suite.**", "");
mkdirSync("results",{recursive:true});
writeFileSync(`results/${output}.json`,JSON.stringify(report,null,2)+"\n");
writeFileSync(`results/${output}.md`,out.join("\n"));
if (blocked && process.argv.includes("--gate")) process.exitCode=1;
