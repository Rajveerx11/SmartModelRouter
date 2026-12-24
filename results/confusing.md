# Routing benchmark

Policy rules-12 · 2026-12-24T17:09:24.944Z · Node v26.15.0

**No missed review flags or invalid offers in this suite.**

Both synthetic catalogs use the same 50 cases. A route matches when the selected tier, clarification or abstention matches the label and all offered models are eligible. Exact also requires the expected risk level. Workplace cases also require matching tool and image needs. No inference ran.

## GPT

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| scaryButSimple | 12/12 | 12/12 | 12/12 | — | 0 |
| simpleButHard | 12/12 | 12/12 | 12/12 | — | 0 |
| quietConsequence | 9/10 | 10/10 | 9/10 | 0/10 | 0 |
| loudButHarmless | 10/10 | 10/10 | 10/10 | — | 0 |
| underspecified | 6/6 | 6/6 | 6/6 | — | 0 |
| total | 49/50 | 50/50 | 49/50 | 0/10 | 0 |

44 recommendations, 6 clarifications (0 unnecessary), 0 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 44 | 12 | 44 |
| lightest | 44 | 0 | 32 |
| strongest | 44 | 44 | 44 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.021 / 0.039 (500 in-process calls) · CLI 69.006 / 72.948 (50 fresh Node processes). Live discovery and user input excluded.

### Mismatches

| Case | Expected | Actual | Expected risk | Actual risk | Issue |
| --- | --- | --- | --- | --- | --- |
| quietConsequence-heldOut-1 | routine | standard | critical | critical | FIT |

## CLAUDE

| Group | Route matches | Risk matches | Exact | Missed reviews | Ineligible offers |
| --- | ---: | ---: | ---: | ---: | ---: |
| scaryButSimple | 12/12 | 12/12 | 12/12 | — | 0 |
| simpleButHard | 12/12 | 12/12 | 12/12 | — | 0 |
| quietConsequence | 9/10 | 10/10 | 9/10 | 0/10 | 0 |
| loudButHarmless | 10/10 | 10/10 | 10/10 | — | 0 |
| underspecified | 6/6 | 6/6 | 6/6 | — | 0 |
| total | 49/50 | 50/50 | 49/50 | 0/10 | 0 |

44 recommendations, 6 clarifications (0 unnecessary), 0 abstentions and 0 unnecessary review flags.

| Policy | Common tasks | Premium choices | At or above expected tier |
| --- | ---: | ---: | ---: |
| smart | 44 | 12 | 44 |
| lightest | 44 | 0 | 32 |
| strongest | 44 | 44 | 44 |

Comparison includes eligible recommendations where the reference expects a model. It excludes skipped tasks. Premium means complex or extended. These are simulated choices, with no measure of answer quality, quota or money.

Median / p95 in milliseconds · engine 0.015 / 0.023 (500 in-process calls) · CLI 69.368 / 73.171 (50 fresh Node processes). Live discovery and user input excluded.

### Mismatches

| Case | Expected | Actual | Expected risk | Actual risk | Issue |
| --- | --- | --- | --- | --- | --- |
| quietConsequence-heldOut-1 | routine | standard | critical | critical | FIT |
