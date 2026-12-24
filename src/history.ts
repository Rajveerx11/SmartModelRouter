import { outcomeStore } from "./outcomes.js";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Rating } from "./feedback.js";

const day = 86400000;
const preferenceLifetime = 30 * day;
type Outcome = Rating["outcome"];

// Increase this when an older release could misread the tables.
const schema = 1;

export class HistoryError extends Error {
  constructor(readonly code: "DAMAGED" | "NEWER" | "UNAVAILABLE") {
    super({
      DAMAGED: "Local history is damaged. Run smr feedback reset --confirm to set it aside and start again.",
      NEWER: "Local history was written by a newer version. Update smr.",
      UNAVAILABLE: "Local history cannot be opened. Check permissions and free space.",
    }[code]);
  }
}

function location(root = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state")) {
  const directory = join(root, "smart-model-router");
  return { directory, file: join(directory, "feedback.sqlite") };
}

function historyError(error: unknown) {
  if (error instanceof HistoryError) return error;
  const code = (error as { errcode?: number }).errcode;
  // SQLITE_CORRUPT and SQLITE_NOTADB. The low byte holds the primary code.
  return new HistoryError(code !== undefined && [11, 26].includes(code & 0xff) ? "DAMAGED" : "UNAVAILABLE");
}

// Keep the damaged file so nothing is lost without the user's knowledge.
export function setAsideDamagedHistory(root?: string) {
  const { file } = location(root);
  const kept = `${file}.damaged-${Date.now()}`;
  for (const suffix of ["", "-journal", "-wal", "-shm"])
    if (existsSync(file + suffix)) renameSync(file + suffix, kept + suffix);
  return kept;
}

// One private, per-OS-user store. Separate hosts and task profiles by bucket.
// No task text, answer text, account identifier or repository path is stored.
export function openHistory(root?: string) {
  const { directory, file } = location(root);
  let db: DatabaseSync;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    db = new DatabaseSync(file);
  } catch (error) {
    throw historyError(error);
  }
  let outcomes;
  try {
    chmodSync(file, 0o600);
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;");
    // Upgrade under one write lock so parallel pickers cannot repeat a step.
    db.exec("BEGIN IMMEDIATE");
    const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
    if (version > schema) throw new HistoryError("NEWER");
    if (version < schema) db.exec("PRAGMA user_version = " + schema);
    db.exec(`
      CREATE TABLE IF NOT EXISTS ratings (
        bucket TEXT NOT NULL, model TEXT NOT NULL, outcome TEXT CHECK(outcome IN ('pass','fail')) NOT NULL,
        rated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS preferences (
        bucket TEXT PRIMARY KEY, baseline TEXT NOT NULL, model TEXT NOT NULL,
        streak INTEGER NOT NULL, updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending (
        id TEXT PRIMARY KEY, bucket TEXT NOT NULL, models TEXT NOT NULL, created INTEGER NOT NULL
      );
    `);
    outcomes = outcomeStore(db);
    db.prepare("DELETE FROM preferences WHERE updated < ?").run(Date.now() - preferenceLifetime);
    db.prepare("DELETE FROM pending WHERE created < ?").run(Date.now() - 7 * day);
    db.prepare("DELETE FROM ratings WHERE rated < ?").run(Date.now() - 90 * day);
    db.exec("COMMIT");
  } catch (error) {
    db.close();
    throw historyError(error);
  }
  function save(bucket: string, model: string, outcome: Outcome) {
    db.prepare("INSERT INTO ratings VALUES (?,?,?,?)").run(bucket, model, outcome, Date.now());
  }
  return {
    close: () => db.close(),
    outcomes,
    save,
    preferred(bucket: string, baseline: string) {
      const row = db.prepare(`SELECT model FROM preferences
        WHERE bucket = ? AND baseline = ? AND streak >= 3 AND updated >= ?`)
        .get(bucket, baseline, Date.now() - preferenceLifetime);
      return row ? String(row.model) : undefined;
    },
    // A completed choice is evidence of preference only. Repeated acceptance
    // of a learned suggestion must not keep extending its lifetime.
    recordChoice(bucket: string, baseline: string, selected: string) {
      if (selected === baseline) {
        db.prepare("DELETE FROM preferences WHERE bucket = ?").run(bucket);
        return;
      }
      const now = Date.now();
      db.prepare(`INSERT INTO preferences VALUES (?, ?, ?, 1, ?)
        ON CONFLICT(bucket) DO UPDATE SET
          streak = CASE WHEN baseline = excluded.baseline AND model = excluded.model AND updated >= ?
            THEN min(streak + 1, 3) ELSE 1 END,
          baseline = excluded.baseline, model = excluded.model, updated = excluded.updated`)
        .run(bucket,baseline,selected,now,now - preferenceLifetime);
    },
    preferences() {
      return db.prepare("SELECT bucket, baseline, model, streak FROM preferences WHERE updated >= ? ORDER BY bucket")
        .all(Date.now() - preferenceLifetime);
    },
    ratings() {
      return db.prepare(`SELECT bucket, model, outcome FROM (
        SELECT *, rowid AS seq, row_number() OVER (PARTITION BY bucket,model ORDER BY rowid DESC) AS n
        FROM ratings WHERE rated >= ?
      ) WHERE n <= 10 ORDER BY seq`).all(Date.now() - 90 * day) as Rating[];
    },
    ticket(bucket: string, models: string[]) {
      const id = randomBytes(8).toString("hex");
      db.prepare("INSERT INTO pending VALUES (?,?,?,?)").run(id,bucket,JSON.stringify(models),Date.now());
      return id;
    },
    rate(id: string, outcome: Outcome, model?: string) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const row = db.prepare("SELECT bucket, models FROM pending WHERE id = ? AND created >= ?")
          .get(id,Date.now() - 7 * day);
        if (!row) throw new Error("Unavailable ticket");
        const offered: string[] = JSON.parse(String(row.models));
        const selected = model ? offered.find(key => key === model || key.split("/")[1] === model)
          : offered.length === 1 ? offered[0] : undefined;
        if (!selected) throw new Error("Model was not offered");
        save(String(row.bucket),selected,outcome);
        db.prepare("DELETE FROM pending WHERE id = ?").run(id);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    reset() {
      db.exec("BEGIN IMMEDIATE; DELETE FROM pending; DELETE FROM ratings; DELETE FROM preferences; DELETE FROM outcomes; DELETE FROM outcome_pending; COMMIT;");
    },
  };
}

