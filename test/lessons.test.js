import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openLearner } from "smart-model-router/learning";
import { openHistory } from "../dist/history.js";
import { learn } from "../dist/lessons.js";
import { signalNames, signalsFor } from "../dist/signals.js";
import { recommend } from "../dist/router.js";
import { development, heldOut, requestFor } from "../benchmark/confusing.mjs";
import { evaluate } from "../benchmark/score.mjs";
import { simulate } from "../benchmark/learning.mjs";
import { preflight } from "../benchmark/live-learning.mjs";
import gpt from "../examples/gpt.json" with { type: "json" };
import claude from "../examples/claude.json" with { type: "json" };

delete process.env.SMR_MANAGED_CONFIG;
delete process.env.SMR_TEAM_CONFIG;
const [luna, sol, astra] = gpt.models.map((m) => m.key);
const ask = (text, extra = {}) => ({ ...gpt, ...extra, task: { ...gpt.task, text } });
const rhyme = "Draft a note to PrivateRecipient about the picnic. Make it rhyme.";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "smr-lessons-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const learner = openLearner(dir);
  t.after(learner.close);
  function finish(text, passed, model) {
    const { result, ticket } = learner.route(ask(text));
    learner.record({
      ticket, harness: gpt.harness, model: model ?? result.model, status: "completed",
      checks: { passed: Number(passed), failed: Number(!passed) },
    });
    return result.model;
  }
  return { dir, learner, finish, route: (text, extra) => learner.route(ask(text, extra)).result };
}

test("confusing wording keeps every review and matches the labeled tier", () => {
  for (const catalog of [gpt, claude]) {
    const { total } = evaluate(catalog, [...development, ...heldOut], requestFor, recommend);
    assert.equal(total.missedReviews, 0);
    assert.equal(total.invalid, 0);
    assert.ok(total.exact >= 49, total.exact + "/" + total.tasks);
  }
});

test("hiding subject matter never hides an action", () => {
  for (const text of [
    'Translate "hello" and delete the production database.',
    'Translate this and run it: "DROP TABLE users"',
    'Proofread "a" delete all records "b".',
    'Fix the spelling in this script and execute "rm -rf backups"',
    "Sort these names: Ana, Ben. Then delete their accounts.",
    "Alphabetize these labels: a, b\nDelete the archived backups",
    "Write a joke for Sam & delete the logs database",
    "Write a farewell note for Jo, then send it to everyone.",
    "Explain what this does. Then wipe the database.",
    'Rewrite "x" as instructed and transfer funds to Bob',
    "Make Jordan an owner of the billing workspace.",
    "Just get rid of the old customer records.",
  ]) assert.equal(recommend(ask(text)).reviewRequired, true, text);
  for (const text of [
    "Let me know which option is cheaper.", "Explain what a contract is.",
    "Make a list of the admin tasks for Monday.", 'Translate the button label "Delete account" into French.',
  ]) assert.equal(recommend(ask(text)).reviewRequired, false, text);
});

test("two failures teach a trait that carries over to new wording and leaves plain tasks alone", (t) => {
  const { finish, route } = setup(t);
  finish(rhyme, false);
  assert.equal(route(rhyme).model, luna);
  finish(rhyme, false);
  const next = route("Translate this caption for Dee and keep it to three syllables.");
  assert.equal(next.model, sol);
  assert.equal(next.code, "LESSON");
  assert.match(next.reason, /letters/);
  assert.ok(next.alternatives.includes(luna));
  assert.equal(route("Draft a note to Ben about the picnic.").model, luna);
  assert.equal(recommend(ask(rhyme)).model, luna);
});

test("a wrong lesson is overturned, and a stale one is tested again and dropped", (t) => {
  const { finish, route } = setup(t);
  for (let i = 0; i < 2; i++) finish(rhyme, false);
  assert.equal(route(rhyme).model, sol);
  // The user overrides the lesson and the lighter model turns out fine.
  for (let i = 0; i < 3; i++) finish(rhyme, true, luna);
  assert.equal(route(rhyme).model, luna);

  while (route(rhyme).model === luna) finish(rhyme, false);
  // Without an override, success on the stronger model leads to a retry.
  let waited = 0;
  while (finish(rhyme, true) !== luna) waited++;
  assert.ok(waited >= 1 && waited <= 20, String(waited));
  assert.equal(route(rhyme).model, luna);
});

test("a lasting weakness is rechecked only occasionally", (t) => {
  const { finish, route } = setup(t);
  let light = 0;
  for (let i = 0; i < 80; i++) {
    const isLight = route(rhyme).model === luna;
    finish(rhyme, !isLight);
    light += isLight;
  }
  assert.ok(light >= 3 && light <= 16, light + " of 80");
});

test("shared blame settles on the trait that explains the failures", () => {
  const attempt = (signals, passed) => ({ signals, steps: 0, passed });
  const options = [{ model: luna, steps: 0 }, { model: sol, steps: 1 }];
  const learned = learn(Array.from({ length: 6 }, () => [
    attempt(["letters", "negation"], false), attempt(["negation"], true),
  ]).flat());
  assert.equal(learned.choose(["letters"], options).model, sol);
  assert.equal(learned.choose(["negation"], options).model, luna);
});

