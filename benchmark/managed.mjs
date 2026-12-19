import assert from "node:assert/strict";
import { fixture } from "./managed-fixture.mjs";
import { openPickerTeam } from "../dist/live-team.js";
import gpt from "../examples/gpt.json" with {type:"json"};
import claude from "../examples/claude.json" with {type:"json"};

const env = await fixture();
try {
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
  const team = await openPickerTeam(undefined,env.client("marketing"));
  const pending = await team.prepare(gpt,"demo");
  assert.equal(pending.result.decision,"recommend");
  env.save("members.json",{...env.roster,members:[]});
  await assert.rejects(pending.confirm(pending.result.model),/Managed access unavailable/);
  console.log("\nPASS · Revoked certificate grant stopped a pending selection.");
} finally {
  await env.close();
}
