import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { get } from "node:https";
import { fixture } from "../benchmark/managed-fixture.mjs";
import { openPickerTeam } from "../dist/live-team.js";
import { readManaged } from "../dist/managed.js";
import gpt from "../examples/gpt.json" with {type:"json"};

async function setup(t) {
  const f = await fixture();
  t.after(f.close);
  const open = (name="marketing",data) => openPickerTeam(undefined,f.client(name,data));
  return {...f,open};
}

test("the service authenticates both ends and returns only the granted project and team",async t=>{
  const f = await setup(t);
  const path = f.client("marketing");
  const {document,context} = await readManaged(path);
  assert.deepEqual(context,{organization:"northwind",team:"marketing",project:"launch"});
  assert.deepEqual(document.teams.map(row=>row.id),["marketing"]);
  assert.deepEqual(document.projects.map(row=>row.teams),[["marketing"]]);
  assert.doesNotMatch(JSON.stringify(document),/engineering|fingerprint|internal/);
  const {endpoint} = JSON.parse(readFileSync(path));
  const withoutCert = new Promise((resolve,reject)=>{
    get(endpoint+"/v1/policy/northwind/launch",{ca:readFileSync(f.path("ca.pem")),agent:false},
      res=>{res.resume();resolve(res.statusCode);}).on("error",reject);
  });
  await assert.rejects(withoutCert);
  await assert.rejects(f.open("marketing",{caFile:"engineering.pem"}),/unavailable/);
  await assert.rejects(f.open("outsider"),/unavailable/);
  await assert.rejects(f.open("marketing",{endpoint:"http://127.0.0.1"}),/unavailable/);
  await assert.rejects(f.open("marketing",{keyFile:"engineering.key"}),/unavailable/);
});

test("employees cannot supply a team, cross organizations or use an unassigned project",async t=>{
  const f = await setup(t);
  for (const fields of [{team:"engineering"},{organization:"other"},{project:"internal"},{project:"unknown"}])
    await assert.rejects(f.open("marketing",fields),/unavailable/);
  await assert.rejects(f.open("engineering",{project:"internal"}),/unavailable/);
  await assert.rejects(openPickerTeam("examples/team-marketing.json",f.client("marketing")),/never both/);
  f.save("members.json",{...f.roster,members:[...f.roster.members,f.roster.members[0]]});
  await assert.rejects(f.open(),/unavailable/);
  f.save("members.json",{...f.roster,organization:"other"});
  await assert.rejects(f.open(),/unavailable/);
});

test("managed routing keeps task contents local and respects project review and model limits",async t=>{
  const f = await setup(t);
  const wire = [];
  f.server.on("request",req=>{
    wire.push([req.method,req.url,req.headers]);
    req.on("data",data=>wire.push(data.toString()));
  });
  const request = {...gpt,task:{...gpt.task,text:"Draft a supplier email to PrivateRecipient"}};
  const team = await f.open();
  const choice = await team.prepare(request,"private-session");
  assert.deepEqual([choice.result.model,...choice.result.alternatives],gpt.models.slice(0,2).map(m=>m.key));
  assert.equal((await choice.confirm(choice.result.model)).model,gpt.models[0].key);
  await assert.rejects(choice.confirm(choice.result.model),/already used/);
  assert.equal(wire.length,3);
  assert.ok(wire.every(([method,url])=>method==="GET" && url==="/v1/policy/northwind/launch"));
  assert.doesNotMatch(JSON.stringify(wire),/PrivateRecipient|private-session|gpt-|authorization|cookie/);
  const press = await f.open("marketing",{project:"press"});
  const review = await press.prepare(request,"session");
  assert.equal(review.result.reviewRequired,true);
  await assert.rejects(review.confirm(review.result.model),/CHOICE_DENIED/);
  f.save("members.json",{...f.roster,members:[{...f.roster.members[0],sensitive:true}]});
  const blocked = await (await f.open()).prepare(request,"session");
  assert.equal(blocked.result.code,"POLICY_BLOCKED");
});

test("revoked membership cannot be replayed after access returns",async t=>{
  const f = await setup(t);
  const choice = await (await f.open()).prepare(gpt,"session");
  f.save("members.json",{...f.roster,members:[]});
  await assert.rejects(choice.confirm(choice.result.model),/unavailable/);
  f.save("members.json",f.roster);
  await assert.rejects(choice.confirm(choice.result.model),/already used/);
});

test("certificate rotation, policy edits, missing files and service outages invalidate choices",async t=>{
  const f = await setup(t);
  const pending = async()=> (await f.open()).prepare(gpt,"session");
  const identity = await pending();
  f.save("members.json",{...f.roster,members:f.roster.members.map(m=>({...m,team:"marketing"}))});
  f.client("engineering");
  await assert.rejects(identity.confirm(identity.result.model),/changed/);
  const restriction = await pending();
  f.sample.defaults.requireReview=true;
  f.save("policy.json",f.sample);
  await assert.rejects(restriction.confirm(restriction.result.model),/changed/);
  delete f.sample.defaults.requireReview;
  f.save("policy.json",f.sample);
  const missing = await pending();
  rmSync(f.path("members.json"));
  await assert.rejects(missing.confirm(missing.result.model),/unavailable/);
  f.save("members.json",f.roster);
  const outage = await pending();
  await new Promise(resolve=>f.server.close(resolve));
  await assert.rejects(outage.confirm(outage.result.model),/unavailable/);
});
