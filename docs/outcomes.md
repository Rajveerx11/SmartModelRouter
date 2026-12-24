# Connect automatic outcome learning

A harness can ask Smart Model Router for a suggestion before a task, then send the result of an independent check when the task finishes. No manual rating is needed. The router changes future suggestions. You still control submissions, tool permissions and model access.

## Install once for your user

With Node.js 22.13+ and `$HOME/.local/bin` on your PATH, install the [latest release](https://github.com/Rajveerx11/SmartModelRouter/releases/latest). Version 0.2.0 used the package name `smart-model-router`, so remove it first if you have it. Your history stays in place.

```sh
npm uninstall --global --prefix "$HOME/.local" smart-model-router
npm install --global --prefix "$HOME/.local" --ignore-scripts https://github.com/Rajveerx11/SmartModelRouter/releases/download/v0.3.0/rajveerx11-smart-model-router-0.3.0.tgz
smr doctor
smr demo outcomes
```

To install your own checkout instead, run `npm ci`, then `npm pack`, and pass the resulting `.tgz` file to `npm install`.

The demo checks numeric sorting in two simulated catalogs and discards its history. Run `smr outcomes` to see your personal history from any directory.

## Verify a task in a picker

| Harness | Start | When it checks |
| --- | --- | --- |
| Codex | `smr codex --verify` | After the selected turn completes, using the final answer only |
| Claude Code | `smr claude --verify` | After a confirmed, text-only native run with a single matching model and a normal end of turn |
| Pi | `smr pi` then `/smart --verify <task>` | At final settlement in the same session, after tool turns and retries |

Try `Sort warehouse bin numbers 42, 7, 16, 9. Return only a JSON array.` Enter `[7,9,16,42]` as the expected JSON. The reference stays with the checker. JSON object key order and whitespace are ignored. Array order, types and extra fields matter. Use `text:CONFIRMED` for exact text with outer whitespace trimmed. Enter an empty reference to cancel. Open-ended work without a reliable check is better suited to `--feedback`.

The picker prints **Verification pass**, **fail** or **ignored**. It records a single result and never asks for a rating. An incorrect completed answer counts as a failure. Missing answers, unconfirmed models, interruptions and checker errors do not count. The picker still requires model confirmation and uses the existing subscription. Live runs can consume quota. Claude uses `claude -p` with built-in tools disabled, safe mode, strict MCP configuration and no session persistence. Its ordinary advisor stays manual. Pi retains the active session and its permissions.

### Use a reusable checker

The [inventory example](../examples/check-inventory.mjs) calculates the expected totals directly from the movements. For a trusted checkout, run this from the project root.

```sh
SMR_VERIFIER="$PWD/examples/check-inventory.mjs" smr codex --verify
```

Try this exact task and choose an included model.

```text
Calculate closing inventory by SKU. Return only JSON. Movements: [["TEE",84],["CAP",42],["TEE",-23],["CAP",-14],["CAP",8],["TEE",-5]]
```

Type `verify` to allow the displayed checker, then confirm submission. It expects 56 tees and 36 caps. Use the same environment variable with `smr claude --verify` or `smr pi` and the Pi verification command.

For another workflow, set `SMR_VERIFIER` to an absolute path to a trusted executable outside the agent's writable workspace. It runs as your user with the current directory and inherited PATH. It receives one JSON object containing `task` and `output` on stdin and must exit zero with just `{"passed":3,"failed":0}` or equivalent nonnegative counts on stdout. Report failing assertions as counts. Use zero checks for unrelated tasks and a nonzero exit for infrastructure failures. The timeout is 30 seconds and output is capped at 16 KiB per stream. Only approve a checker you trust with the full task and answer. Never execute commands supplied in model output.

## Connect a harness in any language

1. Send one [v1 request](../examples/gpt.json) to `smr route` on stdin. Use a stable harness ID, the current model catalog and the real task. The harness supplies trusted capability levels and access details. Only included subscription models are eligible.
2. Read `{result, ticket}` from stdout. Handle clarification, abstention and review before execution. A null ticket means skip learning. For a recommendation, let the user choose from `result.model` and `result.alternatives`. Recheck access and permissions before sending once.
3. Keep the ticket outside the model context. When the task finishes, have a trusted test runner or validator send one JSON report to `smr outcome` on stdin. Use the **actual** offered model key. Never infer a pass from a completed turn, model text or an unrelated green test suite.

Example report with optional usage counts, replacing the ticket with the one returned by the router.

```json
{
  "ticket": "0123456789abcdef0123456789abcdef",
  "harness": "codex",
  "model": "openai-codex/gpt-6-luna",
  "status": "completed",
  "checks": { "passed": 12, "failed": 0 },
  "retries": 0,
  "toolCalls": 4,
  "totalTokens": 1350
}
```

A failed check makes the task a failure. One or more passes with no failures make it a success. Zero checks are ignored. For cancellation, an outage, a timeout or unverifiable work, send just the ticket, harness, model and status (`cancelled`, `error`, `timeout` or `unverified`). A rerouted task should be marked unverified against the original selection. Omit unknown metrics. The CLI returns `{"outcome":"pass"}`, `fail` or `ignored` in the same format. Invalid input or a stale ticket exits with code 1. Never rerun a task to fix a recording error.

Each ticket can be used once within seven days. The router checks the harness and offered model IDs. It relies on the local host to report checks honestly. Do not give untrusted tools access to the history or the ticket.

## Connect JavaScript or TypeScript

Install the same release in the host project with `npm install --ignore-scripts` and the URL above. Implement these callbacks using the host's picker, submission API and independent checks.

```js
import { openLearner } from "@rajveerx11/smart-model-router/learning";

export async function runTask(request, host) {
  const learner = openLearner();
  try {
    return await learner.run(request, {
      choose: models => host.pick(models),       // Return undefined to cancel.
      refresh: () => host.snapshot(request),     // Same request ID, fresh access.
      execute: model => host.submitOnce(model),  // Return { model, output }.
      async verify(output) {
        const checks = await host.runChecks(output);
        return { status: "completed", checks };  // { passed, failed }
      },
    });
  } finally {
    learner.close();
  }
}
```

The helper skips execution without a ticket, on cancellation or when the refreshed request changes. It preserves completed output if verification fails and never retries. Hosts that already manage execution can call `learner.route(request)` and `learner.record(report)` separately.

## Verify through a completion hook

If your host has a known answer, replace the `smr outcome` step with `smr verify`. Supply a saved reference from your host and the actual completed answer as separate strings. Never let the model choose its reference, ticket, model ID or status.

```json
{
  "ticket": "0123456789abcdef0123456789abcdef",
  "harness": "codex",
  "model": "openai-codex/gpt-6-luna",
  "status": "completed",
  "reference": "[7,9,16,42]",
  "output": "[7, 9, 16, 42]"
}
```

This command only compares data. It cannot start an external checker. TypeScript hosts can call `await learner.verify(report)` or use `referenceCheck(reference)` as the `verify` callback for a string response. For cancelled or unverified runs, keep using `smr outcome`.

## Manual ticket handoff

Use `smr codex --outcomes`, `smr claude --outcomes` or `/smart --outcomes <task>` in the Pi extension. These read the same local history and display an **Outcome hook** with the ticket for the host integration. Codex supplies the selected model and available token count after completion. Pi issues the ticket at handoff. Claude Code stays manual, so supply the alias actually used, such as `anthropic/sonnet`. Wait for the real result before recording. These flags alone do not install test hooks. Use the structured API for automation instead of scraping terminal or model text.

## What changes a suggestion

Verified results change suggestions in two ways, depending on the task.

### Lessons from tricky tasks

Some short tasks are harder than they look. The router recognizes eleven traits from the wording alone — exceptions, tie-breaks, ordering, per-item rules, puzzles, letters, exact lengths, negation, arithmetic, dates and casual framing.

- A failed check raises the estimated difficulty of every trait in the task. A pass lowers it. Surprising results count for more, so blame settles on the trait that explains the failures.
- When a lighter model looks likely to fail, the next tier up is suggested with the code `LESSON`. One failure is rarely enough. Two in a row usually are. The lesson applies to new wording and new kinds of tasks with the same trait.
- Passing on a stronger model slowly weakens a lesson. The lighter model is then suggested again now and then, which lets the router drop a lesson that was wrong or is no longer true.
- If plain tasks also fail their checks, the checker may be unreliable, so single failures count for less.
- A lesson can only move a suggestion up from the tier the rules chose. It never removes a review or offers an ineligible model.

`smr lessons codex` lists each trait with its difficulty and failure count. Use your own harness ID in place of `codex`.

### Weaknesses nobody listed

The router also looks for causes on its own.

- **New words.** When tasks without a known trait keep failing, it compares the failures against a [fixed list of words](../src/signals.ts) about the form of the work, such as formats, operations and languages. A word becomes a lesson after at least three failures, once chance is an unlikely explanation. It needs at least ten results without that word to compare against.
- **Pairs.** Each pair of traits has its own lesson. Two traits that are fine apart and fail together do not hold back tasks with just one of them.

Matching words are stored with each result and can include the name of a language you translate into. Topics, names and all other words are never stored. The router cannot learn from a cause outside the traits and this list. It does not rewrite its review rules or retrain a model.

### Results from plain tasks

Tasks with no known trait or learned word compare models by task group.

- Each model needs a history in the same harness and task group. The router uses the last ten verified tasks per model within 90 days. It separates email from summaries, and groups by difficulty, tools and context size.
- After at least three results for the default, an alternative with three or more results, at least two-thirds passing and a 25 percentage point lead can move up. If the default passes at most one-third, an eligible alternative with no history or at least half passing can also be suggested.
- With at least three successes each and no drop in pass rate, a 20% improvement can break a tie. The first differing comparable average wins priority in this order — retries, tokens, then tool calls. Missing data never counts as zero.
- After eight results on other models, the default is suggested once more. This gives an unlucky or improved model another chance.

For both kinds of task

- Access and risk rules always apply. Manual rating adjustments take priority. Sensitive, review-required, image and unclassified tasks skip learning. Personal outcome learning is disabled in team mode. Choose either `--verify` or `--outcomes` separately from `--feedback` and `--learn`.

The local SQLite store holds model IDs, task groups, trait names, listed words, tier steps, timestamps, outcomes and optional counters. It omits prompts and answers. Projects and accounts under the same OS user share history within a harness. Set a separate `XDG_STATE_HOME` for both commands to isolate a workspace. The default location is `~/.local/state/smart-model-router/feedback.sqlite`. Running `smr feedback reset --confirm` clears all local ratings, choices, outcomes and pending tickets in that store.

## When something goes wrong

Run `smr doctor` to check the mode, the history file and which CLIs are installed. It contacts no service.

`route`, `outcome`, `outcomes`, `verify` and `lessons` report errors on stderr as JSON with exit code 1. The input is never repeated.

| `code` | Meaning |
| --- | --- |
| `INVALID_INPUT` | The JSON does not match the expected format. |
| `TICKET` | The ticket is unknown, used, expired or does not match the harness and model. |
| `TEAM_MODE` | Personal learning is off in team mode. |
| `HISTORY_DAMAGED` | Run `smr feedback reset --confirm`. The damaged file is kept beside the new one. |
| `HISTORY_NEWER` | A newer version wrote the file. Update `smr`. |
| `HISTORY_UNAVAILABLE` | The file is busy, unreadable or cannot be written. |

History problems do not stop `smr route`. It answers from the rules with a null ticket and exit code 0. TypeScript hosts can import `HistoryError`, `TicketError` and `TeamModeError` from `@rajveerx11/smart-model-router/learning`.
