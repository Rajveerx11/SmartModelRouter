# Using the model pickers

Follow the [quick start](../README.md#quick-start) first. Run the commands below from the repository root. For the optional global `smr` command, see [installation](outcomes.md#install-once-for-your-user).

Each picker uses its own CLI's sign-in. When asked about plan coverage, list only the IDs or aliases you know are included without extra charges. In Codex and Pi, type `included` only if that applies to every model shown. Press Enter to cancel if unsure. You confirm coverage for one request at a time.

## Codex

```sh
npm run codex -- --check
npm run codex
```

The first command checks subscription status and lists recognized models and tool access without sending a prompt. The second opens the picker. Enter a task, select a model by number, then read the permission summary. Type `send` to submit once or press Enter to cancel.

The picker opens a fresh, ephemeral thread in the current directory and closes after one task. It checks model availability, account, policy, and tools again before sending. It accepts read-only and workspace-write sessions, declines requests for extra permissions, and requires existing write access for file creation.

For a task that needs current information, run `npm run codex -- --search`. Live search must also be allowed by the host. Cached search alone is insufficient.

## Claude Code

```sh
npm run claude -- --check
npm run claude
```

The first command checks first-party sign-in without sending a prompt. In the picker, supply the included aliases from Claude Code's `/model` list and the tools available to them. Apply the suggested `/model` command in Claude Code and submit the task there.

For a text-only task with a known answer, `npm run claude -- --verify` can submit one confirmed request through the native CLI with tools disabled. See [verification](outcomes.md#verify-a-task-in-a-picker).

## Pi

Run `npm run pi`, then enter the following in Pi.

```text
/smart Draft a friendly meeting reminder
```

Choose **Select model only** to change the active model without submitting the task. **Switch and send once** includes the current conversation and uses Pi's active permissions and tools. The change stays in the session and may be restored on resume. Global defaults stay unchanged. Use `/smart` again for a new recommendation or the ordinary prompt to keep using the selected model.

The picker checks Pi's stored subscription OAuth login, first-party Codex endpoint, scoped models, context usage, and active tools. It recognizes `web_search` and `write` by name. The picker cannot see remaining quota or reliably detect an account switch. Start a fresh Pi session after changing accounts.

## Limits and cancellation

- The Pi and Codex pickers recognize [reviewed model IDs](../src/live.ts). Other IDs stay out of the list. Codex and Claude Code cap context estimates at 64k tokens and reserve 16k for instructions and output. Pi uses the context reported by the session.
- Enter text only. Use the native client for attachments and for tasks flagged for review. English routing rules can miss risks. Check the permissions yourself.
- A stale selection, unavailable tool, or expired confirmation stops the picker. An interrupted submission may already have performed work. Check the workspace and host before starting again. The router does not replay a submission. The native client may have its own retries, logs, and history.

## Rate an answer

Personal learning is opt-in and unavailable in team mode. Try `npm run demo:feedback` for a simulation that discards its data.

| Tool | Start | After the task finishes |
| --- | --- | --- |
| Codex | `npm run codex -- --feedback` | Enter `pass` or `fail` for the model you chose. Press Enter to skip. |
| Claude Code | `npm run claude -- --feedback` | Run `npm run feedback -- rate ID pass sonnet` with the printed ID, your verdict, and the alias you used. |
| Pi | `/smart --feedback Draft a meeting reminder` | After **Switch and send once**, run `npm run feedback -- rate ID fail` with the printed ID and your verdict. |

Run the rating commands from the repository root. Handoff IDs work once and expire after seven days.

The router considers up to ten ratings per model from the last 90 days, grouped by tool, task family, difficulty, tool requirements, and context size. A model with at least three ratings and a pass rate of one-third or less can lose its place. The router first looks for an eligible alternative with at least three ratings and a pass rate of two-thirds or better. Otherwise, it can try an unrated model or one with at least half passing. See the [feedback tests](../test/feedback.test.js).

Sensitive, review-required, image, and unclassified tasks skip learning. For a task with a reliable success criterion, use [an independent check](outcomes.md) instead.

## Remember Codex choices

With `npm run codex -- --learn`, choosing Sol over Luna on three consecutive completed email tasks can move Sol to the top for similar emails. Summaries have a separate history. A completed choice records preference without judging answer quality.

Choosing the default again clears the preference. It also expires after 30 days without a new override. Accepting a learned suggestion does not extend its lifetime. Add `--feedback` to rate answers as well. Quality ratings take precedence.

## Local history

The SQLite file lives at `$XDG_STATE_HOME/smart-model-router/feedback.sqlite`, defaulting to `~/.local/state/smart-model-router/feedback.sqlite`. Projects and accounts under the same OS user share history within each tool. To isolate a project, set a separate `XDG_STATE_HOME` for all related commands.

The database keeps task groups, trait names, listed words, model IDs, timestamps, ratings, choice counts, pending tickets, and verified outcomes with optional usage counters. It excludes prompts, answers, and account identifiers. Expired entries are pruned when the store opens.

- `npm run feedback -- stats` shows recent ratings and preferences.
- `node dist/cli.js outcomes` shows verified outcomes and usage averages after a build.
- `npm run feedback -- reset --confirm` **deletes all ratings, preferences, outcomes, and pending tickets** in this store.
- Omit `--feedback`, `--learn`, `--verify`, and `--outcomes` to skip personal history.

## Recorded checks

On 19 December 2026, the personal Pi 1.10.0 and Codex 0.178.0 pickers reached GPT-6 Luna. A separate Codex run completed a web search on GPT-6.1 Sol. The picker blocked the same task without live search. Claude Code 2.1.346 returned a Sonnet handoff, and a separate native Sonnet request succeeded.

With synthetic business data, the verification hooks recorded three passes and one failure. Codex passed invoice extraction and inventory reconciliation. Pi passed bin sorting and missed two orders requiring shipping labels. An earlier Pi run was ignored before a system-message handling fix. Claude Code hit a usage limit and received no score in that exercise.

These checks apply to the personal pickers. See the [managed workers](../README.md#teams), [adapter tests](../test/live.test.js), [transport tests](../test/transport.test.js), and [pilot scenarios](../SCENARIOS.md) for separate coverage.
