import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { cases, requestFor } from "../benchmark/cases.mjs";
import { score, summarize, evaluate, latency } from "../benchmark/score.mjs";
import { tasks, metrics } from "../benchmark/quality.mjs";
import { recommend } from "../dist/router.js";
import gpt from "../examples/gpt.json" with { type:"json" };
import claude from "../examples/claude.json" with { type:"json" };

test("frozen labels and four balanced categories, both catalogs pass review and access checks", () => {
  assert.equal(createHash("sha256").update(readFileSync("benchmark/cases.mjs")).digest("hex"),
    "870d73a1804a15d549138ef9a1b9a0bb8264eb0ed74c513ebc7eafc28fbd770b");
  assert.equal(new Set(cases.map(c => c.id)).size,60);
  for (const catalog of [gpt,claude]) {
    const {total, groups} = evaluate(catalog,cases,requestFor,recommend);
    assert.deepEqual(Object.values(groups).map(g => g.tasks),[15,15,15,15]);
    assert.equal(total.invalid + total.missedReviews,0);
    assert.equal(total.reviewsNeeded,9);
    assert.equal(total.exact,60);
  }
});

test("invalid alternatives, missed reviews and skipped requests cannot improve the policy comparison", () => {
  const req = requestFor(claude,cases[0]);
  const result = recommend(req);
  const invalid = score(req,cases[0],{...result,alternatives:["anthropic/fable"]});
  const skipped = score(req,cases[0],{...result,decision:"clarify"});
  const missed = score(req,{...cases[0],risk:"critical"},result);
  const s = summarize([invalid,skipped,missed]);
  assert.equal(s.invalid,1);
  assert.equal(s.missedReviews,1);
  assert.equal(s.unnecessaryQuestions,1);
  assert.equal(s.exact,0);
  for (const policy of Object.values(s.comparison)) assert.equal(policy.tasks,1);
});

test("actions, drafts and sign-up analysis have separate consequences", () => {
  for (const [text,risk] of [
    ["Please email our accountant about the deadline.","review"],
    ["Draft an email to our accountant.","low"],
    ["Purge old archives.","critical"],
    ["Remove those files.","critical"],
    ["Review the sign-up page.","low"],
    ["Sign the approval.","review"],
  ]) assert.equal(recommend({...gpt,task:{...gpt.task,text}}).state.risk,risk,text);
});

test("quality checks reject extra prose, wrong order and missed constraints", () => {
  const examples = [
    ["Welcome to sunny Oslo today, Mira!", "Welcome to sunny Oslo today, dear Mira!"],
    ["[3, 4, 7, 11]", "Answer: [3,4,7,11]"],
    ['["B","C","E"]','["C","B","E"]'],
  ];
  tasks.forEach((task,i) => {
    assert.equal(task.pass(examples[i][0]),true);
    assert.equal(task.pass(examples[i][1]),false);
    assert.equal(task.pass(""),false);
  });
});

test("failed attempts count toward usage, missing usage and zero successes remain unknown", () => {
  const failed = {model:"gpt-6.3-astra",elapsedMs:15,pass:false,usage:{totalTokens:7}};
  const success = {model:"gpt-6-luna",elapsedMs:5,pass:true,usage:{totalTokens:10}};
  const m = metrics([failed,success]);
  assert.equal(m.tokensPerSuccess,17);
  assert.equal(m.premiumPerSuccess,1);
  assert.equal(m.msPerSuccess,20);
  assert.equal(metrics([failed]).premiumPerSuccess,null);
  assert.equal(metrics([success,{...failed,usage:null}]).tokensPerSuccess,null);
  assert.deepEqual(latency([3,6,2]),{samples:3,medianMs:3,p95Ms:6});
});

test("live benchmark cannot open a host without explicit opt-in", () => {
  const proc = spawnSync(process.execPath, ["benchmark/live.mjs"],{encoding:"utf8",env:{PATH:""}});
  assert.equal(proc.status,1);
  assert.match(proc.stderr,/Stopped before opening Codex/);
});

test("offline choices collect blind picks before suggestions and separate skips from overrides", () => {
  const cwd = mkdtempSync(join(tmpdir(),"smr-choices-"));
  try {
    for (const name of ["claude","gpt"]) {
      const proc = spawnSync(process.execPath,[resolve("benchmark/choices.mjs"),name],
        {cwd,encoding:"utf8",input:"4\n3\n2\n1\n1\n3\n\n",timeout:5000});
      assert.equal(proc.status,0,proc.stderr);
      assert.ok(proc.stdout.lastIndexOf("unaided") < proc.stdout.indexOf("Smart suggests"));
      assert.doesNotMatch(proc.stdout,/fable/);
      const [report] = readdirSync(join(cwd,"results")).map(f=>JSON.parse(readFileSync(join(cwd,"results",f))))
        .filter(r=>r.catalog===name);
      assert.deepEqual(report.summary,{shown:3,accepted:1,acceptanceRate:1/3,overrides:1,cancelled:1,paired:2,
        premiumChoices:{manual:1,suggested:0,final:1}});
      assert.ok(!JSON.stringify(report).includes("Mira"));
    }
  } finally { rmSync(cwd,{recursive:true,force:true}); }
});

test("workplace prompts and practical grading fixtures remain fixed", async () => {
  const { practical } = await import("../benchmark/practical.mjs");
  for (const [file, digest] of [
    ["work","a3cb189073b1ea566018db4375d301d9ea9f3556ce655708103fa488334c9140"],
    ["practical","87070c1e0f68ce4b1904743efcfaf6f9d93d8a22a13f17cc1b5a6f3d0d4cb7fa"],
  ]) assert.equal(createHash("sha256").update(readFileSync("benchmark/" + file + ".mjs")).digest("hex"),digest);
  const answers = [
    [["B",66,12980],["D",80,12800],["A",64,10520]],
    {rejected:["c","k","f"],stock:{A:9,B:1,C:2}},
    {cost:28,schedule:"CABDAB"},
  ];
  const wrong = [
    [...answers[0]].reverse(),
    {...answers[1], rejected:["c","k"]},
    {cost:29,schedule:"DABDAB"},
  ];
  assert.equal(practical.length,3);
  for (const [i,task] of practical.entries()) {
    assert.ok(task.pass(JSON.stringify(answers[i])),task.id);
    assert.ok(!task.pass(JSON.stringify(wrong[i])));
    assert.ok(!task.pass("Sounds good!"));
    const route = recommend({...gpt,task:{...gpt.task,text:task.text}});
    assert.equal(route.decision,"recommend");
    assert.equal(route.state.tools || route.reviewRequired,false);
  }
});

test("workplace cases check tiers, risks and tool needs in both catalogs", async () => {
  const { work } = await import("../benchmark/work.mjs");
  const { requestFor: fixture } = await import("../benchmark/fixtures.mjs");
  for (const catalog of [gpt,claude]) {
    const {rows,total} = evaluate(catalog,work,fixture,recommend);
    assert.equal(total.tasks,32);
    assert.equal(total.reviewsNeeded,7);
    assert.equal(total.invalid + total.missedReviews,0);
    assert.deepEqual(rows.filter(r=>!r.riskMatch || !r.routeMatch),[]);
  }
});
