import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:https";
import { executeManaged } from "@rajveerx11/smart-model-router/execution";
import { fixture } from "../benchmark/managed-fixture.mjs";
import gpt from "../examples/gpt.json" with { type: "json" };
import claude from "../examples/claude.json" with { type: "json" };

const [luna, sol, astra] = gpt.models.map((m) => m.key);
const preview = { action: "preview", text: "Draft a supplier email to PrivateRecipient." };
const confirm = (offer, model = luna) => ({ action: "confirm", ticket: offer.ticket, model });

async function setup(t) {
  const jobs = [];
  const source = {
    catalog: gpt,
    session: "private-session",
    async inspect() {
      const { models, harness, allowedProviders } = source.catalog;
      return { models, harness, allowedProviders, session: source.session };
    },
    async execute({ model }) {
      return { model, output: "PrivateReply" };
    },
  };
  const f = await fixture({
    inspect: (...args) => source.inspect(...args),
    execute: (job) => {
      jobs.push(job);
      return source.execute(job);
    },
  });
  t.after(f.close);
  const commit = () => f.save("members.json", f.roster);
  for (const person of f.roster.members) person.executionProjects = [...person.projects];
  commit();
  const send = (input, name = "marketing", project = "launch") =>
    executeManaged(f.client(name, { project }), input);
  return { ...f, jobs, source, commit, send };
}

test("explicit confirmation binds the text and scoped host session and allows an eligible override", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  assert.equal(offer.status, "preview");
  assert.equal(offer.result.model, luna);
  assert.deepEqual(offer.result.alternatives, [sol]);
  assert.equal(f.jobs.length, 0);
  const result = await f.send(confirm(offer, sol));
  assert.deepEqual(result, { status: "completed", model: sol, output: "PrivateReply" });
  const [job] = f.jobs;
  assert.equal(job.text, preview.text);
  assert.equal(job.session, f.source.session);
  assert.equal(job.principal.team, "marketing");
  assert.equal(job.principal.fingerprint256, f.roster.members[0].fingerprint256);
  assert.equal(job.model, sol);
  assert.equal((await f.send(confirm(offer))).status, "denied");
  assert.equal(f.jobs.length, 1);
  const audit = f.audit();
  assert.deepEqual(
    audit.map((e) => e.status),
    ["offered", "submitted", "completed"],
  );
  assert.equal(new Set(audit.map((e) => e.id)).size, 1);
  const publicData = JSON.stringify([offer, audit]);
  for (const secret of [job.session, job.principal.fingerprint256, "PrivateRecipient", "PrivateReply"])
    assert.ok(!publicData.includes(secret));
  assert.ok(!JSON.stringify(audit).includes(offer.ticket));
  audit.pop();
  assert.equal(f.audit().length, 3);
});

test("execution requires a separate rollout grant and a permitted project and certificate", async (t) => {
  const f = await setup(t);
  let inspections = 0;
  f.source.inspect = async () => {
    inspections++;
    throw new Error();
  };
  const member = f.roster.members[0];
  delete member.executionProjects;
  f.commit();
  assert.equal((await f.send(preview)).status, "denied");
  member.executionProjects = ["launch", "internal"];
  f.commit();
  assert.equal((await f.send(preview, "marketing", "internal")).status, "denied");
  assert.equal((await f.send(preview, "outsider")).status, "denied");
  assert.equal(
    (await executeManaged(f.client("marketing", { organization: "another" }), preview)).status,
    "denied",
  );
  member.sensitive = true;
  f.commit();
  assert.equal((await f.send(preview)).status, "denied");
  assert.equal(inspections, 0);
});

test("another identity or project cannot redeem or consume a ticket", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  assert.equal((await f.send(confirm(offer), "engineering")).status, "denied");
  assert.equal((await f.send(confirm(offer), "marketing", "press")).status, "denied");
  assert.equal((await f.send(confirm(offer))).status, "completed");
  assert.equal(f.jobs.length, 1);
});

