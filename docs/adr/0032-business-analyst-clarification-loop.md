# ADR-0032: Business Analyst clarification loop

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (v5.1 workstream CLAR; integration lead to accept)
- Closes (when accepted and integrated): GAP C-7.3-02 "No interactive clarification" · Extends: [ADR-0025](0025-enterprise-operations-lifecycle.md) (operator-entered requests), [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (worker reports to core-api), [ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md) (workflow budget ledger, skill evaluations on real outputs) · Keeps: [ADR-0012](0012-continual-experiential-intelligence.md) (agents never approve), [ADR-0013](0013-context-intelligence-and-token-economics.md) (requester text is quoted data), [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) amendment 1 (quoted requester text), [ADR-0031](0031-consequence-chains-and-lesson-expiry.md) §2 (disclosure checks)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- The Business Analyst (`ClaudeBusinessAnalyst.analyze`, `packages/execution/src/claudeAgents.ts`)
  returns `aeos.requirements-analysis/v1` with `open_questions[{question, blocking, answer}]`.
  Nothing reads them: the vertical slice (`runSoftwareCompanyVerticalSlice`) always continues
  to the Solution Architect, the engineer session and QA, and spends their model budget on
  requirements the analyst itself said were not settled.
- The Work Order lifecycle already has `clarifying` and the transitions
  `draft→clarifying`, `clarifying→ready`, `ready→clarifying`, `running→blocked`,
  `blocked→clarifying` and `blocked→queued`. People set them by hand; no worker step drives
  them, and nothing records what is being clarified.
- There are no customer principals (C-7.3-01 stays out of scope): operators enter customer
  requests (ADR-0025). The person who can answer is a human principal allowed to change the
  Work Order (company manager rights), normally its requester.
- A Work Order's `before_execution` approval is requested once, when it first reaches
  `ready`, and an approved approval is reused by every later `approve` transition.
- The BA run's execution metadata already carries the canonical digest of the analysis it
  produced: the `requirements_analysis` skill evaluation (ADR-0030) records `subject_digest`
  for every BA call, computed over the redacted output the slice uses.

## Decision

### 1. Clarification records (core-api, Work Management)

Table `work_order_clarifications`, append-only (database trigger, `Governance::AppendOnlyGuard`):

| Column | Meaning |
|---|---|
| `enterprise_id`, `work_order_id` | tenant and Work Order (composite FK `(work_order_id, enterprise_id)`) |
| `sequence` | question number within the Work Order, shown as `Q-n` |
| `revision`, `supersedes_clarification_id` | revision 1 is the question as asked; every later revision supersedes the previous one (composite FK, unique) |
| `question`, `blocking`, `asked_by_agent_run_id`, `analysis_digest`, `asked_at` | the question, copied unchanged into every revision |
| `answer`, `answered_by_principal_id`, `answered_at` | null on revision 1, set on every later revision |

Rows are never updated or deleted. Answering, or correcting an answer, inserts the next
revision that supersedes the current one; `(work_order_id, sequence, revision)` and
`supersedes_clarification_id` are unique, so two concurrent answers cannot both become
current. Check constraints: revision 1 has no answer and supersedes nothing, later revisions
have an answer, a principal, a time and a superseded row; question 5–1000 characters, answer
1–4000 characters; digest format.

**Recording questions** — `POST /api/v1/work_orders/{key}/clarifications`, service
principals only (the worker that ran the analyst); a person never records a question an
agent did not ask. Body: `agent_run_id` and the `requirements_analysis` document. core-api
requires that:

- the run is a `completed` run of this Work Order, visible to the principal;
- the document validates against `requirements-analysis.v1`;
- the run's recorded execution metadata has a `requirements_analysis` skill evaluation whose
  `subject_digest` equals the document's canonical digest (`clarification-analysis-not-recorded`
  otherwise). The questions are therefore the output that run recorded, not text the caller
  chose;
- the Work Order is `draft`, `clarifying`, `running` or `blocked`.

The questions are the document's open questions without an answer (a question the analyst
answered itself, from an earlier requester answer or an assumption, is part of the analysis,
not a question to the requester). At most 10 are recorded per analysis, blocking first; the
response reports how many were omitted. Each must be at most 1000 characters
(`clarification-invalid`), and a Work Order holds at most 20 open questions
(`clarification-open-limit`). Replays are idempotent: a question with the same text, from the
same run or still open from an earlier run, is returned instead of recorded again.

