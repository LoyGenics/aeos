# Execution contracts (prepared for Milestones 3–4)

These contracts exist as validated JSON Schemas with examples and tests in
`packages/contracts`. No execution code exists yet; nothing here is claimed as
implemented.

## Work Order — `schemas/work/work-order.v1.schema.json`

The business contract for actionable work: requester, lead company, required
capabilities, requirements (`REQ-n`), acceptance criteria (`AC-n`, each with a
verification method and the concrete evidence QA must inspect), deliverables,
dependencies, budget, deadline, risk classification and domains, approval
policy (with `independent_review_required`), responsible unit/agent, execution
and evaluation references. Parent/child Work Orders via `parent_work_order_id`.

Runaway protection is part of the contract, not an afterthought: `budget`
requires `limit` (decimal string — money is never a float), `max_retries` (≤10),
`max_rework_cycles` (≤10), `max_delegation_depth` (≤5) and
`max_wall_clock_minutes`.

## Work Order lifecycle — `schemas/work/work-order-lifecycle.v1.json`

`draft → clarifying → ready → approved → queued → running → review → accepted → delivered`
plus `blocked`, `failed`, `rework_required`, `rejected`, `cancelled`.
Transitions are data (from, to, event, flags such as `requires_approval`,
`requires_independent_reviewer`, `counts_against`). Contract tests verify that
states match the Work Order schema, there are no transitions out of terminal
states, and every state can reach a terminal state.

## Execution backend descriptor — `schemas/execution/execution-backend.v1.schema.json`

Describes one backend under one of two contracts:
- `model_execution` — direct model calls (reasoning, extraction, generation).
- `agent_session` — a complete agent environment operating on a workspace
  (Claude Code CLI, Codex CLI, internal runtime).

Fields: integration kind, **availability with evidence** (`unverified` until
claims are backed by URLs or reproducible commands), authentication methods and
**credential boundary** (`runner_local` for subscription logins — the control
plane never copies them), execution modes, workspace isolation
(`concurrent_writers` is always false), tools, structured events, session
continuity/interruption, model selection and pinning, usage telemetry quality
(`actual|estimated|allocated_subscription|none`), limits, and terms
(`unattended_use` must be `permitted` with sources before unattended dispatch).

Example: `examples/execution-backend.v1/claude-code-cli.json` — flags verified
from the local `claude --help` (2.1.311); end-to-end dispatch and terms are
`unverified`.

## Experience contracts — `schemas/experience/` (Amendment v1.3, ADR-0012)

All three use canonical formats so seals and digests survive Ruby ↔ TypeScript
round trips: UTC timestamps to the second, ±(2^53 − 1) integers, normalized
decimal strings, `sha256:<hex>` digests. Sealed documents are stored verbatim.

- `impact-prediction.v1` — pre-action impact prediction: targets, predicted
  effects with likelihood/confidence and evidence refs, invariants at risk,
  existing and missing tests, uncertainty; nullable `company_id`/`agent_id`.
  Depth proportional to risk (schema rules). Sealed with
  `sha256-canonical-json` (detects edits after receipt; the runtime trust anchor
  is core-api's append-only `received_at`, Milestone 3); corrections set
  `supersedes` (id + digest).
- `execution-metadata.v1` — research-grade metadata for every execution
  (backend, model requested/resolved/pinned with allow-listed parameter names,
  harness, memory mode, injected experience refs pinned by version and digest,
  `skip_experience`, standards lock digest, repository revision, environment,
  budgets aligned with `work-order.v1`, usage with measurement quality, source,
  required cost phase and `rate_card_ref` for estimates, research fields with
  conditional requirements).
- `experience-episode.v1` — identity `(id, version)`, sealed; `governing_risk`;
  problem, sealed prediction refs (with optional `received_at`), timeline,
  evidence with `produced_by` and `paired_runs`, relations with evidence levels
  and `asserted_by`, `prediction_assessments` (materialized / not materialized /
  unpredicted), regressions, outcome with an independent verifier, candidate
  lessons, episode-level usage, access, retention, redaction, provenance.

Invariants JSON Schema cannot express are implemented once in
`@aeos/contracts` (`src/experience.ts`: `checkPrediction`,
`checkExecutionMetadata`, `checkEpisode`, stable problem codes) and pinned by
violation fixtures (`examples/invariant-violations/`). The Ruby port is a
Milestone 3 deliverable. Synthetic fixtures under `examples/` are marked
`data_origin: synthetic_fixture`. No producer exists yet.

## Next (Milestone 3)
`agent-run-request.v1` / `agent-run-result.v1` (portable handoff package:
requirements, repo ref, patch, artifacts, test evidence, usage with
actual/estimated flags) embedding `execution-metadata.v1` and prediction refs,
Work Order tables + state machine in Rails, Temporal spike (ADR-0009), Ruby
port of the experience invariants, append-only prediction storage with
`received_at`.