test("access revocation, catalog drift and new policies consume the old ticket", async (t) => {
  const f = await setup(t);
  for (const mutate of [
    () => {
      f.roster.members[0].executionProjects = [];
      f.commit();
    },
    () => {
      f.source.session = "new-session";
    },
    () => {
      f.source.catalog = structuredClone(gpt);
      f.source.catalog.models[0].billing = "credits";
    },
    () => {
      f.save("policy.json", { ...f.sample, revision: 2 });
    },
    () => {
      f.save("policy.json", { ...f.sample, defaults: { ...f.sample.defaults, requireReview: true } });
    },
    () => {
      f.roster.members[0].team = "engineering";
      f.commit();
    },
  ]) {
    const choice = await f.send(preview);
    mutate();
    assert.equal((await f.send(confirm(choice))).status, "denied");
    f.roster.members[0].executionProjects = ["launch", "press"];
    f.roster.members[0].team = "marketing";
    f.commit();
    f.source.session = "private-session";
    f.source.catalog = gpt;
    f.save("policy.json", f.sample);
    assert.equal((await f.send(confirm(choice))).status, "denied");
  }
  assert.equal(f.jobs.length, 0);
});

test("a grant removed during async catalog discovery prevents dispatch", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  const original = f.source.inspect;
  f.source.inspect = async () => {
    f.roster.members = [];
    f.commit();
    return original();
  };
  assert.equal((await f.send(confirm(offer))).status, "denied");
  assert.equal(f.jobs.length, 0);
  assert.equal(f.audit().at(-1).status, "denied");
});

test("parallel confirmations cannot run a job twice, even during host discovery", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  const original = f.source.inspect;
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  f.source.inspect = async () => {
    entered.resolve();
    await resume.promise;
    return original();
  };
  const first = f.send(confirm(offer));
  await entered.promise;
  try {
    assert.equal((await f.send(confirm(offer, sol))).status, "denied");
  } finally {
    resume.resolve();
  }
  assert.equal((await first).status, "completed");
  assert.equal(f.jobs.length, 1);
});

test("review, missing capabilities, clarification and model exclusions never issue tickets", async (t) => {
  const f = await setup(t);
  for (const [text, project] of [
    ["Send an email to our supplier."],
    ["Delete production data."],
    ["Draft a launch announcement.", "press"],
    ["Do it."],
    ["Create an HTML file."],
    ["Describe the attached image."],
    ["Use web search to research competing brands."],
    ["Diagnose a deadlock under load."],
  ]) {
    const result = await f.send({ action: "preview", text }, "marketing", project);
    assert.equal(result.ticket, null, text);
  }
  const offer = await f.send(preview);
  assert.equal((await f.send(confirm(offer, astra))).status, "denied");
  assert.equal((await f.send(confirm(offer))).status, "denied");
  assert.equal(f.jobs.length, 0);
  f.source.catalog = claude;
  const approved = await f.send(
    { action: "preview", text: "Diagnose a deadlock under load." },
    "engineering",
  );
  assert.equal(approved.result.model, "anthropic/opus");
  assert.equal((await f.send(confirm(approved, approved.result.model), "engineering")).status, "completed");
});

test("host failures and model substitutions suppress output and never replay", async (t) => {
  const f = await setup(t);
  for (const execute of [
    async () => {
      throw new Error("PrivateFailure");
    },
    async () => ({ model: sol, output: "PrivateReply" }),
    async () => ({ model: luna, output: "" }),
    async () => ({ model: luna, output: "x".repeat(1_048_576) }),
  ]) {
    f.source.execute = execute;
    const choice = await f.send(preview);
    assert.deepEqual(await f.send(confirm(choice)), { status: "unconfirmed" });
    assert.equal((await f.send(confirm(choice))).status, "denied");
  }
  assert.equal(f.jobs.length, 4);
  assert.doesNotMatch(JSON.stringify(f.audit()), /Private/);
});

