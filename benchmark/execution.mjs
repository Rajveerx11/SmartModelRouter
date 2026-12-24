import assert from "node:assert/strict";
import { executeManaged } from "@rajveerx11/smart-model-router/execution";
import { fixture } from "./managed-fixture.mjs";
import gpt from "../examples/gpt.json" with { type: "json" };

const calls = [];
const env = await fixture({
  async inspect(employee) {
    return {
      harness: gpt.harness,
      allowedProviders: gpt.allowedProviders,
      models: gpt.models,
      session: "demo-" + employee.team,
    };
  },
  async execute({ model, text }) {
    // Deterministic warehouse worker. No model, shell or external tools.
    calls.push(model);
    const ids = JSON.parse(text.slice(text.indexOf("[")));
    return { model, output: JSON.stringify(ids.sort((a, b) => a - b)) };
  },
});
try {
  console.log("Managed execution · local HTTPS · simulated models · no quota");
  for (const member of env.roster.members) member.executionProjects = member.projects;
  env.save("members.json", env.roster);
  const run = (action, project = "launch") => executeManaged(env.client("marketing", { project }), action);
  const preview = { action: "preview", text: "Sort shipment IDs in ascending order [42,7,16,9]" };
  const offer = await run(preview);
  assert.ok(offer.ticket);
  console.log("Warehouse task · offered", offer.result.model);
  const confirm = { action: "confirm", ticket: offer.ticket, model: offer.result.model };
  const completed = await run(confirm);
  assert.equal(completed.output, "[7,9,16,42]");
  console.log("Scripted confirmation · sorted IDs", completed.output);
  assert.equal((await run(confirm)).status, "denied");
  console.log("Duplicate confirmation · denied");
  const press = await run({ action: "preview", text: "Draft a product announcement." }, "press");
  assert.ok(press.result.reviewRequired && !press.ticket);
  console.log("Press announcement · review required");
  const pending = await run(preview);
  assert.ok(pending.ticket);
  env.roster.members[0].executionProjects = [];
  env.save("members.json", env.roster);
  assert.equal((await run({ ...confirm, ticket: pending.ticket })).status, "denied");
  console.log("Access revoked after preview · denied");
  assert.equal(calls.length, 1);
  console.log("PASS · one execution · no automatic retry");
} finally {
  await env.close();
}
