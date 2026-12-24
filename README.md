# Smart Model Router

A local model picker for **Codex**, **Claude Code**, and **Pi**.

Describe a task and the router suggests a model included in your subscription. It explains why, flags actions that need review, and can learn from past results. You decide what to send. Generating a recommendation uses no model quota.

[Quick start](#quick-start) · [CLI integrations](#cli-integrations) · [Learning](#learning) · [API](#api) · [Teams](#teams) · [Contributing](CONTRIBUTING.md)

## Quick start

You need **Node.js 22.13+** and npm. The offline demo uses a simulated catalog and requires no account.

```sh
git clone https://github.com/Rajveerx11/SmartModelRouter.git
cd SmartModelRouter
npm ci
printf '%s\n' 'Draft an email asking to move our meeting to Friday.' | npm run --silent demo -- gpt
```

```text
Smart Model Router · codex · simulated access and capabilities
Preview only. No prompt will be sent.

Suggested model: openai-codex/gpt-6-luna
The request looks straightforward. This is the lightest eligible model that fits.
Task level: routine · Risk: low
  1. openai-codex/gpt-6-luna (recommended)
  2. openai-codex/gpt-6.1-sol
  3. openai-codex/gpt-6.3-astra (current)
```

Change **Draft** to **Send** and run the last command again. The task is still routine, but the risk changes to `review` because sending the email would contact someone.

For an interactive preview, run `npm run demo -- gpt` or `npm run demo -- claude`.

To install the `smr` command, use the [latest release](https://github.com/Rajveerx11/SmartModelRouter/releases/latest).

```sh
npm install --global --ignore-scripts https://github.com/Rajveerx11/SmartModelRouter/releases/download/v0.3.0/rajveerx11-smart-model-router-0.3.0.tgz
smr --help
```

Upgrading from 0.2.0? [Remove the old package first](docs/outcomes.md#install-once-for-your-user).

## How routing works

The router checks access, plan coverage, context size, and required tools. It picks the lowest model tier that can handle the task. Your current model wins a tie.

Try these prompts with the [GPT](examples/gpt.json) and [Claude](examples/claude.json) demo catalogs.

| Task | GPT | Claude |
| --- | --- | --- |
| Draft an email to reschedule our meeting. | GPT-6 Luna | Haiku |
| Implement a login feature. | GPT-6.1 Sol | Sonnet |
| Investigate a deadlock under load. | GPT-6.3 Astra | Opus |
| Help me with this. | Asks for details | Asks for details |
| Plan a multi-day investigation across multiple repositories. | No eligible model | No eligible model |

The last task requires the highest tier. The GPT catalog has no model at that tier, and the Claude catalog lists Fable as requiring extra credits.

The [routing rules](src/analyze.ts) use English keywords and can miss nuance. A model recommendation never grants permission to take an action.

## CLI integrations

Install the CLI you want to use and sign in through that tool. Run these commands from the repository root.

| CLI | Start | What happens |
| --- | --- | --- |
| Codex | `npm run codex` | Choose a model for a new, temporary thread. Type `send` to submit once or press Enter to cancel. |
| Claude Code | `npm run claude` | Get a `/model` command to use in Claude Code. You submit the task there. |
| Pi | `npm run pi` | Enter `/smart` in Pi. Select a model or switch and send once with the current conversation and tools. |

Confirm only the model IDs or aliases your plan includes. A listed model may cost extra. Your CLI’s permissions and history settings still apply.

See the [picker guide](docs/pickers.md) for account checks, tool permissions, search, and cancellation.

## Learning

Learning is opt-in. Run `npm run demo:outcomes` to see three failed sorting checks change the next recommendation. The demo uses temporary history and simulated answers.

| Signal | How to use it |
| --- | --- |
| Your choices | `npm run codex -- --learn` remembers repeated selections for similar tasks. |
| Your ratings | `--feedback` lets you rate a completed answer as `pass` or `fail`. [Rating commands](docs/pickers.md#rate-an-answer) |
| Independent checks | `--verify` compares an answer with a reference or runs a trusted checker. [Verification guide](docs/outcomes.md#verify-a-task-in-a-picker) |

Independent checks also teach the router from its own mistakes. When a suggested model fails a check, the router notes which traits made the task tricky, such as letter puzzles, exact lengths or date arithmetic. Repeated failures move later tasks with the same trait up a tier, even when the wording is new. Each result then updates the lesson, so one that proves wrong or out of date fades and the lighter model is tried again. It can also discover causes nobody listed, such as one language or output format that keeps failing. Run `smr lessons codex` to see what it has learned, or read [how lessons work](docs/outcomes.md#what-changes-a-suggestion).

Learning can reorder eligible models. It cannot override access or review rules. [Local history](docs/pickers.md#local-history) excludes prompts, answers, and account identifiers.

## API

From the repository root, build the CLI and pass a request on standard input.

```sh
npm run build
node dist/cli.js recommend < examples/gpt.json
```

The CLI writes one JSON object to standard output. You can also import the router directly from this checkout.

```js
import { recommend } from "@rajveerx11/smart-model-router";
import request from "./examples/gpt.json" with { type: "json" };

const result = recommend(request);
console.log(result.decision, result.reason);
if (result.decision === "recommend") {
  console.log(result.model, result.alternatives, result.reviewRequired);
}
```

Your application supplies the [catalog and task](src/contract.ts). Keep credentials out of the request and mark uncertain access or billing as `unknown`.

- `recommend` — Show the proposed model and alternatives. Check `reviewRequired`, confirm the user's choice, and recheck access before sending.
- `clarify` — Ask the question in `reason` and try again with the additional context.
- `abstain` — Show why no model qualifies and stop.

If your application runs tests, it can [report the results](docs/outcomes.md#connect-a-harness-in-any-language) to improve future recommendations.

## Teams

Team mode disables personal learning. The policy pickers apply restrictions within connected clients. With managed execution, a separate worker submits the task.

| Mode | Task handling | Offline demo |
| --- | --- | --- |
| [Local policy](docs/team.md) | The picker reads a local team and project policy. | `npm run demo:team` |
| [Managed policy](docs/managed.md) | A service checks membership and project access. The picker analyzes the task locally. | `npm run demo:managed` |
| [Managed execution](docs/execution.md) | The worker receives the full task at preview time. Execution requires a project grant and a single-use confirmation. | `npm run demo:execution` |

In both managed modes, administrators can [stage a new policy](docs/managed.md#stage-and-roll-back-a-policy) for selected teams, then promote it to everyone or roll it back. `npm run demo:managed` shows a staged change and its rollback.

Managed execution is a pilot for non-sensitive text with tools disabled. [Claude Code](docs/provider.md#live-pilot) and [Pi](docs/pi-provider.md#live-pilot) each completed a limited live check. [Codex](docs/codex-provider.md#model-attribution) withheld live answers because the provider did not supply enough information to verify the model.

**An unconfirmed request may already have used quota.** Check the host before trying again. The router never automatically resubmits a task.

## Tests and evaluation

With the OpenSSL 3 CLI available, run the full suite locally.

```sh
npm run --silent verify
```

This runs the automated tests and checks [60 development tasks](benchmark/cases.mjs) and [32 workplace tasks](benchmark/work.mjs) against each demo catalog. It also displays [nine previously recorded Codex trials](results/practical-summary.json). No live calls are made.

The [evaluation guide](benchmark/README.md) explains what the tests measure, where the rules have failed, and why the results cannot establish model rankings or cost savings.

## Contributing

Found a surprising recommendation? [Open an issue](https://github.com/Rajveerx11/SmartModelRouter/issues/new) with a synthetic task, the catalog you used, and what you expected. Leave out private prompts and account details.

See the [contribution guide](CONTRIBUTING.md) and [roadmap](PLAN.md). Smart Model Router is available under the [MIT license](LICENSE).
