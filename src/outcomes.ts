import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { identifier, modelKey } from "./contract.js";
import { choiceBucket, preferenceAllowed, type Rating } from "./feedback.js";
import { learn, type Attempt } from "./lessons.js";
import type { recommend } from "./router.js";
import { formWords, signalNames, signalsFor, wordsFor, type Signal } from "./signals.js";

const day = 86_400_000;
const count = z.int().nonnegative().max(1_000_000_000);
const evidence = z.strictObject({
  status: z.literal("completed"),
  checks: z.strictObject({ passed: count, failed: count }),
  retries: count.optional(),
  totalTokens: count.optional(),
  toolCalls: count.optional(),
});
const skipped = z.strictObject({ status: z.enum(["cancelled", "timeout", "error", "unverified"]) });
const identity = { ticket: z.string().regex(/^[0-9a-f]{32}$/), harness: identifier, model: modelKey };
const report = z.discriminatedUnion("status", [evidence.extend(identity), skipped.extend(identity)]);
export type OutcomeReport = z.input<typeof report>;
export type Evidence = z.input<typeof evidence> | z.input<typeof skipped>;

export class TicketError extends Error {}

type Row = {
  seq: number;
  bucket: string;
  model: string;
  success: number;
  retries: number | null;
  totalTokens: number | null;
  toolCalls: number | null;
};
type Recommendation = Extract<ReturnType<typeof recommend>, { decision: "recommend" }>;

function summarize(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = row.bucket + " " + row.model;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return [...groups.values()].map((group) => {
    const passed = group.filter((r) => r.success);
    function mean(key: "retries" | "totalTokens" | "toolCalls") {
      // Missing usage is unknown, never free. Compare only successful runs.
      if (!passed.length || passed.some((row) => row[key] === null)) return null;
      return passed.reduce((sum, row) => sum + row[key]!, 0) / passed.length;
    }
    return {
      bucket: group[0]!.bucket,
      model: group[0]!.model,
      runs: group.length,
      passed: passed.length,
      rate: passed.length / group.length,
      retries: mean("retries"),
      totalTokens: mean("totalTokens"),
      toolCalls: mean("toolCalls"),
    };
  });
}

// Keep evidence about tricky wording away from plain tasks in the same group.
function groupFor(bucket: string, text: string, signals: Signal[]) {
  return [choiceBucket(bucket, text), ...signals.map((s) => s.replaceAll(" ", "-"))].join("/");
}

type Summary = ReturnType<typeof summarize>[number];
function replacement(current: Summary, candidate: Summary) {
  if (candidate.runs < 3 || candidate.rate < 2 / 3) return;
  if (candidate.rate - current.rate >= 0.25) return "a higher verified pass rate";
  if (candidate.rate < current.rate || current.passed < 3 || candidate.passed < 3) return;
  // Efficiency breaks ties only with comparable evidence, in this order.
  for (const key of ["retries", "totalTokens", "toolCalls"] as const) {
    const a = current[key],
      b = candidate[key];
    if (a === null || b === null) continue;
    if (a !== b)
      return b <= a * 0.8
        ? "fewer " + { retries: "retries", totalTokens: "tokens", toolCalls: "tool calls" }[key]
        : undefined;
  }
}

// The router has already enforced task level, capabilities and access. Keep
// the original order when there is little evidence or manual feedback wins.
const retryAfter = 8;
function rerank(result: Recommendation, history: Row[], eligible: string[]): Recommendation {
  const stats = summarize(history);
  const current = stats.find((s) => s.model === result.model);
  if (!current || current.runs < 3) return result;
  const candidates = eligible
    .map((key) => stats.find((s) => s.model === key))
    .filter((s): s is Summary => !!s && !!replacement(current, s))
    .sort((a, b) => b.rate - a.rate);
  const proven = candidates[0];
  // Keep a promising new choice in place while it accumulates evidence.
  // Try the lighter default again now and then. It may have been unlucky or improved.
  const latest = Math.max(...history.filter((r) => r.model === result.model).map((r) => r.seq));
  if (history.filter((r) => r.seq > latest).length >= retryAfter) return result;
  const model =
    proven?.model ??
    (current.rate <= 1 / 3
      ? eligible.find((key) => {
          const sample = stats.find((s) => s.model === key);
          return !sample || sample.rate >= 0.5;
        })
      : undefined);
  if (!model) return result;
  const next = stats.find((s) => s.model === model);
  const why = next
    ? model +
      " passed " +
      next.passed +
      "/" +
      next.runs +
      (proven ? " with " + replacement(current, proven) : " so far")
    : model + " has no verified results yet";
  return {
    ...result,
    code: "OUTCOME",
    model,
    alternatives: [result.model, ...result.alternatives.filter((key) => key !== model)],
    reason:
      "On similar tasks, " +
      current.model +
      " passed " +
      current.passed +
      "/" +
      current.runs +
      " verified tasks. " +
      why +
      ".",
  };
}

