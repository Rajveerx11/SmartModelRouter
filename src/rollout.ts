import { closeSync, openSync, rmSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { privateFile } from "./files.js";
import { parsePolicy, TeamError, type TeamPolicy } from "./team.js";

export class RolloutError extends Error {
  constructor(
    readonly code:
      | "STORE_EXISTS"
      | "STORE_UNAVAILABLE"
      | "ORGANIZATION_MISMATCH"
      | "REVISION_NOT_NEWER"
      | "ROLLOUT_ACTIVE"
      | "STALE_REVISION"
      | "UNKNOWN_TEAM"
      | "NO_PREVIOUS_POLICY",
  ) {
    super(code);
  }
}

export type RolloutStatus = {
  organization: string;
  stable: number;
  candidate: number | null;
  teams: string[];
  changes: { at: string; action: string; revision: number; teams: string[] }[];
};

// Connected pickers import the policy client without opening a store. Load
// SQLite only when an operator command or a service needs it.
function connect(path: string, readOnly = false) {
  privateFile(path);
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec("PRAGMA busy_timeout = 1000; PRAGMA foreign_keys = ON;");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Callers close the connection on failure, which discards an open transaction.
function transaction(db: DatabaseSync, run: () => void) {
  db.exec("BEGIN IMMEDIATE");
  run();
  db.exec("COMMIT");
}

function current(db: DatabaseSync) {
  const row = db.prepare("SELECT organization, stable, candidate, teams FROM rollout WHERE id = 1").get();
  if (!row) throw new RolloutError("STORE_UNAVAILABLE");
  return {
    organization: String(row.organization),
    stable: Number(row.stable),
    candidate: row.candidate === null ? null : Number(row.candidate),
    teams: JSON.parse(String(row.teams)) as string[],
  };
}

function record(db: DatabaseSync, action: string, revision: number, teams: string[] = []) {
  db.prepare("INSERT INTO changes VALUES (?,?,?,?)").run(Date.now(), action, revision, JSON.stringify(teams));
}

function save(db: DatabaseSync, policy: TeamPolicy) {
  db.prepare("INSERT INTO releases VALUES (?,?,NULL)").run(policy.revision, JSON.stringify(policy));
}

function status(db: DatabaseSync): RolloutStatus {
  const changes = db.prepare("SELECT * FROM changes ORDER BY rowid DESC LIMIT 20").all().reverse();
  return {
    ...current(db),
    changes: changes.map((row) => ({
      at: new Date(Number(row.at)).toISOString(),
      action: String(row.action),
      revision: Number(row.revision),
      teams: JSON.parse(String(row.teams)),
    })),
  };
}

function cohort(policy: TeamPolicy, teams: string[]) {
  const known = new Set(policy.teams.map((team) => team.id));
  if (!teams.length || !teams.every((team) => known.has(team))) throw new RolloutError("UNKNOWN_TEAM");
  return [...new Set(teams)].sort();
}

function operate(path: string, run: (db: DatabaseSync, state: ReturnType<typeof current>) => void) {
  let db: DatabaseSync | undefined;
  try {
    const store = (db = connect(path));
    transaction(store, () => run(store, current(store)));
    return status(store);
  } catch (error) {
    // Never expose storage details or policy contents.
    if (error instanceof RolloutError || error instanceof TeamError) throw error;
    throw new RolloutError("STORE_UNAVAILABLE");
  } finally {
    db?.close();
  }
}

export function initRollout(path: string, document: unknown) {
  const policy = parsePolicy(document);
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    const exists = (error as NodeJS.ErrnoException).code === "EEXIST";
    throw new RolloutError(exists ? "STORE_EXISTS" : "STORE_UNAVAILABLE");
  }
  let db: DatabaseSync | undefined;
  try {
    const store = (db = connect(path));
    transaction(store, () => {
      store.exec(`
        CREATE TABLE releases (
          revision INTEGER PRIMARY KEY, document TEXT NOT NULL, replaced INTEGER REFERENCES releases(revision)
        );
        CREATE TABLE rollout (
          id INTEGER PRIMARY KEY CHECK(id = 1), organization TEXT NOT NULL,
          stable INTEGER NOT NULL REFERENCES releases(revision),
          candidate INTEGER REFERENCES releases(revision), teams TEXT NOT NULL
        );
        CREATE TABLE changes (
          at INTEGER NOT NULL, action TEXT NOT NULL, revision INTEGER NOT NULL, teams TEXT NOT NULL
        );
      `);
      save(store, policy);
      store.prepare("INSERT INTO rollout VALUES (1,?,?,NULL,'[]')").run(policy.organization, policy.revision);
      record(store, "init", policy.revision);
    });
    return status(store);
  } catch {
    db?.close();
    db = undefined;
    rmSync(path, { force: true });
    throw new RolloutError("STORE_UNAVAILABLE");
  } finally {
    db?.close();
  }
}

export function rolloutStatus(path: string) {
  return operate(path, () => {});
}

// Every other team keeps the stable policy until promotion.
export function stagePolicy(path: string, document: unknown, teams: string[]) {
  const policy = parsePolicy(document);
  return operate(path, (db, state) => {
    if (policy.organization !== state.organization) throw new RolloutError("ORGANIZATION_MISMATCH");
    if (state.candidate !== null) throw new RolloutError("ROLLOUT_ACTIVE");
    // Withdrawn revisions count, so an audit entry always identifies one document.
    const latest = Number(db.prepare("SELECT max(revision) AS revision FROM releases").get()?.revision);
    if (policy.revision <= latest) throw new RolloutError("REVISION_NOT_NEWER");
    const selected = cohort(policy, teams);
    save(db, policy);
    db.prepare("UPDATE rollout SET candidate = ?, teams = ?").run(policy.revision, JSON.stringify(selected));
    record(db, "stage", policy.revision, selected);
  });
}

// Operators name the revision they reviewed. If another operator changed the
// rollout in the meantime, the command stops.
export function expandRollout(path: string, revision: number, teams: string[]) {
  return operate(path, (db, state) => {
    if (state.candidate !== revision) throw new RolloutError("STALE_REVISION");
    const row = db.prepare("SELECT document FROM releases WHERE revision = ?").get(revision);
    const added = cohort(parsePolicy(JSON.parse(String(row?.document))), teams);
    const selected = [...new Set([...state.teams, ...added])].sort();
    db.prepare("UPDATE rollout SET teams = ?").run(JSON.stringify(selected));
    record(db, "expand", revision, selected);
  });
}

export function promoteRollout(path: string, revision: number) {
  return operate(path, (db, state) => {
    if (state.candidate !== revision) throw new RolloutError("STALE_REVISION");
    db.prepare("UPDATE releases SET replaced = ? WHERE revision = ?").run(state.stable, revision);
    db.prepare("UPDATE rollout SET stable = ?, candidate = NULL, teams = '[]'").run(revision);
    record(db, "promote", revision);
  });
}

// Withdraw a staged revision, or restore the exact policy a promoted one replaced.
export function rollbackPolicy(path: string, revision: number) {
  return operate(path, (db, state) => {
    if (revision !== (state.candidate ?? state.stable)) throw new RolloutError("STALE_REVISION");
    if (state.candidate === null) {
      const row = db.prepare("SELECT replaced FROM releases WHERE revision = ?").get(revision);
      if (typeof row?.replaced !== "number") throw new RolloutError("NO_PREVIOUS_POLICY");
      db.prepare("UPDATE rollout SET stable = ?").run(row.replaced);
    } else db.prepare("UPDATE rollout SET candidate = NULL, teams = '[]'").run();
    record(db, "rollback", revision);
  });
}

// A single statement keeps the cohort and document consistent during a change.
// Any missing, damaged or locked store fails closed at the caller.
export function releasedPolicy(path: string, team: string): unknown {
  const db = connect(path, true);
  try {
    const row = db
      .prepare(
        `SELECT r.revision, r.document FROM rollout s JOIN releases r ON r.revision =
          CASE WHEN s.candidate IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(s.teams) WHERE value = ?)
          THEN s.candidate ELSE s.stable END`,
      )
      .get(team);
    const policy = parsePolicy(JSON.parse(String(row?.document)));
    if (policy.revision !== row?.revision) throw new RolloutError("STORE_UNAVAILABLE");
    return policy;
  } finally {
    db.close();
  }
}
