---
name: impact-analysis
description: Records a sealed, risk-proportional prediction of what a planned code change could affect (targets, invariants, existing and missing tests, uncertainty) before the change is applied. Use before medium-, high- or critical-risk features, bug fixes, refactors, schema changes, dependency updates and security fixes.
---

# Pre-action impact analysis

Produce an `aeos.impact-prediction/v1` record (JSON) **before** applying a
meaningful change, so the prediction can later be compared with what actually
happened. The value of the record depends on it being made first and never
rewritten.

## When and how deep

| Risk | Depth | Minimum content |
|---|---|---|
| low (trivial, isolated edit) | `light` or none | Usually skip. If recorded: targets, uncertainty. |
| medium | `standard` | At least one predicted effect; every predicted effect has an existing or a planned test. |
| high / critical | `deep` | As medium, plus the invariants at risk. |

Do not run an expensive analysis for trivial edits. Spend effort where a wrong
change would be costly.

## Workflow

1. **State the change** in `change_summary` and record the current
   `repository_revision`.
2. **List targets** — the files, modules, endpoints, tables, jobs, configs,
   contracts or UI components you will modify.
3. **Trace consumers.** For each target, find what depends on it (callers,
   queries, serializers, jobs, API clients, tests). Cite what you looked at in
   `evidence_refs` (`code_reference`, `dependency_analysis`, `test`,
   `documentation`, `prior_experience`, `contract`).
4. **Predict effects** (`PE-n`): what could change, its category,
   `likelihood` and your `confidence`. A `high` likelihood effect must cite
   evidence.
5. **Name invariants at risk** (`INV-n`): business rules, database constraints,
   API contracts or security policies the change could violate.
6. **Map tests.** `existing_tests` list the tests that already cover an effect
   or invariant (`covers`); `missing_tests` describe tests that should be
   added first (`would_detect`). At medium risk and above, every predicted
   effect appears in at least one of them.
7. **Write the uncertainty** — what you could not check.
8. **Seal the record** (below) and keep it as a run artifact. No prediction store exists until Milestone 3; from then on submit it to the control plane, which records the receipt time, and start the change only after it is accepted.

## Format rules

- `recorded_by` is `{ "handle": "<agent handle>", "agent_id": "<uuid or null>" }`.
- Timestamps are UTC to the second (`2026-11-22T09:00:00Z`); integers stay within
  the JSON safe range; decimals have no trailing zeros. Never use floats.
- Record your risk honestly: the control plane compares it with the Work
  Order's governing risk, and a lower value is rejected.

## Sealing and corrections

`seal.digest` is `sealDigest(record)` from `@aeos/contracts` — sha256 over the
canonical JSON of the record without `seal` (sorted keys, no whitespace),
written as `sha256:<hex>` with `seal.algorithm: sha256-canonical-json`.

The seal only makes edits detectable once someone else holds the digest; it
does not by itself prove when you wrote the record. From Milestone 3 the
control plane's receipt time is the authority for "recorded before acting".

Never edit a sealed prediction after seeing the outcome. If you learn something
new before acting, record a **new** prediction whose `supersedes` holds the old
record's `id` and `seal.digest`; the old record stays as it was.

## How the evaluator grades a prediction

Validity (the shared contract check `checkPrediction` from `@aeos/contracts`):
- the record validates against `aeos.impact-prediction/v1`;
- `seal.digest` matches the record's content;
- every `covers` / `would_detect` id refers to a predicted effect or invariant
  in the record.

Quality rubric (skill-specific, on top of validity):
- every `high` likelihood effect has at least one evidence reference;
- at medium risk and above, every predicted effect has an existing or a
  planned test.

## Example

See [references/prediction-example.json](references/prediction-example.json).