export type History = ReturnType<typeof openHistory>;

export function feedbackCommand(args: string[]) {
  const [command, id, outcome, model] = args;
  let history: History;
  try {
    history = openHistory();
  } catch (error) {
    const resetting = command === "reset" && id === "--confirm" && args.length === 2;
    if (!resetting || !(error instanceof HistoryError) || error.code !== "DAMAGED") throw error;
    console.log("Kept the damaged history as " + setAsideDamagedHistory());
    history = openHistory();
  }
  try {
    if (command === "stats" && args.length === 1) {
      const rows = history.ratings();
      const groups = new Map<string, {pass:number; fail:number}>();
      for (const row of rows) {
        const key = row.bucket + "  " + row.model;
        const stats = groups.get(key) ?? {pass:0,fail:0};
        stats[row.outcome]++;
        groups.set(key,stats);
      }
      const preferences = history.preferences();
      if (!groups.size && !preferences.length) console.log("No recent ratings.");
      for (const pref of preferences)
        console.log(pref.bucket, "·", pref.model, "over", pref.baseline, "·", pref.streak + "/3 choices");
      for (const [group,s] of groups) console.log(group, " · ", s.pass, "passed,", s.fail, "failed");
    } else if (command === "reset" && id === "--confirm" && args.length === 2) {
      history.reset();
      console.log("Cleared local ratings, preferences, outcomes and pending feedback.");
    } else if (command === "rate" && id && (outcome === "pass" || outcome === "fail") &&
        (args.length === 3 || args.length === 4)) {
      history.rate(id,outcome,model);
      console.log("Rating saved locally.");
    } else {
      console.error("Use feedback stats | rate <id> pass|fail [model] | reset --confirm");
      process.exitCode = 2;
    }
  } finally { history.close(); }
}
