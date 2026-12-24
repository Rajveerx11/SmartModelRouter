import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync, copyFileSync, existsSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "../benchmark/managed-fixture.mjs";
import { executeManaged } from "../dist/execution.js";
import { openPickerTeam } from "../dist/live-team.js";
import { createPolicyService, readManaged } from "../dist/managed.js";
import {
  expandRollout, initRollout, promoteRollout, releasedPolicy, rollbackPolicy, rolloutStatus, stagePolicy,
} from "../dist/rollout.js";
import gpt from "../examples/gpt.json" with { type: "json" };
import sample from "../examples/team-policy.json" with { type: "json" };

const stored = { policyFile: undefined, policyStore: "policy.sqlite" };
const release = (revision, defaults = { requireReview: true }) => ({
  ...structuredClone(sample), revision, defaults: { ...sample.defaults, ...defaults },
});
const code = (expected) => (error) => error.code === expected;
const seen = (store) => ["marketing", "engineering"].map((team) => releasedPolicy(store, team).revision);

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), "smr-rollout-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return (name) => join(root, name);
}

function store(t) {
  const path = temporary(t)("policy.sqlite");
  initRollout(path, sample);
  return path;
}

test("a staged policy reaches only its teams until it is expanded and promoted", (t) => {
  const path = store(t);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(seen(path), [1, 1]);
  stagePolicy(path, release(2), ["marketing", "marketing"]);
  assert.deepEqual(seen(path), [2, 1]);
  assert.equal(releasedPolicy(path, "unlisted").revision, 1);
  expandRollout(path, 2, ["engineering"]);
  assert.deepEqual(seen(path), [2, 2]);
  assert.equal(rolloutStatus(path).stable, 1);
  const { stable, candidate, teams, changes } = promoteRollout(path, 2);
  assert.deepEqual([stable, candidate, teams], [2, null, []]);
  assert.deepEqual(
    changes.map(({ action, revision, teams }) => [action, revision, teams]),
    [["init", 1, []], ["stage", 2, ["marketing"]], ["expand", 2, ["engineering", "marketing"]], ["promote", 2, []]],
  );
  assert.equal(releasedPolicy(path, "unlisted").revision, 2);
});

test("rollback withdraws a candidate or restores each replaced policy exactly", (t) => {
  const path = store(t);
  const original = releasedPolicy(path, "marketing");
  stagePolicy(path, release(2), ["marketing"]);
  rollbackPolicy(path, 2);
  assert.deepEqual(seen(path), [1, 1]);
  for (const revision of [3, 4]) {
    stagePolicy(path, release(revision), ["marketing"]);
    promoteRollout(path, revision);
  }
  rollbackPolicy(path, 4);
  assert.deepEqual(seen(path), [3, 3]);
  stagePolicy(path, release(5), ["marketing"]);
  promoteRollout(path, 5);
  rollbackPolicy(path, 5);
  rollbackPolicy(path, 3);
  assert.deepEqual(releasedPolicy(path, "marketing"), original);
  assert.throws(() => rollbackPolicy(path, 1), code("NO_PREVIOUS_POLICY"));
});

test("stale, reused, foreign and invalid releases leave the rollout unchanged", (t) => {
  const path = store(t);
  stagePolicy(path, release(3), ["marketing"]);
  const before = rolloutStatus(path);
  for (const [run, expected] of [
    [() => stagePolicy(path, release(4), ["marketing"]), "ROLLOUT_ACTIVE"],
    [() => expandRollout(path, 2, ["engineering"]), "STALE_REVISION"],
    [() => expandRollout(path, 3, ["unknown"]), "UNKNOWN_TEAM"],
    [() => expandRollout(path, 3, []), "UNKNOWN_TEAM"],
    [() => promoteRollout(path, 1), "STALE_REVISION"],
    [() => rollbackPolicy(path, 1), "STALE_REVISION"],
    [() => initRollout(path, sample), "STORE_EXISTS"],
  ]) {
    assert.throws(run, code(expected));
    assert.deepEqual(rolloutStatus(path), before);
  }
  rollbackPolicy(path, 3);
  for (const [document, teams, expected] of [
    [release(3), ["marketing"], "REVISION_NOT_NEWER"],
    [release(2), ["marketing"], "REVISION_NOT_NEWER"],
    [{ ...release(4), organization: "other" }, ["marketing"], "ORGANIZATION_MISMATCH"],
    [{ ...release(4), extra: true }, ["marketing"], "INVALID_POLICY"],
    [release(4), ["unknown"], "UNKNOWN_TEAM"],
    [release(4), [], "UNKNOWN_TEAM"],
  ]) assert.throws(() => stagePolicy(path, document, teams), code(expected));
  assert.equal(stagePolicy(path, release(4), ["marketing"]).candidate, 4);
});

test("missing, shared, linked and altered stores fail closed without creating files", (t) => {
  const path = temporary(t);
  const file = path("policy.sqlite");
  assert.throws(() => rolloutStatus(file), code("STORE_UNAVAILABLE"));
  assert.throws(() => releasedPolicy(file, "marketing"));
  assert.throws(() => initRollout(file, {}), code("INVALID_POLICY"));
  assert.equal(existsSync(file), false);
  initRollout(file, sample);
  chmodSync(file, 0o640);
  assert.throws(() => releasedPolicy(file, "marketing"));
  chmodSync(file, 0o600);
  symlinkSync(file, path("symbolic"));
  assert.throws(() => releasedPolicy(path("symbolic"), "marketing"));
  linkSync(file, path("hard"));
  assert.throws(() => releasedPolicy(file, "marketing"));
  rmSync(path("hard"));
  const db = new DatabaseSync(file);
  db.prepare("UPDATE releases SET document = ?").run(JSON.stringify(release(9)));
  db.close();
  assert.throws(() => releasedPolicy(file, "marketing"));
  writeFileSync(file, "not a database");
  assert.throws(() => releasedPolicy(file, "marketing"));
  assert.throws(() => rolloutStatus(file), code("STORE_UNAVAILABLE"));
});

