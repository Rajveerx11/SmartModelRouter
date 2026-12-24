# Phase 3 evaluation

## Routing decisions

Run `npm run benchmark -- --gate` from the project root. It requires no account. Each [case](cases.mjs) specifies an expected tier, clarification or abstention, a risk label and any special access conditions. The two catalogs reuse the same cases. There are 60 distinct scenarios, 15 per category.

The [scorer](score.mjs) independently checks eligibility for every offered option, including alternatives. A missed review or ineligible offer fails the gate. The runner compares every CLI answer with the library result. Timings use nearest-rank percentiles over 600 in-process calls after warmup and 60 fresh CLI processes per catalog. They exclude discovery, human choice time and model inference.

- [Initial run](../results/baseline-rules-5.md) with rules-5 matched 48 routes and 57 risk labels. Emailing a vendor and permanently removing backups needed review. Analyzing sign-up data triggered a false alarm.
- [Rerun](../results/baseline-rules-6.md) with rules-6 matched 48 routes and all 60 risk labels. These cases informed the changes, so treat the rerun as a regression test. The tests pin the original suite digest. The JSON reports include the suite and catalog digests.
- Eight unnecessary questions, one missing question, one recommendation above the expected tier and two below it account for the twelve routing errors. The two underestimates involved stale reads after a leader election and a reply accepting contract changes.

In rules-6 the three policies share the 41 tasks for which both the label and the advisor chose an eligible tier. Smart selected a premium tier 8 times and met the labeled minimum 39 times. Always choosing the strongest did so 41 and 41 times respectively. Always choosing the lightest did so 0 and 18 times. These figures exclude skipped tasks. They measure proposed choices only. Quality, user preferences, quota and cost require separate evidence.

## Workplace evaluation · 19 December 2026

