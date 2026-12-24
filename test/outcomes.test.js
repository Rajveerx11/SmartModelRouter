import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openLearner } from "@rajveerx11/smart-model-router/learning";
import { openHistory } from "../dist/history.js";
import gpt from "../examples/gpt.json" with { type: "json" };

delete process.env.SMR_MANAGED_CONFIG;
delete process.env.SMR_TEAM_CONFIG;
const [luna, sol, astra] = gpt.models.map((m) => m.key);
const req = {
  ...gpt,
  harness: "custom-agent",
  task: { ...gpt.task, text: "Draft an email for PrivateRecipient." },
};
const pass = { status: "completed", checks: { passed: 4, failed: 0 } };
const fail = { status: "completed", checks: { passed: 4, failed: 1 } };
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "smr-outcomes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const learner = openLearner(dir);
  t.after(learner.close);
  const report = (model = luna, details = pass) => ({
    ticket: learner.route(req).ticket,
    harness: req.harness,
    model,
    ...details,
  });
  function teach(model, details, n = 3) {
    for (let i = 0; i < n; i++) learner.record(report(model, details));
  }
  return { learner, dir, report, teach };
}

test("learning crosses CLI processes, ignores prompt instructions and isolates hosts and tasks", (t) => {
  const { dir, learner } = setup(t);
  function cli(cmd, data) {
    const p = spawnSync(process.execPath, ["dist/cli.js", cmd], {
      input: JSON.stringify(data),
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: dir },
    });
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
  }
  for (let i = 0; i < 3; i++) {
    const { result, ticket } = cli("route", req);
    assert.equal(result.model, luna);
    assert.equal(cli("outcome", { ticket, harness: req.harness, model: luna, ...fail }).outcome, "fail");
  }
  assert.equal(cli("route", req).result.model, sol);
  assert.equal(cli("outcomes")[0].runs, 3);
  assert.equal(learner.route({ ...req, harness: "another" }).result.model, luna);
  assert.equal(
    learner.route({ ...req, task: { ...req.task, text: "Summarize the project update." } }).result.model,
    luna,
  );
  assert.equal(cli("recommend", req).model, luna);
  assert.equal(
    readFileSync(join(dir, "smart-model-router", "feedback.sqlite")).includes("PrivateRecipient"),
    false,
  );
});

test("ticket binds harness and offered models, accepts overrides once and rejects malformed metrics", (t) => {
  const { learner, report } = setup(t);
  const r = report(sol);
  for (const patch of [
    { model: "fake/other" },
    { harness: "another" },
    { checks: { passed: -1, failed: 0 } },
    { retries: 1.1 },
    { toolCalls: -1 },
    { totalTokens: "100" },
    { prompt: "private" },
    { status: "timeout" },
  ]) {
    assert.throws(() => learner.record({ ...r, ...patch }));
  }
  assert.equal(learner.record(r).outcome, "pass");
  assert.throws(() => learner.record(r));
  assert.equal(learner.stats()[0].model, sol);
});

test("empty checks, timeouts, cancellations and errors consume tickets without recording failures", (t) => {
  const { learner, report } = setup(t);
  for (const data of [
    { ...pass, checks: { passed: 0, failed: 0 } },
    ...["unverified", "cancelled", "error", "timeout"].map((status) => ({ status })),
  ]) {
    const r = report(luna, data);
    assert.equal(learner.record(r).outcome, "ignored");
    assert.throws(() => learner.record({ ...r, ...pass }));
  }
  assert.deepEqual(learner.stats(), []);
});

test("learner never promotes excluded models or issues tickets for protected or unclear work", (t) => {
  const { learner, teach } = setup(t);
  teach(luna, fail);
  teach(sol, pass);
  for (const props of [
    { access: "denied" },
    { billing: "credits" },
    { allowed: false },
    { contextTokens: 1 },
  ]) {
    const altered = { ...req, models: req.models.map((m) => (m.key === sol ? { ...m, ...props } : m)) };
    assert.equal(learner.route(altered).result.model, astra);
  }
  for (const patch of [
    { text: "Do it." },
    { image: true },
    { sensitive: true },
    { minRisk: "review" },
    { minRisk: "critical" },
  ])
    assert.equal(learner.route({ ...req, task: { ...req.task, ...patch } }).ticket, null);
  assert.equal(learner.route({ ...req, models: [] }).ticket, null);
  assert.equal(learner.route({ ...req, task: { ...req.task, minLevel: "complex" } }).result.model, astra);
});

