# ADR-0009: Temporal for durable Work Order execution

- Status: Accepted 2026-11-28 — bridge and worker design in [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (originally Proposed)
- Date: 2026-11-22

## Context
Work Orders need durable orchestration: dependency graphs, human approval
checkpoints, cancellation, timeouts, bounded retries, idempotency and workflow
versioning (master prompt §3.3).

Verified on 2026-11-22: `temporalio` Ruby gem 1.11.0 publishes native builds for
arm64-darwin and x86_64/aarch64-linux; `@temporalio/client` 1.26.0 on npm. The
`temporal` CLI (dev server) is **not** installed locally.

## Decision (proposed)
- Workflows and activities are implemented in TypeScript workers
  (`services/workflow-worker`), the primary agent-runtime language.
- Rails starts/signals/queries workflows through the Temporal client (Ruby SDK or
  a thin TS bridge — decided after a spike), and remains the owner of Work Order
  state; workflow history is execution evidence, not the business record.
- The Work Order state machine in `packages/contracts` is the shared definition.
- Local development adds Temporal as an opt-in Docker Compose profile.

## Alternatives considered
- Solid Queue/Active Job only: fine for short jobs, not for multi-day workflows
  with human checkpoints and versioning.
- Custom state machine + cron: re-implements durability poorly.

## Revisit when
The M3 spike shows the Ruby SDK or operational cost to be unsuitable.