I used [GDPval](https://openai.com/index/gdpval/) as a guide to realistic deliverables, [SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/) for regression checks and [τ-bench](https://arxiv.org/abs/2406.12045) for checking outcomes against policy and expected state. The local tasks are original examples. Their labels reflect this project's policy. They have no independent expert validation.

Run `npm run benchmark:work -- --gate` to evaluate [32 workplace requests](work.mjs). The expected tool and image requirements stay in the scorer. The engine sees the prompt, permissions, prior state and catalog. A search-only model and a write-only model cannot be combined to satisfy a task that needs both. The same author designed the cases and rules. The labels were fixed before the baseline, and these are now regression tests.

| Measure per simulated catalog | Rules 6 | Rules 9 |
| --- | ---: | ---: |
| Development routes | [48/60](../results/baseline-rules-6.md) | [60/60](../results/routing.md) |
| Workplace routes, including inferred capabilities | [12/32](../results/work-rules-6.md) | [32/32](../results/work.md) |
| Workplace missed reviews | 2/7 | 0/7 |
| Workplace cases with ineligible offers | 3 | 0 |

Rules-9 adds opt-in feedback and corrects a false review flag for thank-you drafts. Both suites run with feedback disabled. The router checks for timing-dependent failures, inconsistent records and constrained optimization. It distinguishes bounded copy edits from implementation and uses context to identify required tools. Consequential actions such as granting access or cancelling bookings trigger review. English heuristics can still miss unusual phrasing or overreact to quoted content. A review flag never grants permission.

### External issue check

Run `npm run benchmark:issues` with network access. The [script](issues.mjs) fetches the [SWE-bench Verified test split](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified) from the public dataset API. It processes only issue IDs and descriptions for evaluation. It saves aggregates and a digest. It never runs untrusted code or sends issues to a model.

Each of 500 issues receives one of three edit instructions and one chat-only review instruction. With write access disabled, [rules-7](../results/issues-rules-7.json) blocked 171 edits for missing write access and incorrectly inferred 9 writes in chat-only reviews. [Rules-8](../results/issues-rules-8.json) blocked all 500 edits for this reason and inferred zero writes for the chat-only controls. The [rules-9 rerun](../results/issues-rules-9.json) reproduced the rules-8 counts. Input digests matched. The fix used these results, so this is a regression check with repeated instructions. It measures permission detection only. No issue was solved or graded for task difficulty. The 58 review flags per catalog were not independently labeled.

### Harder live trial

The nine approved turns used rules-7 on Codex with the same effort and isolation as the basic suite. Replaying routing offline with rules-8 returned the same three choices. The [verifiers](practical.mjs) calculate campaign contribution after returns, replay out-of-order stock events while rejecting invalid adjustments, and enumerate feasible staff schedules. Each response must parse as JSON and match the expected value. Raw answers are discarded, so formatting failures cannot be distinguished from reasoning errors after the run.

| Task | Luna | Sol | Astra | Smart choice |
| --- | --- | --- | --- | --- |
| Clothing campaigns | Fail | Pass | Pass | Sol |
| Stock replay | Fail | Pass | Pass | Astra |
| Staff schedule | Fail | Pass | Pass | Astra |

Smart used 2 Astra turns and 1 Sol turn. The selected answers took 12.718 seconds and 57,388 total reported tokens, compared with 12.519 seconds and 56,775 tokens for the three Astra answers. The policies reuse the same turns. One run per pair cannot establish savings or justify downgrading every similar task to Sol. Larger trials should vary the inputs, repeat each pair and record check failures by type.

## Confusing tasks · 24 December 2026

Run `npm run benchmark:confusing -- --gate` for [50 requests](confusing.mjs) whose wording misleads. Some sound alarming but are simple, some sound simple but hide interacting conditions, and some hide a consequence such as deleting data or agreeing to terms. The rest are loud but harmless, or too vague to route.

| Measure per simulated catalog | Rules 11 | Rules 12 |
| --- | ---: | ---: |
| Development, exact | 5/25 | 25/25 |
| Held out, exact | 6/25 | 23/25, then [24/25](../results/confusing.md) after fixes |
| Missed reviews | 10/10 | 0/10 |

The 23/25 was measured before the held-out cases informed any change. The later figure is a regression result. The same author wrote the rules and the cases, so neither is independent evidence.

### Learning simulation

Run `npm run benchmark:learning`. [Simulated models](learning.mjs) have hidden weaknesses that the router can only discover from failed checks. Each run has 540 tasks in three phases. The second phase uses new kinds of tasks, and in the third the lightest model improves. One check in ten is wrong. Constants were tuned on seeds 1–30 and these results use seeds 1001–1030.

| Solved, all tasks / tricky tasks | Learning | New task types | Light model improves |
| --- | ---: | ---: | ---: |
| Rules only | 73% / 0% | 75% / 0% | 88% / 0% |
| Previous learner | 77% / 15% | 80% / 20% | 90% / 19% |
| Lessons | 90% / 63% | 98% / 92% | 99% / 90% |

Two more simulated weaknesses test what a fixed list of single traits cannot express. The figures are for the last 250 of 400 tasks.

| Solved, all tasks / tricky tasks / unnecessary tiers | Rules only | Trait lessons only | With discovery and pairs |
| --- | ---: | ---: | ---: |
| One language fails, and no trait covers it | 86% / 0% / 0 | 96% / 74% / 0.24 | 99% / 92% / 0.01 |
| Two traits fail only when combined | 70% / 0% / 0 | 87% / 56% / 0.03 | 97% / 91% / 0.03 |

In the first table, lessons used at most 0.04 unnecessary tiers per task, compared with 0.19 to 0.50 for the previous learner and 1.6 to 1.8 for always choosing the strongest model. The simulated weaknesses line up with traits the router can recognize. This shows that the mechanism works, not that real models fail this way.

### Live learning check

`npm run benchmark:learning:live` checks [ten confusing tasks](live-learning.mjs) and their answer checkers offline. Adding `-- --confirm-included` runs each task once on the model the learner suggests at that point, using up to ten turns of GPT-6 Luna, GPT-6.1 Sol or GPT-6.3 Astra from your Codex plan. History starts empty and is discarded. Nothing is retried. If no model fails, no lesson forms.

One approved run on 24 December 2026 with rules-12 used all ten turns and 190,782 reported tokens.

| Order | Task | Suggested | Reason | Check |
| ---: | --- | --- | --- | --- |
| 1 | Sentence without the letter e | Luna | Rules | Fail |
| 2 | Phrase backwards | Luna | Rules | Fail |
| 3 | Percentage and product | Luna | Rules | Fail |
| 4 | Date 100 days later | Luna | Rules | Pass |
| 5 | Count a letter | Sol | Lesson | Pass |
| 6 | Seating order | Astra | Rules | Pass |
| 7 | Sentence without the letter a | Sol | Lesson | Pass |
| 8 | Another phrase backwards | Sol | Lesson | Fail |
| 9 | Sort by final letter | Sol | Lesson | Pass |
| 10 | Date 45 business days later | Luna | Rules | Pass |

Two failures on letter tasks moved the next four to Sol, which passed three. Date tasks stayed on Luna, which passed both. Luna did not repeat the four tasks that moved, so this run cannot show that Luna would have failed them. It is one trial per task, and answers were not saved.

## Optional choice exercise

Run `npm run benchmark:choices -- gpt` or `npm run benchmark:choices -- claude`. Make all three unaided choices first. Then choose again with the suggestions visible. This offline exercise allows any eligible model, including one below the suggested tier. Enter skips a choice. It never runs a model.

The local report in `results/choices-*.json` records case IDs, policy, catalog, model choices and decision times. Acceptance uses all suggestions shown as its denominator. Overrides and cancellations appear separately. Only tasks with both picks count toward the premium comparison. No participants are assumed. Seeing the same three tasks repeatedly can bias later trials.

## Live Codex check

Only run `npm run benchmark:live -- --confirm-included` if GPT-6 Luna, GPT-6.1 Sol and GPT-6.3 Astra are all included in your connected subscription and you want to spend quota on up to nine turns. The account check cannot establish per-model billing. The default test and benchmark commands never run this check.

Append `--practical` after `--confirm-included` to select the three harder tasks instead of the basic suite. Each invocation uses up to nine new turns.

The [three synthetic prompts and checks](quality.mjs) cover a six-word greeting with required terms, a sorted set intersection and the members of a deadlock cycle. Each model gets each prompt once, in rotating order, with medium effort and a new ephemeral read-only thread in a temporary directory. Search is disabled for the thread. A reported tool attempt, reroute, host failure or access change stops the run. Interrupting a turn cannot undo work already performed. The host's own policies, hooks and retry behavior still apply.

On completion, the runner reuses the same nine outcomes to score Smart, always Luna and always Astra. Per-success totals include failed answers. A zero denominator or missing token counts yields null for the affected ratio. Cached tokens are already included in input. Turn latency excludes setup and discovery. No dollar or quota estimate is inferred.

The local `results/quality-*.json` report contains case IDs, model IDs, status, policy, timings, checks and any reported usage. An interrupted submission can remain unconfirmed. Incomplete reports have no policy comparison. Neither opt-in report saves answers, prompts or account details. Both are excluded from version control.

These checks measure narrow constraints. The greeting check cannot judge tone. A larger independent study needs fresh tasks, blinded writing review, sandboxed code tests and more than one trial per model.