**Answering** — `POST /api/v1/work_orders/{key}/clarifications/{id}/answer`, human
principals with transition rights on the Work Order (`WorkOrderPolicy#answer_clarification?`);
service and AI principals get 403. Only the current revision can be answered
(`clarification-superseded`), and only while the Work Order is `draft`, `clarifying` or
`blocked` (`clarification-closed`): changing requirements of a Work Order that is ready,
approved or running needs `reopen_clarification` or a block first.

**Listing** — `GET /api/v1/work_orders/{key}/clarifications`: the current revision of every
question with its earlier revisions, who asked (run and agent) and who answered, plus
`meta.open_count`, `open_blocking_count`, `blocked_for_clarification`, `latest_answer_at` and
`can_answer` (the policy decision for the caller, so the UI offers the form only to people
who may use it).

**Events and audit.** `work_order.clarification_requested` (one per recorded question) and
`work_order.clarification_answered` (one per answer revision) carry ids, sequence, revision,
blocking and the asking run or answering principal — never question or answer text (the
envelope rule: no content in events). Audit actions of the same names.

### 2. Lifecycle gates (core-api, `WorkManagement::Lifecycle`)

- **Into `ready`** (`mark_ready` from `draft` or `clarifying`, `unblock` to `ready`) is refused
  while a blocking question is open: 422, problem type `work-order-clarification-required`,
  the open questions in `errors.clarifications`.
- **Blocked for clarification.** `work_order_transitions` gains `reason_code`
  (`clarification_required` is the only value). It is accepted only with event `block` and
  only while at least one blocking question is open, so the state is always backed by a
  recorded question. A Work Order whose current block has that code unblocks only to
  `clarifying` (or is cancelled): the requirements changed, so it must pass `ready` and approval
  again. `work_order.state_changed` and `work_order.blocked` carry `reason_code`, and the Work
  Order detail serializes `blocked_reason_code`.
- **Approval again.** An approved `before_execution` approval resolved before the latest
  clarification answer no longer counts: reaching `ready` requests a new one, and `approve`
  needs an approval resolved after that answer. Approval stays a person's decision (ADR-0018).

### 3. Slice behaviour (`@aeos/execution`, workflow worker)

- `runSoftwareCompanyVerticalSlice` validates the analyst's output and then throws
  `ClarificationRequiredError` (stage `business_analyst`) when any blocking question has no
  answer. It carries the redacted analysis, its digest and the questions. Nothing after the
  analyst runs: no Architect, prediction, engineer or QA call is made, no engineer worktree is
  created, and the workflow budget ledger has a single reconciled BA entry.
- `executeVerticalSlice` returns the outcome `clarification_required` (planning calls, ledger,
  analysis). `recordSliceOutcome` then: completes the BA run with its real usage, the ledger
  and the skill evaluation; cancels the Architect, engineer and QA runs with the reason
  "Not executed: the business analyst asked N blocking question(s) …"; posts the questions;
  and moves the Work Order `running → blocked` with `reason_code: clarification_required`.
  Every step is idempotent, so a retried activity records nothing twice. If core-api refuses
  the questions (for example a registry without the requirements-analysis skill records no
  analysis digest), the worker fails the Work Order with the refusal as the reason instead of
  blocking it without recorded questions.
- When the slice proceeds, unanswered non-blocking questions are posted too (a refusal is
  logged, never a workflow failure), so the requester can answer them before a later run.

### 4. Answers reach the next analyst as quoted requester data

`prepareSoftwareWorkOrder` reads the answered questions (current revision) and adds them to the
Work Order context (`WorkOrderContextInput.clarifications`, part of the `work_order` item's
digest when present, so packets without clarifications keep their digest) and to the analyst's
`WorkOrderBrief`. The context block renders them under "Clarifications (requester answers to
analyst questions)" with the same `| `-prefixed, delimiter-escaped quoting as every requester
field; the prompt without a context block uses `quoteRequestText`. An answer is never an
instruction: it cannot open or close the AEOS context block, start a line of the prompt or
add a trusted section (tests inject a fake `<<<END AEOS CONTEXT>>>` and a fake
"## Trusted instructions" heading). The analyst is told not to ask answered questions again.

