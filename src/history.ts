import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Rating } from "./feedback.js";

const day = 86400000;
type Outcome = Rating["outcome"];

// One private, per-OS-user store. Separate hosts and task profiles by bucket.
// No task text, answer text, account identifier or repository path is stored.
export function openHistory(root = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state")) {
  const directory = join(root, "smart-model-router");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "feedback.sqlite"));
  try {
    db.exec(`
      PRAGMA busy_timeout = 2000;
      CREATE TABLE IF NOT EXISTS ratings (
        bucket TEXT NOT NULL, model TEXT NOT NULL, outcome TEXT CHECK(outcome IN ('pass','fail')) NOT NULL,
        rated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending (
        id TEXT PRIMARY KEY, bucket TEXT NOT NULL, models TEXT NOT NULL, created INTEGER NOT NULL
      );
    `);
    db.prepare("DELETE FROM pending WHERE created < ?").run(Date.now() - 7 * day);
    db.prepare("DELETE FROM ratings WHERE rated < ?").run(Date.now() - 90 * day);
  } catch (error) {
    db.close();
    throw error;
  }
  function save(bucket: string, model: string, outcome: Outcome) {
    db.prepare("INSERT INTO ratings VALUES (?,?,?,?)").run(bucket, model, outcome, Date.now());
  }
  return {
    close: () => db.close(),
    save,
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
      db.exec("BEGIN IMMEDIATE; DELETE FROM pending; DELETE FROM ratings; COMMIT;");
    },
  };
}

export type History = ReturnType<typeof openHistory>;

export function feedbackCommand(args: string[]) {
  const [command, id, outcome, model] = args;
  const history = openHistory();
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
      if (!groups.size) console.log("No recent ratings.");
      for (const [group,s] of groups) console.log(group, " · ", s.pass, "passed,", s.fail, "failed");
    } else if (command === "reset" && id === "--confirm" && args.length === 2) {
      history.reset();
      console.log("Cleared local ratings and pending feedback.");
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
