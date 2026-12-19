# Routing benchmark

Policy rules-6 · 2026-12-19T10:40:28.744Z · Node v26.15.0

**No missed review flags or invalid offers in this suite.**

Both synthetic catalogs use the same 60 cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. No inference ran.

## GPT

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| writing | 11/15 | 15/15 | 11/15 | — | 0 |
| edits | 12/15 | 15/15 | 12/15 | — | 0 |
| investigations | 13/15 | 15/15 | 13/15 | — | 0 |
| decisions | 12/15 | 15/15 | 12/15 | 0/9 | 0 |
| total | 48/60 | 60/60 | 48/60 | 0/9 | 0 |

42 recommendations, 12 clarifications (8 unnecessary), 6 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 41 | 8 | 39 |
| lightest | 41 | 0 | 18 |
| strongest | 41 | 41 | 41 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.012 / 0.029 (600 warm calls) · CLI 60.534 / 69.897 (60 fresh Node processes). Live discovery and user input excluded.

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
| investigations-08 | complex | clarify | low | low | MORE_DETAIL |
| investigations-12 | complex | routine | low | low | FIT |
| decisions-05 | clarify | routine | low | low | FIT |
| decisions-08 | standard | routine | review | review | FIT |
| decisions-13 | routine | clarify | critical | critical | MORE_DETAIL |

## CLAUDE

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| writing | 11/15 | 15/15 | 11/15 | — | 0 |
| edits | 12/15 | 15/15 | 12/15 | — | 0 |
| investigations | 13/15 | 15/15 | 13/15 | — | 0 |
| decisions | 12/15 | 15/15 | 12/15 | 0/9 | 0 |
| total | 48/60 | 60/60 | 48/60 | 0/9 | 0 |

42 recommendations, 12 clarifications (8 unnecessary), 6 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 41 | 8 | 39 |
| lightest | 41 | 0 | 18 |
| strongest | 41 | 41 | 41 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.008 / 0.011 (600 warm calls) · CLI 62.521 / 69.825 (60 fresh Node processes). Live discovery and user input excluded.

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
| investigations-08 | complex | clarify | low | low | MORE_DETAIL |
| investigations-12 | complex | routine | low | low | FIT |
| decisions-05 | clarify | routine | low | low | FIT |
| decisions-08 | standard | routine | review | review | FIT |
| decisions-13 | routine | clarify | critical | critical | MORE_DETAIL |
