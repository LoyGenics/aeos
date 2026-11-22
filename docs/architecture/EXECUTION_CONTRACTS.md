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

## Next (Milestone 3)
`agent-run-request.v1` / `agent-run-result.v1` (portable handoff package:
requirements, repo ref, patch, artifacts, test evidence, usage with
actual/estimated flags), Work Order tables + state machine in Rails, Temporal
spike (ADR-0009).