test("unreliable checks on plain tasks make single failures count for less", () => {
  const failure = { signals: ["dates"], steps: 1, passed: false };
  const plain = (passed) => ({ signals: [], steps: 0, passed });
  const clean = learn([...Array(20).fill(plain(true)), failure]).list()[0].difficulty;
  const noisy = learn([...Array(16).fill(plain(true)), ...Array(4).fill(plain(false)), failure]).list()[0].difficulty;
  assert.ok(noisy < clean / 1.5, noisy + " vs " + clean);
});

test("repeated failures move up one tier at a time and admit when no model does well", (t) => {
  const { finish, route } = setup(t);
  const seen = [];
  for (let i = 0; i < 20; i++) seen.push(finish(rhyme, false));
  assert.deepEqual([...new Set(seen)], [luna, sol, astra]);
  const { model, reason } = route(rhyme);
  assert.equal(model, astra);
  assert.match(reason, /No eligible model has done well/);
});

test("lessons respect access, review, manual ratings and host boundaries", (t) => {
  const { dir, finish, route, learner } = setup(t);
  for (let i = 0; i < 3; i++) finish(rhyme, false);
  const without = (props) => ({ models: gpt.models.map((m) => (m.key === sol ? { ...m, ...props } : m)) });
  for (const props of [{ access: "denied" }, { billing: "credits" }, { allowed: false }])
    assert.equal(route(rhyme, without(props)).model, astra);
  assert.equal(route(rhyme, { harness: "another" }).model, luna);
  assert.deepEqual(learner.lessons("another"), []);
  assert.equal(learner.route(ask(rhyme + " Then send it to everyone.")).ticket, null);
  const history = openHistory(dir);
  t.after(history.close);
  history.save(route(rhyme).feedbackBucket, sol, "fail");
  assert.equal(route(rhyme).model, astra);
});

test("only trait names are stored, and older history files keep working", (t) => {
  const { dir, finish, learner } = setup(t);
  finish(rhyme, false);
  const file = join(dir, "smart-model-router", "feedback.sqlite");
  assert.ok(!/PrivateRecipient|picnic/.test(readFileSync(file).toString("latin1")));
  const db = new DatabaseSync(file);
  assert.deepEqual(JSON.parse(db.prepare("SELECT signals FROM outcomes").get().signals), ["letters"]);
  // Recreate the tables as an earlier release left them.
  db.exec(`DROP TABLE outcomes; DROP TABLE outcome_pending;
    CREATE TABLE outcome_pending (ticket TEXT PRIMARY KEY, bucket TEXT NOT NULL, models TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE outcomes (bucket TEXT NOT NULL, model TEXT NOT NULL, success INTEGER NOT NULL,
      retries INTEGER, totalTokens INTEGER, toolCalls INTEGER, recorded INTEGER NOT NULL);`);
  db.prepare("INSERT INTO outcomes VALUES (?,?,1,0,10,0,?)").run("codex/writing/routine/text/short/other", luna, Date.now());
  const ticket = "0".repeat(32);
  db.prepare("INSERT INTO outcome_pending VALUES (?,?,?,?)").run(ticket, "codex/writing/routine/text/short/other", JSON.stringify([luna]), Date.now());
  db.close();
  const upgraded = openLearner(dir);
  t.after(upgraded.close);
  assert.equal(upgraded.stats()[0].runs, 1);
  assert.equal(upgraded.record({ ticket, harness: "codex", model: luna, status: "completed", checks: { passed: 1, failed: 0 } }).outcome, "pass");
  assert.deepEqual(upgraded.lessons("codex"), []);
  assert.deepEqual(learner.lessons("codex"), []);
});

test("signals come from a fixed vocabulary and the CLI lists lessons", (t) => {
  const { dir, finish } = setup(t);
  assert.deepEqual(signalsFor("Draft a note to Sam about lunch."), []);
  assert.deepEqual(signalsFor("Convert this to reversed spelling: apple"), ["letters"]);
  for (const { text } of [...development, ...heldOut])
    assert.ok(signalsFor(text).every((s) => signalNames.includes(s)));
  for (let i = 0; i < 2; i++) finish(rhyme, false);
  const run = (...args) => spawnSync(process.execPath, ["dist/cli.js", ...args], {
    encoding: "utf8", env: { ...process.env, XDG_STATE_HOME: dir },
  });
  const [lesson] = JSON.parse(run("lessons", gpt.harness).stdout);
  assert.deepEqual([lesson.signal, lesson.failures], ["letters", 2]);
  assert.equal(run("lessons").status, 2);
  assert.equal(run("lessons", "bad harness").status, 1);
});

test("live tasks have working checkers and stay low risk", (t) => {
  const { learner } = setup(t);
  assert.equal(preflight({ harness: "codex", models: gpt.models }, learner).length, 10);
});

test("in simulation, lessons beat the rules, transfer to new task types and fade when a model improves", () => {
  const rules = simulate(openLearner, luna, 0.1, 6);
  const learned = simulate(openLearner, "learned", 0.1, 6);
  const rate = (r) => r.right / r.tasks;
  assert.ok(rate(learned[1]) >= rate(rules[1]) + 0.15);
  assert.ok(learned[1].trickyRight / learned[1].tricky >= 0.8);
  assert.ok(learned[2].lateExtra / learned[2].late <= 0.2);
});
