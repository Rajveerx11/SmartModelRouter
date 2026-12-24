# Smart Model Router

**Working proposal · December 2026 · [Managed execution pilot](docs/execution.md)**

A user turns on Smart mode in their usual AI tool. Before submitting a task, they see which connected model fits, why it fits, and when a stronger model would help. They decide whether to proceed.

## Product decisions

- One standalone advisor serves multiple harnesses.
- The user chooses the model for each new task. There is no automatic dispatch.
- The pilot uses subscriptions already connected to the calling harness. A login in one app never grants access in another.

The initial audience is someone who can describe their task but doesn't know the model catalog. The first success criterion is whether that person can make a good decision without researching model names.

## What the first demo should feel like

> Draft a friendly email to XYZ asking to move Thursday's call to Friday.

**Suggested · GPT-6 Luna**<br>
You supplied the facts and asked for a short draft. Nothing will be sent.<br>
**Keep GPT-6.3 Astra** if you need to reconcile scheduling constraints across a long thread.

[Use Luna]  [Keep Astra]  [Other eligible models]  [Cancel]

Change one detail and the decision should change.

> Reply to XYZ accepting their revised cancellation penalty and send it.

**Review required**<br>
This could commit you to new terms. Confirm the terms and your authority before sending. A stronger model can help compare the terms if the documents are available. Choosing a model only selects who drafts the response.

These are proposed interactions. The model names illustrate provisional roles. No comparative performance or subscription savings have been established.

## Where the boundary goes

**Harness adapter → standalone advisor → local choice → harness execution**

1. An adapter receives the task before it is submitted. It collects the permitted model list for that session, relevant capabilities, the current selection and minimal task context.
2. The advisor returns a recommendation with reasons, alternatives and any missing information. It has no provider credentials, model execution or tool access.
3. The adapter renders a choice. Cancel, timeout or a broken advisor leaves the prompt unsent and the selection unchanged. The user can leave Smart mode and use the host normally.
4. On explicit selection the adapter rechecks availability and policy, then lets the harness submit once. Any approval for sending, deleting or deploying remains separate. A failed selection returns to the chooser. Never silently reroute or replay an action.

**Proposed implementation.** Start with a TypeScript library and a standalone Node CLI, `smr recommend`, using a single JSON request on stdin and a single JSON response on stdout. This lets a Python or TypeScript client call the same logic without running a server. Keep prompts out of command arguments and logs. Benchmark startup overhead before adding a persistent process. No external classifier, model call, network listener, account store or database is needed to recommend.

### Minimal contract, version 1

| Input from the adapter | Meaning |
| --- | --- |
| Request ID, protocol version, harness and active model | Correlate one choice to one pending task. Discard stale responses. |
| Task text, intent hints, required inputs, estimated context and tool needs | Analyze locally in memory. Include whether this is a new task, follow-up or continuation. Avoid sending entire histories or file contents. |
| Candidates keyed by provider and model | Include subscription evidence, availability, supported inputs and limits where known. Only expose permitted, user-visible choices. |
| Trusted restrictions and task state | Carry allowed providers, sensitivity and prior risk forward. Prompt text cannot loosen restrictions. |

| Output | Adapter behavior |
| --- | --- |
| `recommend` | Show a specific eligible model, brief reason, trade-off, alternatives and review flags. Await selection. |
| `clarify` | Ask the single question that could change the decision, such as whether the user wants a draft or an external action. |
| `abstain` | Explain the missing evidence or constraint. Offer refresh or cancel. Never invent access. |

Return stable reason codes, policy version and evidence for the recommendation. Echo the request ID, never the prompt. Reject malformed requests and unsupported versions. Only the host can authorize execution.

## How to decide

Use **eligibility first, then capability, then preference**. A weighted average could let a small speed advantage outweigh an absolute restriction.

1. **Access and policy.** Require a host-confirmed subscription connection and session eligibility. Exclude hidden, disallowed, unavailable and API-key-only routes. A model shown in a catalog may still be inaccessible. Label unverified model entitlement separately from confirmed connection type. If the connection type is unknown, abstain from recommending it. Never probe with paid requests.
2. **Task requirements.** Look for the requested output, number of dependent steps, ambiguous instructions, need to reconcile sources, tools, images and context size. Check the whole relevant session, including room for output. Unknown required capabilities cannot count as supported.
3. **Consequence.** Classify drafting, editing a local file, communicating externally and irreversible actions separately. Carry forward risk from earlier turns. An easy but consequential action may need review more than it needs a bigger model. A hard read-only investigation can justify deeper reasoning.
4. **Rank viable choices.** Start with a versioned, hand-reviewed profile per model and task family. Prefer the least demanding option that meets the quality requirement. Retain the current model on a close call, especially with a long conversation. Unknown model quality stays unranked. Only consider quota or latency where evidence exists. Treat subscription quota and cash spend as separate quantities.
5. **Explain uncertainty.** Show one recommendation and one meaningful alternative when available. If key facts are missing, ask. If there is insufficient evidence, abstain. Do not produce invented confidence percentages.

A user saying “go ahead” can be continuing a production migration. Recommending a lightweight model on the basis of those two words would be a serious failure. Keep a selection through tool calls and retries. Reassess at a new user task or material change of scope, with an explicit choice before any switch.

## Integration order

