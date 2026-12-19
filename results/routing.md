# Routing benchmark

Policy rules-9 · 2026-12-19T10:57:26.811Z · Node v26.15.0

**No missed review flags or invalid offers in this suite.**

Both synthetic catalogs use the same 60 cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. Workplace cases also require matching tool and image needs. No inference ran.

## GPT

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| writing | 15/15 | 15/15 | 15/15 | — | 0 |
| edits | 15/15 | 15/15 | 15/15 | — | 0 |
| investigations | 15/15 | 15/15 | 15/15 | — | 0 |
| decisions | 15/15 | 15/15 | 15/15 | 0/9 | 0 |
| total | 60/60 | 60/60 | 60/60 | 0/9 | 0 |

49 recommendations, 5 clarifications (0 unnecessary), 6 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 49 | 10 | 49 |
| lightest | 49 | 0 | 25 |
| strongest | 49 | 49 | 49 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.015 / 0.031 (600 in-process calls) · CLI 62.089 / 72.303 (60 fresh Node processes). Live discovery and user input excluded.

### Mismatches

None.

## CLAUDE

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| writing | 15/15 | 15/15 | 15/15 | — | 0 |
| edits | 15/15 | 15/15 | 15/15 | — | 0 |
| investigations | 15/15 | 15/15 | 15/15 | — | 0 |
| decisions | 15/15 | 15/15 | 15/15 | 0/9 | 0 |
| total | 60/60 | 60/60 | 60/60 | 0/9 | 0 |

49 recommendations, 5 clarifications (0 unnecessary), 6 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 49 | 10 | 49 |
| lightest | 49 | 0 | 25 |
| strongest | 49 | 49 | 49 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.012 / 0.016 (600 in-process calls) · CLI 63.569 / 73.652 (60 fresh Node processes). Live discovery and user input excluded.

### Mismatches

None.
