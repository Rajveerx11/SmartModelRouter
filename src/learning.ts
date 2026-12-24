import { referenceCheck } from "./verification.js";
export { referenceCheck };
import { identifier, request } from "./contract.js";
import { HistoryError, openHistory } from "./history.js";
import { TicketError } from "./outcomes.js";
import { recommend, type Request } from "./router.js";
import type { Evidence, OutcomeReport } from "./outcomes.js";
export type { Evidence, OutcomeReport };
export { HistoryError, TicketError };
export class TeamModeError extends Error {}

function personal() {
  if (process.env.SMR_MANAGED_CONFIG !== undefined || process.env.SMR_TEAM_CONFIG !== undefined)
    throw new TeamModeError("Personal outcome learning is disabled in team mode");
}

export function openLearner(root?: string) {
  personal();
  const history = openHistory(root);
  const store = history.outcomes;

  function route(input: Request) {
    personal();
    const req = request.parse(input);
    const ratings = history.ratings();
    const base = recommend(req, ratings);
    const result = base.decision === "recommend" ? store.suggest(base, req.task.text, ratings) : base;
    const ticket =
      result.decision === "recommend" && result.feedbackBucket
        ? store.issue({ bucket: result.feedbackBucket, text: req.task.text, steps: result.steps }, [
            result.model,
            ...result.alternatives,
          ])
        : null;
    return { result, ticket };
  }

  function record(report: OutcomeReport) {
    personal();
    return store.record(report);
  }

  // Language-neutral hosts hold the reference outside the model context.
  async function verify(
    input: Omit<Extract<OutcomeReport, { status: "completed" }>, "checks"> & {
      reference: string;
      output: string;
    },
  ) {
    personal();
    const { reference, output, ...report } = input;
    if (report.status !== "completed" || typeof output !== "string" || "checks" in report)
      throw new Error("Invalid verification input");
    const evidence = await referenceCheck(reference)(output);
    if (evidence.status !== "completed") {
      const { ticket, harness, model } = report;
      return record({ ticket, harness, model, ...evidence });
    }
    return record({ ...report, ...evidence });
  }

  // Bind the model before the host runs it. The host owns execution,
  // independent checks and approvals. Never retry a failed submission.
  async function run<T>(
    input: Request,
    hooks: {
      choose: (models: readonly string[]) => Promise<string | undefined>;
      refresh?: () => Promise<Request>;
      execute: (model: string) => Promise<{ model: string; output: T }>;
      verify: (output: T) => Promise<Evidence>;
    },
  ) {
    const initial = request.parse(input);
    const { result, ticket } = route(initial);
    if (!ticket || result.decision !== "recommend") return { result, outcome: "ignored" };
    const harness = initial.harness;
    const models = [result.model, ...result.alternatives];
    const discard = () => record({ ticket, harness, model: result.model, status: "unverified" });
    let selected: string | undefined;
    let actual: { model: string; output: T };
    try {
      selected = await hooks.choose([...models]);
      if (selected === undefined) return { result, ...discard() };
      if (!models.includes(selected)) throw new Error("Model was not offered");
      const current = request.parse(hooks.refresh ? await hooks.refresh() : input);
      if (JSON.stringify(initial) !== JSON.stringify(current)) throw new Error("Stale model selection");
      personal();
      actual = await hooks.execute(selected);
    } catch (error) {
      try {
        discard();
      } catch {
        /* preserve the host error */
      }
      throw error;
    }
    try {
      if (actual.model !== selected) return { result, output: actual.output, ...discard() };
      const evidence = await hooks.verify(actual.output);
      return { result, output: actual.output, ...record({ ...evidence, ticket, harness, model: selected }) };
    } catch {
      // Returning an execution error here could cause a host to replay work.
      try {
        discard();
      } catch {
        /* an unused ticket will expire */
      }
      return {
        result,
        output: actual.output,
        outcome: "ignored",
        warning: "Verification or recording failed. Task already ran.",
      };
    }
  }

  return {
    route,
    record,
    verify,
    run,
    stats() {
      personal();
      return store.stats();
    },
    lessons(harness: string) {
      personal();
      return store.lessons(identifier.parse(harness));
    },
    close: history.close,
  };
}
