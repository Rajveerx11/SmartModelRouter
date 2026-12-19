import { z } from "zod";
import { MissingExecutionEvidence } from "./execution.js";
import { check } from "./live.js";

const count = z.int().nonnegative();
const tokens = z
  .object({
    inputTokens: count,
    outputTokens: z.int().positive(),
    totalTokens: z.int().positive(),
  })
  .refine((t) => t.inputTokens + t.outputTokens === t.totalTokens);
const completion = z.object({
  responseId: z.string().min(1),
  usage: tokens,
});
const update = z.object({ tokenUsage: z.object({ last: tokens, total: tokens }) });
const diagnostic = z.object({
  target: z.literal("codex_core::session"),
  level: z.literal("INFO"),
  fields: z.object({ message: z.string() }),
  spans: z.array(
    z.object({
      name: z.string(),
      "thread.id": z.string().optional(),
      "turn.id": z.string().optional(),
      model: z.string().optional(),
    }),
  ),
});
const report = z.object({
  threadUsage: z.object({
    threadId: z.string(),
    groups: z.tuple([
      z.object({
        model: z.string(),
        speed: z.enum(["standard", "default"]).nullable(),
        outputTokens: z.int().positive(),
        totalTokens: z.int().positive(),
      }),
    ]),
  }),
});

type Totals = z.infer<typeof tokens>;
function same(a: Totals, b: Totals) {
  return (
    a.inputTokens === b.inputTokens && a.outputTokens === b.outputTokens && a.totalTokens === b.totalTokens
  );
}

// Confined to one worker process and one turn. Do not retain logs or response bodies.
export class CodexAttribution {
  private reportedTurn?: string;
  private response?: Totals;
  private totals?: Totals;

  constructor(
    private threadId: string,
    private model: string,
  ) {}

  // Codex emits this specific event when its upstream OpenAI-Model header matches.
  // The turn span's model alone is just the request, never proof of execution.
  diagnostic(value: unknown) {
    const parsed = diagnostic.parse(value);
    const turns = parsed.spans.filter((s) => s.name === "turn");
    const turn = turns[0];
    check(
      parsed.fields.message === "server reported model " + this.model + " (matches requested model)" &&
        turns.length === 1 &&
        turn?.["thread.id"] === this.threadId &&
        turn.model === this.model &&
        turn["turn.id"] &&
        (!this.reportedTurn || this.reportedTurn === turn["turn.id"]),
      "Model report mismatch",
    );
    this.reportedTurn = turn["turn.id"];
  }

  // The caller has checked the thread and turn IDs of each notification.
  record(method: string, params: unknown) {
    if (method === "rawResponse/completed") {
      check(!this.response, "Multiple upstream responses");
      this.response = completion.parse(params).usage;
    } else if (method === "thread/tokenUsage/updated") {
      const { last, total } = update.parse(params).tokenUsage;
      check(same(last, total) && (!this.totals || same(this.totals, total)), "Ambiguous turn usage");
      this.totals = total;
    }
  }

  verify(value: unknown, turnId: string) {
    check(!this.reportedTurn || this.reportedTurn === turnId, "Wrong model report turn");
    const complete = this.response && this.totals && same(this.response, this.totals);
    check(!this.response || !this.totals || complete, "Conflicting response usage");
    if (pendingUsage.safeParse(value).success) {
      // An exact server model match cannot establish the billing group or speed.
      throw new MissingExecutionEvidence(
        complete && this.reportedTurn === turnId ? "THREAD_USAGE_UNAVAILABLE" : "MODEL_ATTRIBUTION_UNAVAILABLE",
      );
    }
    // Never substitute other evidence for a malformed or conflicting billing report.
    const { threadUsage } = report.parse(value);
    const [group] = threadUsage.groups;
    check(
      threadUsage.threadId === this.threadId &&
        group.model === this.model &&
        group.totalTokens >= group.outputTokens,
      "Unconfirmed model",
    );
    const observed = this.response ?? this.totals;
    check(
      !observed ||
        (group.outputTokens === observed.outputTokens && group.totalTokens === observed.totalTokens),
      "Conflicting thread usage",
    );
  }
}

export const pendingUsage = z.object({ threadUsage: z.null() });