export function outcomeStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS outcome_pending (
      ticket TEXT PRIMARY KEY, bucket TEXT NOT NULL, models TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outcomes (
      bucket TEXT NOT NULL, model TEXT NOT NULL, success INTEGER NOT NULL,
      retries INTEGER, totalTokens INTEGER, toolCalls INTEGER, recorded INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS outcomes_group ON outcomes(bucket, model, recorded);
  `);
  // Older releases insert into the tables above by position, so their columns must
  // not change. Triggers keep the companions in step even when an older release deletes.
  db.exec(`
    CREATE TABLE IF NOT EXISTS pending_traits (ticket TEXT PRIMARY KEY, context TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS outcome_traits (
      outcome INTEGER PRIMARY KEY, signals TEXT NOT NULL, words TEXT NOT NULL, steps INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS pending_traits_cleanup AFTER DELETE ON outcome_pending
      BEGIN DELETE FROM pending_traits WHERE ticket = old.ticket; END;
    CREATE TRIGGER IF NOT EXISTS outcome_traits_cleanup AFTER DELETE ON outcomes
      BEGIN DELETE FROM outcome_traits WHERE outcome = old.rowid; END;
  `);
  // One development version added columns instead. Move their contents and remove them.
  const columns = (table: string) =>
    db.prepare("SELECT name FROM pragma_table_info(?)").all(table).map((row) => String(row.name));
  const extra = columns("outcomes").filter((name) => ["signals", "steps", "words"].includes(name));
  if (extra.includes("signals") && extra.includes("steps"))
    db.exec(`INSERT OR IGNORE INTO outcome_traits
      SELECT rowid, signals, ${extra.includes("words") ? "coalesce(words, '[]')" : "'[]'"}, steps
      FROM outcomes WHERE signals IS NOT NULL AND steps IS NOT NULL`);
  for (const name of extra) db.exec("ALTER TABLE outcomes DROP COLUMN " + name);
  if (columns("outcome_pending").includes("context"))
    db.exec(`INSERT OR IGNORE INTO pending_traits
      SELECT ticket, context FROM outcome_pending WHERE context IS NOT NULL;
      ALTER TABLE outcome_pending DROP COLUMN context;`);
  db.prepare("DELETE FROM outcome_pending WHERE created < ?").run(Date.now() - 7 * day);
  db.prepare("DELETE FROM outcomes WHERE recorded < ?").run(Date.now() - 90 * day);

  // Leave out results that a discovered word already explains, so they cannot
  // count against unrelated tasks in the same group.
  function recent(bucket?: string, explained: string[] = []) {
    return db
      .prepare(
        `SELECT * FROM (
      SELECT rowid AS seq, *, row_number() OVER (PARTITION BY bucket,model ORDER BY rowid DESC) AS n
      FROM outcomes WHERE recorded >= ? ${bucket ? "AND bucket = ?" : ""}
        AND NOT EXISTS (SELECT 1 FROM outcome_traits AS t, json_each(t.words) AS w
          WHERE t.outcome = outcomes.rowid AND w.value IN (SELECT value FROM json_each(?)))
    ) WHERE n <= 10 ORDER BY bucket,model`,
      )
      .all(Date.now() - 90 * day, ...(bucket ? [bucket] : []), JSON.stringify(explained)) as Row[];
  }
  const stats = () => summarize(recent());

  function lessons(harness: string) {
    const rows = db
      .prepare(
        `SELECT * FROM (SELECT t.*, o.success FROM outcome_traits AS t JOIN outcomes AS o ON o.rowid = t.outcome
          WHERE o.recorded >= ? AND substr(o.bucket, 1, ?) = ?
          ORDER BY t.outcome DESC LIMIT 500) ORDER BY outcome`,
      )
      .all(Date.now() - 90 * day, harness.length + 1, harness + "/");
    return learn(
      rows.map((row): Attempt => {
        const names: string[] = JSON.parse(String(row.signals));
        const words: string[] = JSON.parse(String(row.words));
        return {
          signals: signalNames.filter((s) => names.includes(s)),
          words: words.filter((w) => formWords.has(w)),
          steps: Number(row.steps),
          passed: row.success === 1,
        };
      }),
    );
  }

  // Reliable direct results for the same traits come first. Otherwise apply
  // what failures taught about the traits this task shares.
  function applyLessons(
    result: Recommendation,
    learned: ReturnType<typeof learn>,
    task: { signals: Signal[]; words: string[] },
    stats: Summary[],
    eligible: string[],
  ) {
    const steps = result.steps;
    if (!steps) return result;
    const direct = stats.find((s) => s.model === result.model);
    if (direct && direct.runs >= 3 && direct.rate >= 2 / 3) return result;
    const options = [result.model, ...eligible].map((model) => ({ model, steps: steps[model] ?? 0 }));
    const { model, uncertain, because } = learned.choose(task, options);
    if (!because.length) return result;
    const traits = because.join(" and ");
    const warning = uncertain
      ? " No eligible model has done well on these tasks, so check the answer carefully or split the task."
      : "";
    if (model === result.model) return uncertain ? { ...result, reason: result.reason + warning } : result;
    return {
      ...result,
      code: "LESSON" as const,
      model,
      alternatives: [result.model, ...result.alternatives.filter((key) => key !== model)],
      reason:
        "Lighter models failed checks on tasks with " + traits + ". " + model + " is more likely to pass." + warning,
    };
  }

  function suggest(result: Recommendation, text: string, ratings: readonly Rating[] = []) {
    const bucket = result.feedbackBucket;
    if (!bucket || result.code === "FEEDBACK") return result;
    const eligible = result.alternatives.filter((model) => preferenceAllowed(bucket, model, ratings));
    const signals = signalsFor(text);
    const words = wordsFor(text);
    const learned = lessons(bucket.split("/")[0]!);
    const history = recent(groupFor(bucket, text, signals), learned.discovered);
    const covered = learned.discovered.some((word) => words.includes(word));
    // Group averages never retry the model they moved away from. Lessons do.
    return signals.length || covered
      ? applyLessons(result, learned, { signals, words }, covered ? [] : summarize(history), eligible)
      : rerank(result, history, eligible);
  }

  // Keeps known traits, words from the fixed list and tier steps, never the task text.
  function issue(
    task: { bucket: string; text: string; steps?: Record<string, number> },
    models: string[],
  ) {
    const ticket = randomBytes(16).toString("hex");
    const signals = signalsFor(task.text);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT INTO outcome_pending (ticket, bucket, models, created) VALUES (?,?,?,?)").run(
        ticket,
        groupFor(task.bucket, task.text, signals),
        JSON.stringify(models),
        Date.now(),
      );
      if (task.steps)
        db.prepare("INSERT INTO pending_traits VALUES (?,?)").run(
          ticket,
          JSON.stringify({ signals, words: wordsFor(task.text), steps: task.steps }),
        );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return ticket;
  }

  function record(input: unknown) {
    const r = report.parse(input);
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = db
        .prepare(
          `SELECT bucket, models, context FROM outcome_pending LEFT JOIN pending_traits USING (ticket)
            WHERE ticket = ? AND created >= ?`,
        )
        .get(r.ticket, Date.now() - 7 * day);
      if (
        !row ||
        !String(row.bucket).startsWith(r.harness + "/") ||
        !JSON.parse(String(row.models)).includes(r.model)
      )
        throw new TicketError("Unknown, expired or mismatched outcome ticket");
      const outcome =
        r.status !== "completed"
          ? "ignored"
          : r.checks.failed
            ? "fail"
            : r.checks.passed
              ? "pass"
              : "ignored";
      if (r.status === "completed" && outcome !== "ignored") {
        const context = row.context === null ? undefined : JSON.parse(String(row.context));
        const { lastInsertRowid } = db.prepare(
          `INSERT INTO outcomes (bucket, model, success, retries, totalTokens, toolCalls, recorded)
            VALUES (?,?,?,?,?,?,?)`,
        ).run(
          row.bucket!,
          r.model,
          Number(outcome === "pass"),
          r.retries ?? null,
          r.totalTokens ?? null,
          r.toolCalls ?? null,
          Date.now(),
        );
        if (context)
          db.prepare("INSERT INTO outcome_traits VALUES (?,?,?,?)").run(
            lastInsertRowid,
            JSON.stringify(context.signals),
            JSON.stringify(context.words ?? []),
            context.steps[r.model],
          );
      }
      db.prepare("DELETE FROM outcome_pending WHERE ticket = ?").run(r.ticket);
      db.exec("COMMIT");
      return { outcome };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return { stats, suggest, issue, record, lessons: (harness: string) => lessons(harness).list() };
}
