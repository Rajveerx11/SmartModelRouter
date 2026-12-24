import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HistoryError, openLearner, TicketError } from "@rajveerx11/smart-model-router/learning";
import gpt from "../examples/gpt.json" with { type: "json" };

const luna = gpt.models[0].key;
const tricky = "Translate a note to PrivateRecipient about the picnic into Hindi. Make it rhyme.";
const ask = (text) => ({ ...gpt, task: { ...gpt.task, text } });
const env = { ...process.env };
delete env.SMR_MANAGED_CONFIG;
delete env.SMR_TEAM_CONFIG;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "smr-history-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "smart-model-router");
  const file = join(directory, "feedback.sqlite");
  const run = (args, input = "", extra = {}) =>
    spawnSync(process.execPath, ["dist/cli.js", ...args], {
      encoding: "utf8", input, env: { ...env, XDG_STATE_HOME: root, ...extra },
    });
  const edit = (work) => {
    const db = new DatabaseSync(file);
    try { return work(db); } finally { db.close(); }
  };
  return { root, directory, file, run, edit };
}
const failed = (ticket) => ({ ticket, harness: "codex", model: luna, status: "completed", checks: { passed: 0, failed: 1 } });
const count = (db, table) => db.prepare("SELECT count(*) AS n FROM " + table).get().n;

test("history is private and keeps only listed traits and words", (t) => {
  const { root, file, edit } = setup(t);
  const learner = openLearner(root);
  learner.record(failed(learner.route(ask(tricky)).ticket));
  learner.close();
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!/PrivateRecipient|picnic/.test(readFileSync(file).toString("latin1")));
  edit((db) => assert.deepEqual({ ...db.prepare("SELECT signals, words, steps FROM outcome_traits").get() },
    { signals: '["letters"]', words: '["hindi","translate"]', steps: 0 }));
});

test("an older release can share the history file", (t) => {
  const { root, edit } = setup(t);
  const learner = openLearner(root);
  t.after(learner.close);
  learner.record(failed(learner.route(ask(tricky)).ticket));
  const { ticket } = learner.route(ask(tricky));
  // These are the statements version 0.2.0 runs.
  edit((db) => {
    db.prepare("INSERT INTO outcome_pending VALUES (?,?,?,?)").run("0".repeat(32), "codex/writing/routine/text/short/other", JSON.stringify([luna]), Date.now());
    db.prepare("INSERT INTO outcomes VALUES (?,?,?,?,?,?,?)").run("codex/writing/routine/text/short/other", luna, 1, null, null, null, Date.now());
    db.prepare("DELETE FROM outcome_pending WHERE ticket = ?").run(ticket);
    assert.equal(count(db, "pending_traits"), 0);
  });
  assert.equal(learner.record({ ...failed("0".repeat(32)), checks: { passed: 1, failed: 0 } }).outcome, "pass");
  assert.equal(learner.lessons("codex")[0].signal, "letters");
  edit((db) => {
    db.exec("DELETE FROM outcomes");
    assert.equal(count(db, "outcome_traits"), 0);
  });
});

test("a file with development columns is converted without losing results", async (t) => {
  const { root, directory, edit } = setup(t);
  mkdirSync(directory);
  edit((db) => {
    db.exec(`CREATE TABLE outcome_pending (ticket TEXT PRIMARY KEY, bucket TEXT NOT NULL, models TEXT NOT NULL, created INTEGER NOT NULL, context TEXT);
      CREATE TABLE outcomes (bucket TEXT NOT NULL, model TEXT NOT NULL, success INTEGER NOT NULL,
        retries INTEGER, totalTokens INTEGER, toolCalls INTEGER, recorded INTEGER NOT NULL, signals TEXT, steps INTEGER);`);
    db.prepare("INSERT INTO outcome_pending VALUES (?,?,?,?,?)").run("1".repeat(32), "codex/writing/routine/text/short/other/letters",
      JSON.stringify([luna]), Date.now(), JSON.stringify({ signals: ["letters"], steps: { [luna]: 0 } }));
    db.prepare("INSERT INTO outcomes VALUES (?,?,0,NULL,NULL,NULL,?,?,0)").run("codex/writing/routine/text/short/other/letters", luna, Date.now(), '["letters"]');
  });
  // Several pickers may start at once after an update.
  const codes = await Promise.all(Array.from({ length: 8 }, () => new Promise((resolve) =>
    spawn(process.execPath, ["dist/cli.js", "outcomes"], { env: { ...env, XDG_STATE_HOME: root }, stdio: "ignore" }).on("close", resolve))));
  assert.deepEqual(codes, Array(8).fill(0));
  const learner = openLearner(root);
  t.after(learner.close);
  learner.record(failed("1".repeat(32)));
  assert.deepEqual(learner.lessons("codex").map((l) => [l.signal, l.failures]), [["letters", 2]]);
  edit((db) => assert.equal(db.prepare("SELECT count(*) AS n FROM pragma_table_info('outcomes')").get().n, 7));
});

