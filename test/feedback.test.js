import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { recommend } from "../dist/router.js";
import { openHistory } from "../dist/history.js";
import { runClaude } from "../dist/claude.js";
import gpt from "../examples/gpt.json" with {type:"json"};

const [luna,sol,astra] = gpt.models.map(m=>m.key);
const bucket = recommend(gpt,[]).feedbackBucket;
const votes = (model,outcome,n=3) => Array.from({length:n},()=>({bucket,model,outcome}));
const bad = votes(luna,"fail");
const task = props => ({...gpt,task:{...gpt.task,...props}});

test("cold start, repeated failures, explicit alternatives and recovery",()=>{
  assert.equal(recommend(gpt).feedbackBucket,undefined);
  assert.equal(recommend(gpt,bad.slice(0,2)).model,luna);
  const next = recommend(gpt,bad);
  assert.equal(next.model,sol);
  assert.equal(next.code,"FEEDBACK");
  assert.deepEqual(next.alternatives,[luna,astra]);
  assert.match(next.reason,/0\/3/);
  assert.equal(recommend(gpt,[...bad,...votes(astra,"pass")]).model,astra);
  assert.equal(recommend(gpt,[...bad,...votes(astra,"pass"),...votes(sol,"pass")]).model,sol);
  assert.equal(recommend(gpt,[...bad,...votes(sol,"fail"),...votes(astra,"fail")]).model,luna);
  assert.equal(recommend(gpt,[...votes(luna,"fail",50),...votes(luna,"pass",10)]).model,luna);
});

test("ratings cannot cross host, task, tool, privacy or minimum-level boundaries",()=>{
  for (const req of [
    {...gpt,harness:"pi"}, task({text:"Translate this to French"}),task({fileWrite:true}),
    task({image:true}),task({minRisk:"review"}),task({minRisk:"critical"}),
    {...task({sensitive:true}),sensitiveProviders:gpt.allowedProviders},
  ]) assert.equal(recommend(req,bad).model,luna);
  assert.equal(recommend(task({minRisk:"review"}),bad).feedbackBucket,undefined);
  assert.equal(recommend(task({minLevel:"complex"}),bad).model,astra);
  assert.equal(recommend(task({text:"Do it"}),bad).decision,"clarify");
  assert.throws(()=>recommend({...gpt,ratings:bad}));
  for (const changes of [{billing:"credits"},{allowed:false},{access:"denied"},{contextTokens:1}]) {
    const catalog = {...gpt,models:gpt.models.map(m=>m.key===sol ? {...m,...changes} : m)};
    assert.equal(recommend(catalog,[...bad,...votes(sol,"pass")]).model,astra);
  }
  assert.equal(recommend({...gpt,models:[]},bad).decision,"abstain");
});

