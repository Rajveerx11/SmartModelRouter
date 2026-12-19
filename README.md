# Smart Model Router

Smart mode recommends a model locally and waits for your choice. The pilot connects to Pi and Codex. Claude Code offers a manual handoff and opt-in text verification. [Local feedback](#local-feedback) can adapt later suggestions to your ratings. [Phase 3](benchmark/README.md) measures routing decisions, user choices and answer quality separately.

[Contribute](CONTRIBUTING.md) · [MIT license](LICENSE) · [Roadmap](PLAN.md)

## Evaluation results

![Terminal screenshot showing 141 passing tests, offline routing checks in GPT and Claude catalogs, and the nine recorded Codex outcomes](docs/evaluation.png)

**Reproduce the checks** with Node.js 22.13+ and the OpenSSL 3+ CLI for temporary test certificates.

```sh
npm ci
npm run --silent verify
```

The command runs the tests and both routing suites locally. The lower table displays [recorded results](results/practical-summary.json) from nine Codex calls on 19 December 2026. Verification consumes no model quota.

| Check | Result | What it measures |
| --- | --- | --- |
| [Development](results/routing.md) | 60/60 | Expected tier, clarification or abstention and risk label |
| [Workplace](results/work.md) | 32/32 | Routing, review flags and required tools across four job categories |
| [Read-only restrictions](results/issues-rules-9.json) | 500/500 edits blocked | Recognition of edit instructions paired with public SWE-bench issues |
| [Live answer checks](benchmark/practical.mjs) | 3/3 Smart picks passed | Campaign profitability, inventory replay and constrained staffing |

Both simulated catalogs use the same 92 project-defined cases. These are regression checks. No SWE-bench issues were solved. Each live model got one attempt per task. Sol also passed all three, so the trial leaves open when Astra is worth using.

See the [evaluation guide](benchmark/README.md) for baselines, failure cases and opt-in live commands. Try `npm run benchmark:choices -- gpt` or `npm run benchmark:choices -- claude` to compare your choices before and after seeing recommendations.

## Start here

Use Node.js 22.13+ and the host's own sign-in. Run `npm ci` once in the project. Pick one command.

| Command | What it does |
| --- | --- |
| `npm run pi` | Start Pi with the project extension. Enter `/smart Draft a friendly meeting reminder` inside Pi. |
| `npm run codex` | Open the interactive picker for one new Codex task. |
| `npm run codex -- --search` | Enable live web search for this Codex run, subject to host policy. |
| `npm run claude` | Check Claude Code sign-in, then suggest a native `/model` command. |
| `npm run codex -- --check` or `npm run claude -- --check` | Check account metadata without sending a model prompt. |

**First run.** Pi and Codex show the models that match the pilot profiles. Type `included` only if every listed ID is included in your plan without extra charges. Otherwise enter just the included IDs separated by spaces. Press Enter to cancel if unsure. The list alone cannot prove per-model pricing or access. This confirmation lasts for one request.

**Try a safe selection.** In Pi choose **Select model only**. In Codex press Enter at the final prompt. Both let you inspect the flow without sending the task. Choosing **Switch and send once** in Pi or typing `send` at the final Codex prompt uses your account and can run tools. The default picker saves no prompt or choice history. The host's own history, hooks and provider settings still apply.

## Managed execution pilot

Try `npm run demo:execution` or the installed `smr demo execution` to see a team task run once, a duplicate confirmation get blocked and revoked access stop a pending task. The demo uses real local HTTPS and a simulated catalog. It makes no model calls.

[Connect a trusted execution host](docs/execution.md) through the TypeScript API or `smr execution CONFIG`. The separate execution endpoint receives the task at preview time. It supports non-sensitive text only and requires an explicit project grant. Existing pickers keep their current behavior.

The [Claude Code worker](docs/provider.md) connects each employee certificate to a separate login. Administrators specify included model IDs, invalidate old offers when access changes and set how long SQLite keeps decision records. The [integration tests](test/managed-claude.test.js) simulate model replies. A separate [live pilot](docs/provider.md#live-pilot) verified cancellation, one confirmed Haiku 5.5 request and the saved audit events. The draft exceeded the requested word limit. A separate sorting test passed with matching per-model and overall output counts.

The [Codex worker](docs/codex-provider.md) checks ChatGPT subscription eligibility, an administrator-approved model list and per-thread usage. **Live compatibility is limited.** Codex CLI 0.177.4 and 0.178.0 returned token counts without a provider-confirmed model ID, so the worker withheld the answers. The [offline tests](test/managed-codex.test.js) exercise successful release with a matching usage report.

The [Pi worker](docs/pi-provider.md) uses a dedicated Pi subscription login and a single text-only request. It checks the provider’s actual model, response ID, token usage and final text before returning an answer. Pi 1.10.0 passed an isolated test with a simulated provider. Live compatibility remains unverified.

## Managed policy pilot

Run `npm run demo:managed` to try certificate-based team access on localhost. Compare a marketing employee and an engineer investigating the same problem, then watch a pending choice stop when access is revoked. The demo uses simulated models and temporary certificates.

[Connect a managed picker](docs/managed.md) with `SMR_MANAGED_CONFIG`. The policy service assigns the team and checks project access. Task analysis stays local. This pilot works inside the connected pickers and can be bypassed by clients outside them.

## Team policy pilot

Run `npm run demo:team` to see how the same task routes for marketing and engineering in two simulated catalogs. The [example policy](examples/team-policy.json) limits available models, restricts tools and requires review on selected projects.

To try the same policy with a connected account, run one of these checks from the project root. Neither sends a prompt.

```sh
SMR_TEAM_CONFIG=examples/team-marketing.json npm run codex -- --check
SMR_TEAM_CONFIG=examples/team-marketing.json npm run claude -- --check
```

Remove `-- --check` to open the picker. For Pi, run `SMR_TEAM_CONFIG=examples/team-marketing.json npm run pi` and enter `/smart`. The [marketing example](examples/team-marketing.json) limits GPT choices to Luna and Sol and Claude suggestions to Haiku and Sonnet. Access still depends on your plan.

Team mode stops for review, disables personal ratings and keeps capability-restricted projects in preview. Claude Code stays manual. See the [team guide](docs/team.md) for setup and enforcement limits.

## Automatic outcome learning

Run `npm run demo:outcomes` to see the router change its suggestion after three failed checks. The demo uses temporary history and simulated models.

Use `smr codex --verify`, `smr claude --verify` or `smr pi` followed by `/smart --verify <task>`. Supply an expected answer or a trusted local checker. Smart mode verifies the completed answer once and learns without asking for a rating. [See the setup and inventory example](docs/outcomes.md#verify-a-task-in-a-picker).

[Connect any harness](docs/outcomes.md) through the global `smr` command or the JavaScript API. Your harness runs its own tests or validator after each task. The router learns from those results and can use retries, tokens and tool calls to compare successful runs. You still choose the model. Installation alone does not monitor other apps.

## Learn from your choices

Run `npm run codex -- --learn` to remember choices without asking for ratings. Choose Sol over Luna on three completed email tasks in a row and Sol will appear first for similar email tasks. Summaries are tracked separately. You still confirm every submission.

The picker stores only the task group, default and chosen model IDs, count and time on this device. Choosing the default again clears that preference. Preferences expire after 30 days without a fresh override. Accepting a learned suggestion does not extend the expiry. Failed and cancelled turns do not count. A completed turn tells the router which model you chose, without rating its answer.

Add `--feedback` to rate answers too. Saved quality ratings take priority. The picker checks access, required tools, task difficulty and review rules before applying preferences. Choice learning is limited to personal Codex sessions. Pi and Claude Code still use manual ratings.

## Local feedback

Try `npm run demo:feedback` for a simulated example. Three failed writing tasks move the next suggestion from Luna to Sol. A translation still goes to Luna. The demo spends no quota and saves nothing.

Feedback is opt-in for each session or Pi command. You always choose the model.

| Host | Enable | Rate the completed result |
| --- | --- | --- |
| Codex | `npm run codex -- --feedback` | Enter `pass`, `fail` or press Enter to skip after a completed turn. An override rates the model you selected. |
| Claude Code | `npm run claude -- --feedback` | After using the suggested handoff, run `npm run feedback -- rate ID pass sonnet` in this project. Substitute the printed ID, outcome and alias you actually used. |
| Pi | `/smart --feedback Draft a meeting reminder` | After **Switch and send once** finishes, run `npm run feedback -- rate ID fail` in this project with the printed ID and your outcome. |

**How it learns.** The router uses up to ten ratings per model from the last 90 days. Ratings are grouped by harness, task family, task level, tool mode and context size. A default model needs at least three ratings with at most one-third passing before Smart looks for an alternative. It first prefers an eligible model with at least three ratings and at least two-thirds passing. Otherwise it can try an unrated model or one with at least half passing. The suggestion explains the change. These are pilot settings. A few ratings cannot establish which model is generally better.

Only models that already meet the task level, tools and access policy can move up the list. Sensitive, review-required, image and unclassified tasks skip feedback. Choosing a model, cancelling or leaving a rating blank never counts as a result. The [feedback tests](test/feedback.test.js) use synthetic ratings. The Codex results above predate feedback.

**Storage.** Ratings and one-use handoff IDs stay in `$XDG_STATE_HOME/smart-model-router/feedback.sqlite` or `~/.local/state/smart-model-router/feedback.sqlite`. Ratings contain the group, model ID, outcome and time. Pending handoffs include offered model IDs and expire after seven days. Expired rows are removed when the store opens. Prompts, responses and account identifiers stay out of this database. The same OS user shares ratings across projects and accounts within each harness.

- `npm run feedback -- stats` shows recent ratings and choice counts.
- `smr outcomes` shows recent verified outcomes and usage averages.
- `npm run feedback -- reset --confirm` clears local ratings, preferences, outcomes and pending IDs.
- Omit `--feedback`, `--learn`, `--verify` and `--outcomes` to use the default picker rules and skip local history.

## What each integration supports

- **Pi** uses the active session, including its existing conversation. A change stays in the session and may be restored on resume. It leaves global defaults alone. `/smart` starts a new routing decision each time. Use the ordinary Pi prompt for subsequent work on the selected model. The adapter checks stored subscription OAuth, the first-party Codex endpoint, Pi's scope, context use and active tools. It recognizes `web_search` and `write` by name. The subscription status does not expose remaining quota or account identity. If you change accounts, start a fresh session.
- **Codex** uses a private app-server process and an ephemeral thread. It checks ChatGPT sign-in, included usage, visible models, local policy and available tools. It rechecks before sending. The picker does not intercept an existing Codex session. The pilot accepts read-only or workspace-write threads, declines new approval requests and never increases file permissions. File creation requires an existing workspace-write setting. A missing or cached search setting does not count as live search. The picker closes after one task.
- **Claude Code** checks first-party sign-in. Enter the aliases shown as included in your own `/model` picker and the tools available to those aliases. The advisor prints the suggested command. Apply it and submit the task yourself inside Claude Code. Account sign-in alone cannot prove availability of individual aliases. With `--verify`, the picker asks for confirmation before passing the task to the signed-in native Claude Code client for one text-only run.

The Pi and Codex pilot has provisional profiles for GPT-6 Luna, GPT-6.1 Sol, GPT-6.2 Sol and GPT-6.3 Astra. Additional IDs remain excluded until reviewed. For Codex and Claude, the pilot caps estimated context at 64k tokens and reserves 16k for instructions and output. Pi uses the host-reported context. Only text is entered through these pickers. Use the native host for attachments.

**Failure behavior.** Invalid selections, expired prompts, unavailable tools and stale choices stop the request. Review-flagged tasks require the native host for execution. Risk detection uses English rules and can miss real risks. Always review permissions and the task. A failed or interrupted turn may already have done work. Check the workspace before starting again. The router never retries a sent task automatically. The host may perform its own retries.

**Live verification hooks, 19 December 2026.** On synthetic business data, Codex Luna passed overdue invoice extraction and Sol passed inventory reconciliation. Pi Luna passed bin sorting and missed two orders needing shipping labels. The hooks recorded three passes and one failure in temporary history. An earlier Pi run was ignored before a system-message handling fix. Claude Code hit its usage limit and produced no score. Its successful completion path was tested with simulated responses. These checks exercise the integrations and do not establish model rankings.

**Earlier verification.** Live checks with Pi 1.10.0 and Codex CLI 0.178.0 reached GPT-6 Luna. Codex with `--search` reported a completed web search on GPT-6.1 Sol. The same search requirement blocked submission when live search was unavailable. The Claude Code 2.1.346 advisor returned a Sonnet handoff and a separate native Sonnet request succeeded. These checks cover routing and submission only. One Pi response exceeded the requested word count. The automated suite simulates submission, errors and approval handling. See [adapter tests](test/live.test.js), [stdio tests](test/transport.test.js) and [pilot scenarios](SCENARIOS.md).

## Offline demo

```sh
npm run demo -- claude
```

Enter a task, then preview a choice by number or press Enter to cancel. If the demo asks for more detail, reply in the same session. Try `npm run demo -- gpt` with the same task.

| Example | Claude demo | GPT demo |
| --- | --- | --- |
| Draft an email to reschedule a meeting | Haiku | GPT-6 Luna |
| Gather information about competing brands for marketing ideas | Sonnet | GPT-6.1 Sol |
| Gather trending AI news and create an HTML file | Sonnet | GPT-6.1 Sol |
| Implement a login feature | Sonnet | GPT-6.1 Sol |
| Investigate a deadlock under load | Opus | GPT-6.3 Astra |

The [Claude](examples/claude.json) and [GPT](examples/gpt.json) catalogs simulate access, capabilities and context limits. The tiers are provisional. The offline demos never query an account or measure performance. [Claude Code's model settings](https://code.claude.com/docs/en/model-config) explain aliases and when Fable needs usage credits. This demo marks Fable as requiring credits, so it is excluded. To simulate included Fable access, change its billing field to `included` and try “Plan a multi-day investigation across multiple repositories.”

## Call the engine from another tool

```sh
npm test
node dist/cli.js recommend < examples/claude.json
```

The CLI accepts one JSON object on stdin (up to 1 MiB) and prints one JSON result. Invalid input exits with status 1 and a generic error. TypeScript callers can use `recommend(request)` from [the router](src/router.ts). See [the schema](src/contract.ts) for valid fields. TypeScript hosts can pass `recommend(request, ratings)` with trusted [ratings](src/feedback.ts) ordered oldest first. Pass an empty array to get the initial `feedbackBucket` for a supported task. Keep ratings outside the JSON request.

- The calling app supplies a trusted, session-specific catalog. Each candidate must be allowed, accessible, covered by an included subscription and from an allowed provider. Mark uncertain billing or access as `unknown`. Never include tokens or keys.
- Supply `task.contextTokens` as total required space including history, tools and reserved output. The interactive demos assume 4,096 tokens. Mark required images and tools explicitly. Sensitive tasks require an additional provider allowlist.
- The advisor can infer web search for current news, pricing and competitor lookups, as well as file writes for common exports and repository edits. Set `task.webSearch` or `task.fileWrite` to require these explicitly. A candidate must have `tools: true` and each required capability set to true for that session. Missing capabilities are treated as unavailable. Both sample catalogs simulate these tools. The demo never runs them or stores your selection.
- The advisor looks for English keywords, applies any host-supplied minimum level and risk, and chooses the lightest sufficient tier. It prefers the current model within a tie. A review flag is advisory. The host must still enforce all permissions.
- Pass a recommendation's `state` as `task.previous` for a related follow-up. Omit it for a new task. For tool continuations, keep the user's selection in the host.
- A host should correlate the request ID, show the choice and recheck eligibility before submission.

The [tests](test/router.test.js) check offline routing rules. Keyword matches can miss nuance and negation. The offline results alone cannot establish answer quality or subscription savings. See the [plan](PLAN.md) and [pilot scenarios](SCENARIOS.md).