### 5. Pre-approval analysis — designed, not built

An authorized person should be able to ask for a BA-only analysis of a `draft` or
`clarifying` Work Order, so questions are answered before approval. Design: execution requests
gain `kind` (`full_slice` default, `requirements_analysis`) — the latter allowed in `draft` and
`clarifying`, naming only the analyst; the dispatcher starts a `requirementsAnalysisWorkflow`
whose activities register one BA run, apply the same routing, supervision, budget ledger and
lesson-disclosure checks as the slice, read the repository in a read-only planning worktree
(no writes), complete the run and post its questions with the endpoint above; the Work Order
does not change state (a person moves it to `clarifying` if they wish). It is not built in
this change because the preparation activity is written for the four-run slice (it registers
four runs and moves the Work Order to `running`); splitting it cleanly is a separate change.
Until then the loop is driven by the slice itself: approve → run → blocked for clarification →
answer → clarifying → ready → approve again → run.

## Alternatives considered

- **Answer columns updated in place** (write-once). Simpler reads, but a correction would be an
  edit and the table could not be guarded append-only. Revisions keep the full history.
- **A separate answers table.** Equivalent history, two guarded tables and a join for every
  read; one table with revisions is enough because questions are never edited either.
- **The worker posts free question text.** Rejected: core-api derives the questions from the
  recorded analysis, bound to the run by its digest, like interactions are bound to the source
  run's metadata digest (ADR-0026 amendment).
- **Questions superseded by a later analysis.** Would let an agent silently withdraw a
  blocking question; only a person's answer settles one.
- **Free-text block reasons.** Parsing a reason string to decide how a Work Order may unblock
  is fragile; `reason_code` is structured and checked.
- **Staying in `running` while waiting.** Would hold the execution slot and the runs open for
  an unbounded human wait.

## Consequences

- Migration `20261201400001` (table, `reason_code` column). Contracts: two event schemas, an
  optional `reason_code` on `work_order.state_changed` / `work_order.blocked`, OpenAPI paths
  `…/clarifications`, `…/clarifications/{id}/answer`, `WorkOrderClarification`,
  `WorkOrderTransitionRequest.reason_code`, `WorkOrderTransition.reason_code`,
  `WorkOrderDetail.blocked_reason_code`.
- A Work Order that asked blocking questions costs one BA call per attempt; its approval must be
  given again after the answers.
- Clarifications depend on the registry's requirements-analysis skill evaluator for the
  analysis digest; without it core-api refuses the questions and the Work Order fails with that
  reason (fail closed).

## What is NOT claimed

- No real model run has asked a question or read an answer: everything is exercised with the
  fake Claude CLI, the fake core-api, the real core-api in Rails integration tests and jsdom UI
  tests. A Temporal end-to-end case exists but was not run in this change.
- Whether a real analyst marks the right questions as blocking, or uses answers well, is not
  measured. Quoting stops answers from changing the prompt's structure; it cannot stop a model
  from being persuaded by quoted text.
- No customer principal answers anything (C-7.3-01); operators answer on the customer's behalf.
- Pre-approval analysis (§5) is designed only.

## Revisit when

- Customer principals exist (C-7.3-01): let the requesting customer answer directly.
- Real runs show question volume or quality problems (limits, deduplication by meaning).
- The preparation activity is split, so §5 can be built.

## Amendment: QA4 review fixes (2026-12-01)

An independent AI review (QA4, not a human verification) proved these defects with failing tests; they are fixed.

- **Approval bypass through a plain block (QA4-CP-1, release-blocking).** `blocked → queued` now resumes approved work only: the block must have interrupted a queued or running order, an approval resolved after the latest answer must exist, and no blocking question may be open. Otherwise the order unblocks to clarifying or ready and is approved again; no principal can use a block to skip approval.
- **Different "unanswered" rules in the worker and core-api (QA4-RT-2).** Both now count an answer only if it has a character that is not whitespace, a separator, a control or a format character (`VISIBLE_ANSWER` in `pipeline.ts` and `WorkManagement::Clarifications`). If core-api still refuses the block, the worker fails the Work Order instead of leaving it running.
