import assert from "node:assert/strict";
import { fixture } from "./managed-fixture.mjs";
import { openPickerTeam } from "../dist/live-team.js";
import { initRollout, rollbackPolicy, stagePolicy } from "../dist/rollout.js";
import gpt from "../examples/gpt.json" with {type:"json"};
import claude from "../examples/claude.json" with {type:"json"};

const env = await fixture(undefined,{policyFile:undefined,policyStore:"policy.sqlite"});
try {
  const store = env.path("policy.sqlite");
  initRollout(store,env.sample);
  console.log("Managed policy demo · local HTTPS · simulated catalogs · no model calls");
  for (const [employee,project,text] of [
    ["marketing","launch","Draft a thank you email to our supplier."],
    ["marketing","press","Draft a launch announcement."],
    ["marketing","launch","Diagnose why a queue deadlocks under load."],
    ["engineering","launch","Diagnose why a queue deadlocks under load."],
  ]) {
    const team = await openPickerTeam(undefined,env.client(employee,{project}));
    console.log("\n"+employee+" / "+project+" · "+text);
    for (const req of [gpt,claude]) {
      const {result} = await team.prepare({...req,task:{...req.task,text}},"demo");
      console.log(" ",req.harness,result.reviewRequired?"review required":result.model ?? result.code);
    }
  }
  const compare = async heading => {
    console.log("\n"+heading);
    for (const employee of ["marketing","engineering"]) {
      const team = await openPickerTeam(undefined,env.client(employee));
      const {result} = await team.prepare({...gpt,task:{...gpt.task,text:"Draft a thank you email to our supplier."}},"demo");
      console.log(" ",employee.padEnd(12),team.label.split(" · ")[2].padEnd(11),result.reviewRequired?"review required":result.model ?? result.code);
      assert.equal(result.reviewRequired,heading.startsWith("Stage") && employee==="marketing");
    }
  };
  stagePolicy(store,{...env.sample,revision:2,defaults:{...env.sample.defaults,requireReview:true}},["marketing"]);
  await compare("Stage revision 2 for marketing · every task needs review");
  rollbackPolicy(store,2);
  await compare("Roll back revision 2");
  const team = await openPickerTeam(undefined,env.client("marketing"));
  const pending = await team.prepare(gpt,"demo");
  assert.equal(pending.result.decision,"recommend");
  env.save("members.json",{...env.roster,members:[]});
  await assert.rejects(pending.confirm(pending.result.model),/Managed access unavailable/);
  console.log("\nPASS · Revoked certificate grant stopped a pending selection.");
} finally {
  await env.close();
}