function temp(t) {
  const root = mkdtempSync(join(tmpdir(),"smr-feedback-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return root;
}
test("single-use tickets survive restart and the local CLI validates actual model and reset", t=>{
  const root = temp(t);
  const store = openHistory(root);
  const id = store.ticket(bucket,[luna,sol]);
  store.close();
  const cli = (...args) => spawnSync(process.execPath,["dist/cli.js","feedback",...args],
    {encoding:"utf8",env:{...process.env,XDG_STATE_HOME:root}});
  assert.equal(cli("rate",id,"pass",astra).status,1);
  assert.equal(cli("rate",id,"pass").status,1);
  assert.equal(cli("rate",id,"pass",sol).status,0);
  assert.equal(cli("rate",id,"fail",sol).status,1);
  assert.match(cli("stats").stdout,/gpt-6.1-sol.*1 passed/);
  assert.equal(cli("reset").status,2);
  assert.match(cli("stats").stdout,/gpt-6.1-sol/);
  assert.equal(cli("reset","--confirm").status,0);
  assert.match(cli("stats").stdout,/No recent ratings/);
  assert.equal(statSync(join(root,"smart-model-router")).mode & 0o077,0);
});

test("the latest ten ratings count and old tickets and ratings expire", t=>{
  const root = temp(t);
  const clock = t.mock.method(Date,"now",()=>1700000000000);
  const history = openHistory(root);
  t.after(()=>history.close());
  history.save(bucket,luna,"pass");
  for (let i=0;i<10;i++) history.save(bucket,luna,"fail");
  assert.deepEqual(history.ratings().map(row=>({...row})),votes(luna,"fail",10));
  const id = history.ticket(bucket,[luna]);
  clock.mock.mockImplementation(()=>1700000000000+91*86400000);
  assert.deepEqual(history.ratings(),[]);
  assert.throws(()=>history.rate(id,"pass"));
});

test("Claude handoff stores no prompt and accepts only a user-reported offered alias", async t=>{
  const root = temp(t);
  const store = openHistory(root);
  const original = process.env.PATH;
  t.after(()=>{process.env.PATH=original;});
  writeFileSync(join(root,"claude"),`#!/bin/sh
echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"pro","email":"private@example.org"}'
`,{mode:0o700});
  process.env.PATH = root;
  const input = ["haiku sonnet opus","neither","Draft a thank-you email to SecretName"];
  const output = [];
  await runClaude(async()=>input.shift(),s=>output.push(s),false,store);
  const id = output.join("\n").match(/rate ([a-f0-9]{16})/)?.[1];
  assert.ok(id,output.join(" "));
  assert.deepEqual(store.ratings(),[]);
  store.rate(id,"pass","sonnet");
  assert.equal(store.ratings()[0].model,"anthropic/sonnet");
  input.push("haiku sonnet", "neither", "Draft an email to SecretName");
  await runClaude(async()=>input.shift(),s=>output.push(s),false,store,undefined,true);
  const hook = JSON.parse(output.at(-1).slice("Outcome hook ".length));
  assert.equal(hook.harness,"claude-code");
  const evidence = {...hook,status:"completed",checks:{passed:1,failed:0}};
  assert.throws(()=>store.outcomes.record({...evidence,model:"anthropic/opus"}));
  assert.equal(store.outcomes.record({...evidence,model:"anthropic/sonnet"}).outcome,"pass");
  store.close();
  const bytes = readFileSync(join(root,"smart-model-router","feedback.sqlite"));
  for (const token of ["SecretName","private@example.org"]) assert.ok(!bytes.includes(token));
});

test("preferences are isolated, expire, reset and defer to poor quality ratings",async t=>{
  const { choiceBucket, preferenceAllowed } = await import("../dist/feedback.js");
  const root = temp(t);
  const now = t.mock.method(Date,"now",()=>1700000000000);
  const history = openHistory(root);
  t.after(()=>history.close());
  const email = choiceBucket(bucket,"Draft a thank you email to our supplier.");
  const pick = key=>history.recordChoice(email,luna,key);
  for (const key of [sol,astra,sol,sol]) pick(key);
  assert.equal(history.preferred(email,luna),undefined);
  pick(sol);
  assert.equal(history.preferred(email,luna),sol);
  assert.equal(history.preferred(email,astra),undefined);
  assert.equal(history.preferred(choiceBucket(bucket,"Summarize this email"),luna),undefined);
  assert.equal(preferenceAllowed(bucket,sol,votes(sol,"fail",1)),false);
  assert.equal(preferenceAllowed(bucket,sol,[...votes(sol,"fail"),...votes(sol,"pass",1)]),false);
  assert.equal(preferenceAllowed(bucket,sol,votes(sol,"pass")),true);
  now.mock.mockImplementation(()=>1700000000000+31*86400000);
  assert.equal(history.preferred(email,luna),undefined);
  pick(sol);
  assert.equal(history.preferred(email,luna),undefined);
  history.reset();
  assert.deepEqual(history.preferences(),[]);
});
