import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { identifier, modelKey } from "./contract.js";
import { choiceBucket, preferenceAllowed, type Rating } from "./feedback.js";
import { learn, type Attempt } from "./lessons.js";
import type { recommend } from "./router.js";
import { signalNames, signalsFor, type Signal } from "./signals.js";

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

type Row = {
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
function rerank(result: Recommendation, stats: Summary[], eligible: string[]): Recommendation {
  if (result.code === "FEEDBACK") return result;
  const current = stats.find((s) => s.model === result.model);
  if (!current || current.runs < 3) return result;
  const candidates = eligible
    .map((key) => stats.find((s) => s.model === key))
    .filter((s): s is Summary => !!s && !!replacement(current, s))
    .sort((a, b) => b.rate - a.rate);
  const proven = candidates[0];
  // Keep a promising new choice in place while it accumulates evidence.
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
  // Stores created before lessons existed keep their history.
  for (const [table, column] of [
    ["outcome_pending", "context TEXT"],
    ["outcomes", "signals TEXT"],
    ["outcomes", "steps INTEGER"],
  ] as const)
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column.split(" ")[0]!))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`);
  db.prepare("DELETE FROM outcome_pending WHERE created < ?").run(Date.now() - 7 * day);
  db.prepare("DELETE FROM outcomes WHERE recorded < ?").run(Date.now() - 90 * day);

  function stats(bucket?: string) {
    const rows = db
      .prepare(
        `SELECT * FROM (
      SELECT *, row_number() OVER (PARTITION BY bucket,model ORDER BY rowid DESC) AS n
      FROM outcomes WHERE recorded >= ? ${bucket ? "AND bucket = ?" : ""}
    ) WHERE n <= 10 ORDER BY bucket,model`,
      )
      .all(Date.now() - 90 * day, ...(bucket ? [bucket] : []));
    return summarize(rows as Row[]);
  }

  function lessons(harness: string) {
    const rows = db
      .prepare(
        `SELECT signals, steps, success FROM (SELECT rowid AS seq, * FROM outcomes
          WHERE signals IS NOT NULL AND recorded >= ? AND substr(bucket, 1, ?) = ?
          ORDER BY rowid DESC LIMIT 500) ORDER BY seq`,
      )
      .all(Date.now() - 90 * day, harness.length + 1, harness + "/");
    return learn(
      rows.map((row): Attempt => {
        const names: string[] = JSON.parse(String(row.signals));
        return {
          signals: signalNames.filter((s) => names.includes(s)),
          steps: Number(row.steps),
          passed: row.success === 1,
        };
      }),
    );
  }

  // Reliable direct results for the same kind of task come first. Otherwise apply
  // what failures taught about the traits this task shares.
  function applyLessons(result: Recommendation, signals: Signal[], stats: Summary[], eligible: string[]) {
    const steps = result.steps;
    if (!steps || result.code === "FEEDBACK") return result;
    const direct = stats.find((s) => s.model === result.model);
    if (direct && direct.runs >= 3 && direct.rate >= 2 / 3) return result;
    const options = [result.model, ...eligible].map((model) => ({ model, steps: steps[model] ?? 0 }));
    const { model, uncertain, because } = lessons(result.feedbackBucket!.split("/")[0]!).choose(signals, options);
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
    if (!bucket) return result;
    const eligible = result.alternatives.filter((model) => preferenceAllowed(bucket, model, ratings));
    const signals = signalsFor(text);
    const history = stats(groupFor(bucket, text, signals));
    // Group averages never retry the model they moved away from. Lessons do.
    return signals.length
      ? applyLessons(result, signals, history, eligible)
      : rerank(result, history, eligible);
  }

  // Keeps the names of known traits and tier steps, never the task text.
  function issue(
    task: { bucket: string; text: string; steps?: Record<string, number> },
    models: string[],
  ) {
    const ticket = randomBytes(16).toString("hex");
    const signals = signalsFor(task.text);
    db.prepare(
      "INSERT INTO outcome_pending (ticket, bucket, models, created, context) VALUES (?,?,?,?,?)",
    ).run(
      ticket,
      groupFor(task.bucket, task.text, signals),
      JSON.stringify(models),
      Date.now(),
      task.steps ? JSON.stringify({ signals, steps: task.steps }) : null,
    );
    return ticket;
  }

  function record(input: unknown) {
    const r = report.parse(input);
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = db
        .prepare("SELECT bucket,models,context FROM outcome_pending WHERE ticket = ? AND created >= ?")
        .get(r.ticket, Date.now() - 7 * day);
      if (
        !row ||
        !String(row.bucket).startsWith(r.harness + "/") ||
        !JSON.parse(String(row.models)).includes(r.model)
      )
        throw new Error("Unknown, expired or mismatched outcome ticket");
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
        db.prepare(
          `INSERT INTO outcomes (bucket, model, success, retries, totalTokens, toolCalls, recorded, signals, steps)
            VALUES (?,?,?,?,?,?,?,?,?)`,
        ).run(
          row.bucket!,
          r.model,
          Number(outcome === "pass"),
          r.retries ?? null,
          r.totalTokens ?? null,
          r.toolCalls ?? null,
          Date.now(),
          context ? JSON.stringify(context.signals) : null,
          context?.steps[r.model] ?? null,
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