test("the policy service applies a rollout per team and stops only affected selections", async (t) => {
  const f = await fixture(undefined, stored);
  t.after(f.close);
  const path = f.path("policy.sqlite");
  await assert.rejects(readManaged(f.client("marketing")), /unavailable/);
  initRollout(path, sample);
  const pending = async (name) => {
    // Each selection keeps rereading its own client file.
    const own = f.path(name + "-client.json");
    copyFileSync(f.client(name), own);
    return (await openPickerTeam(undefined, own)).prepare(gpt, "session");
  };
  const marketing = await pending("marketing");
  const engineering = await pending("engineering");
  stagePolicy(path, release(2), ["marketing"]);
  await assert.rejects(marketing.confirm(marketing.result.model), /changed/);
  assert.equal((await engineering.confirm(engineering.result.model)).audit.revision, 1);
  const staged = await pending("marketing");
  assert.equal(staged.result.reviewRequired, true);
  const { document } = await readManaged(f.client("marketing"));
  assert.equal(document.revision, 2);
  assert.doesNotMatch(JSON.stringify(document), /engineering|candidate|stable/);
  rollbackPolicy(path, 2);
  assert.equal((await pending("marketing")).result.reviewRequired, false);
});

test("a stage or rollback consumes affected execution tickets and the audit names the policy used", async (t) => {
  const jobs = [];
  const { harness, models, allowedProviders } = gpt;
  const f = await fixture({
    inspect: async () => ({ harness, models, allowedProviders, session: "session" }),
    execute: async ({ model, principal }) => {
      jobs.push(principal.team);
      return { model, output: "Done" };
    },
  }, stored);
  t.after(f.close);
  const path = f.path("policy.sqlite");
  initRollout(path, sample);
  f.save("members.json", {
    ...f.roster, members: f.roster.members.map((m) => ({ ...m, executionProjects: ["launch"] })),
  });
  const send = (name, input) => executeManaged(f.client(name), input);
  const preview = (name) => send(name, { action: "preview", text: "Draft a supplier email." });
  const confirm = (name, offer) =>
    send(name, { action: "confirm", ticket: offer.ticket, model: offer.result.model });
  const [marketing, engineering] = [await preview("marketing"), await preview("engineering")];
  stagePolicy(path, release(2, {}), ["marketing"]);
  assert.equal((await confirm("marketing", marketing)).status, "denied");
  assert.equal((await confirm("engineering", engineering)).status, "completed");
  const candidate = await preview("marketing");
  rollbackPolicy(path, 2);
  assert.equal((await confirm("marketing", candidate)).status, "denied");
  assert.equal((await confirm("marketing", marketing)).status, "denied");
  assert.deepEqual(jobs, ["engineering"]);
  const promoted = (stagePolicy(path, release(3, {}), ["marketing"]), await preview("marketing"));
  promoteRollout(path, 3);
  assert.equal((await confirm("marketing", promoted)).status, "completed");
  assert.deepEqual(
    f.audit().filter((e) => e.status === "completed").map((e) => [e.team, e.revision]),
    [["engineering", 1], ["marketing", 3]],
  );
});

test("a service needs exactly one policy source", async (t) => {
  const f = await fixture();
  t.after(f.close);
  const config = JSON.parse(readFileSync(f.path("server.json")));
  for (const change of [{ policyStore: "policy.sqlite" }, { policyFile: undefined }]) {
    f.save("bad.json", { ...config, ...change });
    assert.throws(() => createPolicyService(f.path("bad.json")));
  }
});

test("the CLI runs a rollout and competing operators cannot both stage a policy", async (t) => {
  const path = temporary(t);
  const file = path("policy.sqlite");
  const save = (revision) => {
    const name = path(revision + ".json");
    writeFileSync(name, JSON.stringify(release(revision)));
    return name;
  };
  const cli = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["dist/cli.js", "rollout", ...args], { encoding: "utf8" });
    return { status, output: stdout && JSON.parse(stdout), stderr };
  };
  assert.equal(cli("init", file, "examples/team-policy.json").output.stable, 1);
  const results = await Promise.all([2, 3].map(async (revision) => {
    const proc = spawn(process.execPath, ["dist/cli.js", "rollout", "stage", file, save(revision), "marketing"], { stdio: "ignore" });
    return (await once(proc, "close"))[0];
  }));
  assert.deepEqual(results.sort(), [0, 1]);
  const { candidate } = cli("status", file).output;
  assert.deepEqual(cli("expand", file, String(candidate), "engineering").output.teams, ["engineering", "marketing"]);
  assert.equal(cli("promote", file, String(candidate)).output.stable, candidate);
  assert.equal(cli("rollback", file, String(candidate)).output.stable, 1);
  const stale = cli("rollback", file, String(candidate));
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /"STALE_REVISION"/);
  assert.match(cli("stage", file, path("missing.json"), "marketing").stderr, /"INVALID_POLICY"/);
  for (const args of [[], ["status"], ["promote", file], ["promote", file, "1", "extra"], ["unknown", file, "1"]])
    assert.equal(cli(...args).status, 2, args.join(" "));
});