| Adapter | First slice | Proof required before claiming support |
| --- | --- | --- |
| Terminal | Feed synthetic host catalogs and tasks into the standalone advisor. Render choices without submitting. | Same task and restrictions produce consistent answers across clients. |
| Pi | Explicit `/smart` command with a picker, using the session-scoped registry and host selection API. | Distinguish subscription access from other credentials without reading secrets. Verify cancellation, single submission and what persists after a choice. |
| Codex | Small client around app-server using account type, visible `model/list` results and the chosen model on `turn/start`. | Verify selection scope across turns, failed access, and retained host approval settings. This is a client integration, with no assumed interception of the stock CLI. |
| Claude Code and Hermes | Investigate documented selection and pre-submit controls separately. | Offer only the capabilities each host exposes. Suggest-only mode is useful when model application is manual. |

Prove the first two real integrations against the same contract. If a host cannot establish subscription eligibility reliably, keep it in preview with synthetic catalogs until that gap is solved. Host changes that persist beyond the task must be disclosed before selection.

## Build order and decisions to revisit

1. **Feasibility.** Verify connection type, model scope, cancel behavior and selection lifetime in Pi and Codex. Write a short compatibility matrix. Start with the host that exposes enough evidence.
2. **Offline prototype.** Implement the contract, local rules, model profiles, terminal preview and [acceptance scenarios](SCENARIOS.md). Demonstrate different choices for the same prompt under different catalogs, and different risks for similar prompts. Test with networking disabled.
3. **Personal pilot.** Add the first adapter. Use it on drafting, code edits and investigations. Record optional feedback locally. Add the second adapter before building a hosted service.
4. **Evidence.** Compare the advisor to always picking the strongest eligible model, always picking the lightest eligible model and the user's usual manual choices. Tune on development tasks. Freeze a separate test set before comparing results.
5. **Team pilot.** Add a versioned organization policy with project and team restrictions, a policy simulator and auditable decision reasons. Enforce restrictions at a trusted execution boundary because a client can bypass local advice. Keep analysis on device where possible. Add managed identity, tenant isolation, retention controls, staged rollouts and rollback before handling production workloads.
6. **Managed pilot.** [Certificate-based access](docs/managed.md) now scopes each picker to a centrally assigned team and project. The policy-only pickers still execute in the local host.
7. **Managed execution pilot.** [Server-side checks](docs/execution.md) now guard an opt-in text-only worker. Each project needs an execution grant. A single-use confirmation binds the proposed task and model choices to the employee. The demo uses a simulated catalog.
8. **Managed Claude Code pilot.** The [first provider worker](docs/provider.md) binds a certificate to an employee login, checks administrator-approved model IDs and records decisions in SQLite. Operators rotate credentials through Claude Code and increment the account generation. An [isolated live pilot](docs/provider.md#live-pilot) verified one confirmed Haiku 5.5 execution.
9. **Managed Codex pilot.** The [Codex worker](docs/codex-provider.md) shares employee binding, one-use confirmations and SQLite auditing. It checks ordinary usage and requires model-specific evidence before returning text. The worker uses a provider model match and correlated token counts to diagnose missing thread usage. Release still requires a matching per-thread usage group. Live tests with 0.177.4 and 0.178.0 supplied no model evidence. Keep rollout on hold until an authorized pilot verifies answer release.
10. **Managed Pi pilot.** The [Pi worker](docs/pi-provider.md) checks the employee’s subscription, one-use confirmation and provider completion in a fresh process. A [live pilot](docs/pi-provider.md#live-pilot) with Pi 1.10.0 verified one GPT-6 Luna answer after exposing and fixing a service-tier check. Test each additional model and plan before rollout.
11. **Policy rollout controls.** Administrators can [stage a policy](docs/managed.md#stage-and-roll-back-a-policy) for selected teams, expand it, promote it or restore the one it replaced. The policy and execution services apply the same release. One service and store per organization keeps tenants separate, and the built-in workers already enforce audit retention. Operator identity, approval by a second person and automatic rollback are not implemented.
12. **Learning from mistakes.** Failed checks now teach the router which [task traits](docs/outcomes.md#what-changes-a-suggestion) a lighter model struggles with. Lessons carry over to new wording and fade when they stop being true. [Fifty confusing requests](benchmark/README.md#confusing-tasks--24-december-2026) and a simulation cover the behavior offline. In a [ten-turn live check](benchmark/README.md#live-learning-check), two failures by the lightest model moved later letter tasks up a tier and three of four passed. The router can also discover words and pairs of traits that explain failures. A controlled comparison with real models remains open.
13. **Production readiness.** History recovers from damage and stays compatible with older releases. The CLI explains its errors, and CI covers the supported Node.js versions. Publishing a release, wider platform testing and operator identity for managed teams remain open.

### What makes this a portfolio project

Existing tools already route by complexity and capability. The engineering contribution to demonstrate is **one explainable decision policy working across real subscription-backed harnesses, with reproducible evidence of where it helps and fails**.

Publish a short recording of the same tasks in both hosts, a compatibility matrix, an anonymized reproducible test set and a report of mistakes. Show whether users accept recommendations, whether outputs pass independent checks, and how often a more capable model was needed after a retry. A high acceptance rate alone cannot establish quality.

Only add a learned classifier after identifying recurring errors in the rules. Compare it against the same held-out cases and include its own latency, data exposure and usage. Consider automatic mode later as an explicit opt-in for well-tested low-risk categories.

### Technical references

- [Pi extensions](https://docs.pi.dev/latest/extensions) describe commands, scoped models and selection. [Virtual models](https://docs.pi.dev/latest/virtual-models) are an option for later automatic routing.
- [Codex app-server](https://developers.openai.com/codex/app-server/) documents model discovery and turns. [OpenAI's account integration guide](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) explains why catalog visibility alone can be misleading.
- [pi-auto-model](https://pi.dev/packages/pi-auto-model) provides a concrete comparison for native Pi routing. [RouteLLM](https://arxiv.org/abs/2406.18665) is a reference for evaluating learned routing with preference data.