test("damaged history never blocks routing and is kept on reset", (t) => {
  const { root, directory, file, run } = setup(t);
  mkdirSync(directory);
  writeFileSync(file, "not a database ".repeat(100));
  const routed = run(["route"], JSON.stringify(gpt));
  assert.equal(routed.status, 0);
  assert.deepEqual([JSON.parse(routed.stdout).result.model, JSON.parse(routed.stdout).ticket], [luna, null]);
  assert.match(routed.stderr, /damaged/);
  assert.equal(JSON.parse(run(["outcomes"]).stderr).code, "HISTORY_DAMAGED");
  assert.match(run(["doctor"]).stdout, /History +Local history is damaged/);
  assert.throws(() => openLearner(root), HistoryError);
  assert.equal(run(["feedback", "stats"]).status, 1);
  assert.equal(readdirSync(directory).length, 1);

  assert.equal(run(["feedback", "reset", "--confirm"]).status, 0);
  const kept = readdirSync(directory).find((name) => name.includes(".damaged-"));
  assert.match(readFileSync(join(directory, kept), "utf8"), /^not a database/);
  assert.ok(JSON.parse(run(["route"], JSON.stringify(gpt)).stdout).ticket);
});

test("history from a newer release is left alone", (t) => {
  const { root, run, edit } = setup(t);
  openLearner(root).close();
  edit((db) => db.exec("PRAGMA user_version = 99"));
  assert.throws(() => openLearner(root), { code: "NEWER" });
  assert.equal(run(["feedback", "reset", "--confirm"]).status, 1);
  assert.equal(JSON.parse(run(["route"], JSON.stringify(gpt)).stdout).ticket, null);
  edit((db) => assert.equal(db.prepare("PRAGMA user_version").get().user_version, 99));
});

test("errors name the cause without repeating input, and team mode stays closed", (t) => {
  const { root, run } = setup(t);
  const code = (result) => {
    assert.equal(result.status, 1);
    assert.ok(!/secret/.test(result.stderr));
    return JSON.parse(result.stderr).code;
  };
  assert.equal(code(run(["route"], "secret not json")), "INVALID_INPUT");
  assert.equal(code(run(["route"], JSON.stringify({ secret: 1 }))), "INVALID_INPUT");
  assert.equal(code(run(["outcome"], JSON.stringify(failed("0".repeat(32))))), "TICKET");
  assert.equal(code(run(["route"], JSON.stringify(gpt), { SMR_TEAM_CONFIG: "" })), "TEAM_MODE");
  const learner = openLearner(root);
  t.after(learner.close);
  assert.throws(() => learner.record(failed("0".repeat(32))), TicketError);
});

test("help, version and doctor work without a login", (t) => {
  const { run } = setup(t);
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  for (const flag of ["--help", "-h", "help"]) assert.match(run([flag]).stdout, /^Smart Model Router[\s\S]*smr <command>/);
  assert.equal(run(["--version"]).stdout.trim(), version);
  const checked = run(["doctor"], "", { PATH: "" });
  assert.equal(checked.status, 0);
  assert.match(checked.stdout, /History +ready[\s\S]*codex +not on PATH/);
  const unknown = run(["bogus"]);
  assert.deepEqual([unknown.status, unknown.stdout], [2, ""]);
  assert.match(unknown.stderr, /Unknown command.*bogus/);
});
