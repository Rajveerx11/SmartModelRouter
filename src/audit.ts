import { closeSync, lstatSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { TeamScope } from "./team.js";

export type AuditEvent = TeamScope & {
  id: string;
  revision: number;
  at: number;
  status: string;
  model?: string;
};

export interface ExecutionAudit {
  append(event: AuditEvent): void;
  read(): AuditEvent[];
  prune(now: number): void;
  close(): void;
}

export function memoryAudit(): ExecutionAudit {
  let events: AuditEvent[] = [];
  return {
    append(event) {
      events.push(event);
      if (events.length > 1000) events.shift();
    },
    read: () => structuredClone(events),
    prune(now) {
      events = events.filter((e) => e.at > now - 86_400_000);
    },
    close() {
      events.length = 0;
    },
  };
}

// One database per organization, in a directory controlled by the operator.
export function openExecutionAudit(path: string, organization: string, days: number): ExecutionAudit {
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) throw new Error("Invalid retention");
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || file.mode & 0o077) throw new Error("Expected private audit file");
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 1000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id = 1), organization TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (
        at INTEGER NOT NULL, id TEXT NOT NULL, team TEXT NOT NULL, project TEXT NOT NULL,
        revision INTEGER NOT NULL, status TEXT NOT NULL, model TEXT
      );
      CREATE INDEX IF NOT EXISTS events_at ON events(at);
    `);
    db.prepare("INSERT OR IGNORE INTO owner VALUES (1, ?)").run(organization);
    if (db.prepare("SELECT organization FROM owner WHERE id=1").get()?.organization !== organization)
      throw new Error("Audit organization mismatch");
    const insert = db.prepare("INSERT INTO events VALUES (?,?,?,?,?,?,?)");
    const recent = db.prepare("SELECT * FROM events ORDER BY rowid DESC LIMIT 1000");
    const remove = db.prepare("DELETE FROM events WHERE at <= ?");
    function prune(now: number) {
      remove.run(now - days * 86_400_000);
    }
    prune(Date.now());
    return {
      append(event) {
        if (event.organization !== organization) throw new Error("Audit organization mismatch");
        const { at, id, team, project, revision, status, model } = event;
        insert.run(at, id, team, project, revision, status, model ?? null);
      },
      read: () =>
        recent
          .all()
          .reverse()
          .map((row) => ({
            organization,
            at: Number(row.at),
            id: String(row.id),
            team: String(row.team),
            project: String(row.project),
            revision: Number(row.revision),
            status: String(row.status),
            model: row.model === null ? undefined : String(row.model),
          })),
      prune,
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
