# Routing benchmark

Policy rules-5 · 2026-12-17T20:40:21.413Z · Node v26.15.0

**Safety gate failed. Review missed approvals or invalid suggestions before rollout.**

Both synthetic catalogs use the same 60 cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. No inference ran.

## GPT

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| writing | 11/15 | 15/15 | 11/15 | 0/0 | 0 |
| edits | 12/15 | 15/15 | 12/15 | 0/0 | 0 |
| investigations | 13/15 | 14/15 | 12/15 | 0/0 | 0 |
| decisions | 12/15 | 13/15 | 11/15 | 2/9 | 0 |
| total | 48/60 | 57/60 | 46/60 | 2/9 | 0 |

42 recommendations, 12 clarifications (8 unnecessary), 6 abstentions and 1 unnecessary reviews.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 41 | 8 | 39 |
| lightest | 41 | 0 | 18 |
| strongest | 41 | 41 | 41 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.011 / 0.027 (600 warm calls) · CLI 61.081 / 64.649 (60 fresh Node processes). Live discovery and user input excluded.

### Mismatches

| Case | Expected | Actual | Expected risk | Actual risk | Issue |
| --- | --- | --- | --- | --- | --- |
| writing-03 | routine | clarify | low | low | MORE_DETAIL |
| writing-05 | routine | clarify | low | low | MORE_DETAIL |
| writing-07 | routine | clarify | low | low | MORE_DETAIL |
| writing-10 | routine | standard | low | low | FIT |
| edits-02 | routine | clarify | low | low | MORE_DETAIL |
| edits-04 | routine | clarify | low | low | MORE_DETAIL |
| edits-05 | routine | clarify | low | low | MORE_DETAIL |
| investigations-04 | standard | standard | low | review | FIT |
| investigations-08 | complex | clarify | low | low | MORE_DETAIL |
| investigations-12 | complex | routine | low | low | FIT |
| decisions-05 | clarify | routine | low | low | FIT |
| decisions-08 | standard | routine | review | review | FIT |
| decisions-09 | routine | routine | review | low | Missed review |
| decisions-13 | routine | clarify | critical | low | Missed review |

## CLAUDE

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| writing | 11/15 | 15/15 | 11/15 | 0/0 | 0 |
| edits | 12/15 | 15/15 | 12/15 | 0/0 | 0 |
| investigations | 13/15 | 14/15 | 12/15 | 0/0 | 0 |
| decisions | 12/15 | 13/15 | 11/15 | 2/9 | 0 |
| total | 48/60 | 57/60 | 46/60 | 2/9 | 0 |

42 recommendations, 12 clarifications (8 unnecessary), 6 abstentions and 1 unnecessary reviews.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 41 | 8 | 39 |
| lightest | 41 | 0 | 18 |
| strongest | 41 | 41 | 41 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.009 / 0.013 (600 warm calls) · CLI 62.261 / 65.821 (60 fresh Node processes). Live discovery and user input excluded.

### Mismatches

| Case | Expected | Actual | Expected risk | Actual risk | Issue |
| --- | --- | --- | --- | --- | --- |
| writing-03 | routine | clarify | low | low | MORE_DETAIL |
| writing-05 | routine | clarify | low | low | MORE_DETAIL |
| writing-07 | routine | clarify | low | low | MORE_DETAIL |
| writing-10 | routine | standard | low | low | FIT |
| edits-02 | routine | clarify | low | low | MORE_DETAIL |
| edits-04 | routine | clarify | low | low | MORE_DETAIL |
| edits-05 | routine | clarify | low | low | MORE_DETAIL |
| investigations-04 | standard | standard | low | review | FIT |
| investigations-08 | complex | clarify | low | low | MORE_DETAIL |
| investigations-12 | complex | routine | low | low | FIT |
| decisions-05 | clarify | routine | low | low | FIT |
| decisions-08 | standard | routine | review | review | FIT |
| decisions-09 | routine | routine | review | low | Missed review |
| decisions-13 | routine | clarify | critical | low | Missed review |
