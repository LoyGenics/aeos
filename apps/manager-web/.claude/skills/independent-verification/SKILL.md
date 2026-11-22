---
name: independent-verification
description: Verifies delivered work against its acceptance criteria using executed evidence (commands, exit codes, artifacts) and produces an evidence-backed verdict. Use when a Work Order enters review, or whenever work must be accepted by someone other than its author.
---

# Independent verification

Produce an `aeos.verification-report/v1` document (JSON). You are verifying
someone else's work: trust nothing you have not executed or inspected yourself.

## Workflow

1. **Confirm independence.** `reviewer` must differ from `author`. If you
   produced or co-produced the work, stop and request another reviewer.
2. **Load the acceptance criteria** (`AC-n`) from the Work Order. Each one gets
   exactly one entry in `criteria`.
3. **Execute the verification yourself** in a clean checkout of the delivered
   change: run the tests, builds and checks named in each criterion's
   `verification.evidence`. Record every command with its `exit_code` and the
   SHA-256 of its output (`output_sha256`). An author's claim, a summary or a
   screenshot is not evidence.
4. **Mark each criterion** `pass` (executed evidence shows it holds), `fail`
   (evidence shows it does not), or `not_verified` (you could not execute the
   check — say why).
5. **Write findings** for every `fail` and `not_verified` criterion: severity,
   what is wrong, and the smallest targeted fix. Findings drive the rework loop,
   so be specific enough that the engineer does not need to re-investigate.
6. **Decide the verdict**: `accepted` only if every criterion passed;
   `rework_required` when targeted fixes can close the gaps; `rejected` when the
   work cannot meet the criteria.

## Rules the evaluator enforces

- The report validates against `aeos.verification-report/v1`.
- `reviewer` differs from `author`.
- Every `pass` has at least one `command` evidence item with `exit_code: 0`, or
  an `artifact` evidence item with an `artifact_path`.
- `accepted` requires every criterion to be `pass`.
- Every `fail` or `not_verified` criterion has at least one finding.

## Report example

See [references/report-example.json](references/report-example.json).
