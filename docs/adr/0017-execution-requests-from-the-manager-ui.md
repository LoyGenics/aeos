# ADR-0017: Execution requests from the manager UI

- Status: Accepted
- Date: 2026-11-28
- Deciders: Principal Architect
- Extends: [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (worker bridge) · Keeps: [ADR-0009](0009-durable-workflows-temporal.md) (Rails owns Work Order state)

## Context

ADR-0016 shipped the workflow worker with an operator CLI as the only way to start
a run, and listed "Rails cannot start workflows yet" as a gap. The manager needs to
start AI execution of an approved Work Order from the Work Order page.

Two forces shape the design:

- A run executes agent sessions and verification commands **on the worker host**.
  If the web request could carry a repository path or a command, any manager with
  a browser session could run arbitrary programs there.
- core-api must stay the system of record and must not need a Temporal client or a
  Ruby Temporal dependency for this.

## Decision

1. **`execution_requests` table** (tenant-scoped, composite foreign keys, status
   `queued → claimed → started` or `rejected`, at most one active request per Work
   Order, audited transitions). Endpoints:
   - `POST /api/v1/work_orders/{key}/execution_requests` — human principals with
     manage rights on the company, only for Work Orders in `approved` or `queued`.
     The body names a **repository key**, the four agents (business analyst,
     architect, engineer, independent QA — all different) and an optional model.
   - `GET /api/v1/execution_requests` — visible requests.
   - `POST …/{id}/claim`, `…/start`, `…/reject` — **service principals only**
     (workflow workers); only the claiming worker can mark a request started.
2. **Worker dispatcher** (`services/workflow-worker/src/dispatcher.ts`) polls queued
   requests every 10 s. It resolves the repository key in an operator-local,
   git-ignored registry (`repositories.local.json`: absolute path, repository ref,
   verification commands). Unknown keys are rejected with a reason. Known keys are
   claimed and started as `softwareWorkOrderWorkflow` with workflow id
   `execution-request-<id>` and run ids derived from the request id (RFC 9562 v8
   UUIDs), so a crash between claim and start is recovered on the next tick without
   duplicate runs.
3. Runs requested from the UI count as **supervised**: a person asked for them and
   follows them on the Work Order page. Acceptance remains a separate human step.
4. **Manager UI**: a "Run with AI agents" panel on the Work Order detail page
   (repository key, agents defaulted to the first agent of each role in the
   company, model) that lists requests and polls only while one is waiting.

## Alternatives considered

- **Rails starts the workflow with the Ruby `temporalio` gem:** adds a native
  dependency and still needs a way to keep paths and commands off the web
  request; the queue keeps core-api Temporal-free.
- **Send repository path and commands in the request:** rejected (remote command
  execution on the worker host through the browser).
- **Worker polls Work Orders in `approved`:** no explicit human intent to run, no
  place to record which agents and repository were chosen.
- **Push from core-api to the worker (webhook):** the worker runs on a laptop or a
  private host and should not expose an inbound endpoint.

## Consequences

- People can start AI execution from the UI; every request, claim, start and
  rejection is audited and visible.
- A request stays `queued` until a worker with that repository registered is
  running; the UI says so instead of pretending work started.
- Up to 10 s of dispatch latency; acceptable for multi-minute runs.

## Revisit when

- Several workers serve different repositories (route by worker capability).
- Repositories are managed centrally (registry in core-api with reviewed commands).
- The UI needs to cancel a running workflow (signal through the worker).