test("per-owner limits, cancellation, expiry and audit retention use separate lifetimes", async (t) => {
  const f = await setup(t);
  const time = Date.now();
  const clock = t.mock.method(Date, "now", () => time);
  const offers = [];
  for (let i = 0; i < 8; i++) offers.push(await f.send(preview));
  assert.equal((await f.send(preview)).status, "busy");
  assert.ok((await f.send(preview, "engineering")).ticket);
  assert.equal((await f.send({ action: "cancel", ticket: offers[0].ticket })).status, "cancelled");
  assert.equal((await f.send(confirm(offers[0]))).status, "denied");
  assert.ok((await f.send(preview)).ticket);
  clock.mock.mockImplementation(() => time + 120_001);
  assert.equal((await f.send(confirm(offers[1]))).status, "denied");
  assert.ok((await f.send(preview)).ticket);
  assert.equal(f.jobs.length, 0);
  assert.ok(f.audit().some((e) => e.status === "expired"));
  assert.ok(f.audit().some((e) => e.status === "cancelled"));
  clock.mock.mockImplementation(() => time + 86_400_000 + 240_001);
  assert.deepEqual(f.audit(), []);
});

test("the server rejects caller-supplied authority, task substitution and invalid input on the wire", async (t) => {
  const f = await setup(t);
  const { endpoint } = JSON.parse(readFileSync(f.client("marketing")));
  const send = (input, type = "application/json") =>
    new Promise((resolve, reject) => {
      const req = request(
        endpoint + "/v1/execution/northwind/launch",
        {
          method: "POST",
          agent: false,
          ca: readFileSync(f.path("ca.pem")),
          cert: readFileSync(f.path("marketing.pem")),
          key: readFileSync(f.path("marketing.key")),
          headers: { "Content-Type": type },
        },
        (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => resolve(data));
        },
      );
      req.on("error", reject);
      req.end(input);
    });
  const choice = await f.send(preview);
  for (const input of [
    { ...preview, team: "engineering" },
    { ...preview, models: gpt.models },
    { ...preview, session: "fake" },
    { ...confirm(choice), text: "Replace the task." },
    { ...preview, action: "execute" },
  ])
    assert.equal(await send(JSON.stringify(input)), '{"status":"denied"}');
  assert.equal(await send("not json"), '{"status":"denied"}');
  assert.equal(await send(JSON.stringify(preview), "text/plain"), '{"status":"denied"}');
  assert.equal(f.jobs.length, 0);
});

test("a CLI consumer can preview and confirm in different processes", async (t) => {
  const f = await setup(t);
  const cli = async (input) => {
    const proc = spawn(process.execPath, ["dist/cli.js", "execution", f.client("marketing")]);
    let stdout = "";
    proc.stdout.on("data", (data) => (stdout += data));
    proc.stdin.end(JSON.stringify(input));
    const [status] = await once(proc, "close");
    assert.equal(status, 0);
    return JSON.parse(stdout);
  };
  const offer = await cli(preview);
  assert.equal((await cli(confirm(offer))).output, "PrivateReply");
  assert.equal(f.jobs.length, 1);
});

test("the client rejects invalid server replies and mismatched completion models", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  f.server.removeAllListeners("request");
  let response;
  f.server.on("request", (req, res) => {
    req.resume();
    res.end(JSON.stringify(response));
  });
  for (const bad of [
    { ...offer, result: { ...offer.result, reviewRequired: true } },
    { ...offer, result: { ...offer.result, state: { ...offer.result.state, tools: true } } },
    { ...offer, ticket: "bad" },
    { status: "completed", model: luna, output: "unexpected" },
  ]) {
    response = bad;
    await assert.rejects(f.send(preview));
  }
  response = { status: "completed", model: sol, output: "wrong" };
  await assert.rejects(f.send(confirm(offer)), /Unconfirmed/);
});
