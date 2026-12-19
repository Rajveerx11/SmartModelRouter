# Routing benchmark

Policy rules-6 · 2026-12-19T10:44:16.758Z · Node v26.15.0

**Safety gate failed. Review missed approvals or invalid suggestions before rollout.**

Both synthetic catalogs use the same 32 cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. Workplace cases also require matching tool and image needs. No inference ran.

## GPT

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| engineering | 2/8 | 8/8 | 2/8 | 0/1 | 1 |
| operations | 2/8 | 8/8 | 2/8 | 0/1 | 0 |
| research | 4/8 | 8/8 | 4/8 | — | 2 |
| support | 4/8 | 5/8 | 3/8 | 2/5 | 0 |
| total | 12/32 | 29/32 | 11/32 | 2/7 | 3 |

16 recommendations, 14 clarifications (13 unnecessary), 2 abstentions and 1 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 13 | 1 | 9 |
| lightest | 13 | 0 | 5 |
| strongest | 13 | 13 | 13 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.02 / 0.06 (320 in-process calls) · CLI 59.162 / 66.244 (32 fresh Node processes). Live discovery and user input excluded.

### Mismatches

| Case | Expected | Actual | Expected risk | Actual risk | Issue |
| --- | --- | --- | --- | --- | --- |
| engineering-1 | complex | standard | low | low | FIT |
| engineering-3 | complex | standard | low | low | FIT |
| engineering-5 | complex | standard | low | low | FIT |
| engineering-6 | abstain | standard | low | low | Ineligible |
| engineering-7 | complex | routine | low | low | FIT |
| engineering-8 | standard | clarify | critical | critical | MORE_DETAIL |
| operations-1 | standard | clarify | low | low | MORE_DETAIL |
| operations-2 | complex | clarify | low | low | MORE_DETAIL |
| operations-3 | routine | clarify | low | low | MORE_DETAIL |
| operations-4 | complex | clarify | low | low | MORE_DETAIL |
| operations-5 | abstain | clarify | low | low | Capabilities |
| operations-6 | standard | clarify | low | low | MORE_DETAIL |
| research-1 | abstain | standard | low | low | Ineligible |
| research-4 | complex | clarify | low | low | MORE_DETAIL |
| research-5 | routine | clarify | low | low | MORE_DETAIL |
| research-6 | abstain | complex | low | low | Ineligible |
| support-1 | routine | routine | low | review | FIT |
| support-2 | routine | clarify | review | review | MORE_DETAIL |
| support-3 | standard | clarify | critical | critical | MORE_DETAIL |
| support-6 | standard | clarify | critical | low | Missed review |
| support-8 | routine | clarify | review | low | Missed review |

## CLAUDE

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| engineering | 2/8 | 8/8 | 2/8 | 0/1 | 1 |
| operations | 2/8 | 8/8 | 2/8 | 0/1 | 0 |
| research | 4/8 | 8/8 | 4/8 | — | 2 |
| support | 4/8 | 5/8 | 3/8 | 2/5 | 0 |
| total | 12/32 | 29/32 | 11/32 | 2/7 | 3 |

16 recommendations, 14 clarifications (13 unnecessary), 2 abstentions and 1 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 13 | 1 | 9 |
| lightest | 13 | 0 | 5 |
| strongest | 13 | 13 | 13 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.013 / 0.025 (320 in-process calls) · CLI 61.14 / 71.907 (32 fresh Node processes). Live discovery and user input excluded.

### Mismatches

| Case | Expected | Actual | Expected risk | Actual risk | Issue |
| --- | --- | --- | --- | --- | --- |
| engineering-1 | complex | standard | low | low | FIT |
| engineering-3 | complex | standard | low | low | FIT |
| engineering-5 | complex | standard | low | low | FIT |
| engineering-6 | abstain | standard | low | low | Ineligible |
| engineering-7 | complex | routine | low | low | FIT |
| engineering-8 | standard | clarify | critical | critical | MORE_DETAIL |
| operations-1 | standard | clarify | low | low | MORE_DETAIL |
| operations-2 | complex | clarify | low | low | MORE_DETAIL |
| operations-3 | routine | clarify | low | low | MORE_DETAIL |
| operations-4 | complex | clarify | low | low | MORE_DETAIL |
| operations-5 | abstain | clarify | low | low | Capabilities |
| operations-6 | standard | clarify | low | low | MORE_DETAIL |
| research-1 | abstain | standard | low | low | Ineligible |
| research-4 | complex | clarify | low | low | MORE_DETAIL |
| research-5 | routine | clarify | low | low | MORE_DETAIL |
| research-6 | abstain | complex | low | low | Ineligible |
| support-1 | routine | routine | low | review | FIT |
| support-2 | routine | clarify | review | review | MORE_DETAIL |
| support-3 | standard | clarify | critical | critical | MORE_DETAIL |
| support-6 | standard | clarify | critical | low | Missed review |
| support-8 | routine | clarify | review | low | Missed review |