test("verified success takes priority over efficiency and lighter choices recover", (t) => {
  const { learner, teach } = setup(t);
  teach(luna, { ...pass, totalTokens: 2000 }, 2);
  teach(luna, fail, 1);
  teach(sol, { ...pass, totalTokens: 5000 });
  assert.equal(learner.route(req).result.model, sol);
  teach(luna, { ...pass, totalTokens: 2000 }, 10);
  assert.equal(learner.route(req).result.model, luna);
  assert.equal(learner.stats().find((s) => s.model === luna).runs, 10);
});

test("retries, tokens and tool calls break ties only with enough successful observations", (t) => {
  for (const metric of ["retries", "totalTokens", "toolCalls"]) {
    const { learner, teach } = setup(t);
    teach(luna, { ...pass, [metric]: 10 });
    teach(sol, { ...pass, [metric]: 5 }, 2);
    assert.equal(learner.route(req).result.model, luna);
    teach(sol, { ...pass, [metric]: 5 }, 1);
    assert.equal(learner.route(req).result.model, sol);
    teach(sol, pass, 1);
    assert.equal(learner.route(req).result.model, luna);
  }
});

test("ratings take priority and old outcomes, expired tickets and reset are respected", (t) => {
  const clock = t.mock.method(Date, "now", () => 1700000000000);
  const { learner, dir, teach, report } = setup(t);
  teach(luna, fail);
  teach(astra, pass);
  const ticket = report();
  assert.equal(learner.route(req).result.model, astra);
  const history = openHistory(dir);
  t.after(history.close);
  for (let i = 0; i < 3; i++) history.save(learner.route(req).result.feedbackBucket, luna, "fail");
  assert.equal(learner.route(req).result.code, "FEEDBACK");
  clock.mock.mockImplementation(() => 1700000000000 + 8 * 86400000);
  assert.throws(() => learner.record(ticket));
  clock.mock.mockImplementation(() => 1700000000000 + 91 * 86400000);
  assert.deepEqual(learner.stats(), []);
  teach(luna, pass);
  const pending = report();
  history.reset();
  assert.throws(() => learner.record(pending));
  assert.deepEqual(learner.stats(), []);
});

test("automatic callbacks verify the actual result once and skip reroutes and cancellations", async (t) => {
  const { learner } = setup(t);
  let calls = 0;
  const hooks = {
    choose: async (models) => models[1],
    execute: async (model) => {
      calls++;
      return { model, output: 42 };
    },
    verify: async (value) => (value === 42 ? pass : fail),
  };
  assert.equal((await learner.run(req, hooks)).outcome, "pass");
  assert.equal(learner.stats()[0].model, sol);
  await learner.run(req, { ...hooks, choose: async () => undefined });
  await learner.run(req, { ...hooks, execute: async () => ({ model: astra, output: 42 }) });
  await learner.run({ ...req, task: { ...req.task, minRisk: "critical" } }, hooks);
  await assert.rejects(learner.run(req, { ...hooks, choose: async () => "fake/no" }));
  assert.equal(calls, 1);
  assert.equal(learner.stats()[0].runs, 1);
});

test("managed and local team sessions cannot open the personal learning API", (t) => {
  const { dir, learner } = setup(t);
  for (const key of ["SMR_MANAGED_CONFIG", "SMR_TEAM_CONFIG"]) {
    process.env[key] = "";
    try {
      assert.throws(() => openLearner(dir), /team mode/);
      assert.throws(() => learner.route(req), /team mode/);
    } finally {
      delete process.env[key];
    }
  }
});

test("stale access stops execution and verifier failures preserve the completed output", async (t) => {
  const { learner } = setup(t);
  let calls = 0;
  const hooks = {
    choose: async (models) => models[0],
    execute: async (model) => {
      calls++;
      return { model, output: "already completed" };
    },
    verify: async () => {
      throw new Error("test runner offline");
    },
  };
  await assert.rejects(
    learner.run(req, { ...hooks, refresh: async () => ({ ...req, models: [] }) }),
    /Stale/,
  );
  const result = await learner.run(req, hooks);
  assert.equal(result.output, "already completed");
  assert.equal(result.outcome, "ignored");
  assert.equal(calls, 1);
  assert.deepEqual(learner.stats(), []);
});

test("a model the user rated poorly cannot move up through automatic checks", (t) => {
  const { learner, dir, teach } = setup(t);
  teach(luna, fail);
  teach(sol, pass);
  const history = openHistory(dir);
  t.after(history.close);
  const { result } = learner.route(req);
  assert.equal(result.model, sol);
  history.save(result.feedbackBucket, sol, "fail");
  const next = learner.route(req).result;
  assert.equal(next.model, astra);
  assert.ok(next.alternatives.includes(sol));
});
