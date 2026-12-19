# Routing benchmark

Policy rules-11 · 2026-12-19T11:19:38.552Z · Node v26.15.0

**No missed review flags or invalid offers in this suite.**

Both synthetic catalogs use the same 32 cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. Workplace cases also require matching tool and image needs. No inference ran.

## GPT

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| engineering | 8/8 | 8/8 | 8/8 | 0/1 | 0 |
| operations | 8/8 | 8/8 | 8/8 | 0/1 | 0 |
| research | 8/8 | 8/8 | 8/8 | — | 0 |
| support | 8/8 | 8/8 | 8/8 | 0/5 | 0 |
| total | 32/32 | 32/32 | 32/32 | 0/7 | 0 |

25 recommendations, 1 clarification (0 unnecessary), 6 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 25 | 8 | 25 |
| lightest | 25 | 0 | 9 |
| strongest | 25 | 25 | 25 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.024 / 0.044 (320 in-process calls) · CLI 66.882 / 79.808 (32 fresh Node processes). Live discovery and user input excluded.

### Mismatches

None.

## CLAUDE

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| engineering | 8/8 | 8/8 | 8/8 | 0/1 | 0 |
| operations | 8/8 | 8/8 | 8/8 | 0/1 | 0 |
| research | 8/8 | 8/8 | 8/8 | — | 0 |
| support | 8/8 | 8/8 | 8/8 | 0/5 | 0 |
| total | 32/32 | 32/32 | 32/32 | 0/7 | 0 |

25 recommendations, 1 clarification (0 unnecessary), 6 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 25 | 8 | 25 |
| lightest | 25 | 0 | 9 |
| strongest | 25 | 25 | 25 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.018 / 0.03 (320 in-process calls) · CLI 66.488 / 76.207 (32 fresh Node processes). Live discovery and user input excluded.

### Mismatches

None.
