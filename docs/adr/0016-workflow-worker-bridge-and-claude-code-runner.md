# ADR-0016: Workflow worker bridge and the Claude Code BYOR runner

- Status: Accepted
- Date: 2026-11-28
- Deciders: Principal Architect
- Accepts: [ADR-0009](0009-durable-workflows-temporal.md) (Temporal; bridge decided here) · Implements part of: [ADR-0010](0010-execution-adapters-and-byor.md) (first real `agent_session` backend)

## Context

Verified on 2026-11-28:

- `temporalio/temporal:1.10.1` (official Temporal CLI image, entrypoint `temporal`,
  non-root user `temporal`) runs `server start-dev` under Docker Compose and reports
  healthy (`temporal operator cluster health`). The Temporal TypeScript SDK is
  1.27.0 on npm; its native core bridge loads on Node 26 / darwin-arm64.
- `claude` 2.1.311 runs headless with `-p --output-format stream-json --verbose`
  and with `--output-format json --json-schema …`, which returns `structured_output`,
  per-model `modelUsage`, token `usage` and a client-computed `total_cost_usd`.
  It supports `--permission-mode dontAsk`, `--permission-prompts none`,
  `--allowedTools/--disallowedTools`, `--strict-mcp-config`, `--setting-sources`,
  `--disable-slash-commands`, `--no-session-persistence` and `--bare` (API key only;
  OAuth logins are not read in bare mode).
- core-api already records runs (`POST /api/v1/agent_runs`, `…/complete`,
  `…/cancel`), episodes (`POST /api/v1/experience/episodes`) and Work Order
  transitions, and resolves the standards lock digest itself. It had no process
  that actually executed a run.

ADR-0009 left open how Rails starts workflows ("Ruby SDK or a thin TS bridge —
decided after a spike").

## Decision

1. **`services/workflow-worker` (`@aeos/workflow-worker`)** hosts the Temporal worker
   and a starter CLI. Workflow `softwareWorkOrderWorkflow` runs three activities:
   - `prepareSoftwareWorkOrder` (retried): reads the work order, agents, registry
     and backends from core-api; enforces the gates below; assembles the
     `context-packet.v1` with `@aeos/context-intelligence`; registers the engineer
     run (`claude-code-cli`) and the independent QA run (`deterministic-local-runner`)
     with ids allocated by the starter (idempotent on retry); moves the Work Order
     `approved → queued → running`.
   - `executeVerticalSlice` (never retried, heartbeating, cancellable): runs the
     existing `runSoftwareCompanyVerticalSlice` with Claude-backed Business Analyst
     and Solution Architect (read-only structured calls) and the Claude Code engineer
     session, then the before/after regression check and independent QA.
   - `recordSliceOutcome` (retried, idempotent): completes both runs with the real
     execution metadata, records the experience episode, and moves the Work Order to
     `review` (or `failed`). **The worker never accepts work**: `review → accepted`
     stays with an independent human reviewer.
   On failure or cancellation before an engineer outcome exists, `abandonRuns`
   cancels the runs and fails the Work Order; nothing is deleted.
2. **Bridge direction:** the worker calls core-api over HTTP with a bearer token of
   a dedicated `service` principal holding only `company_manager` grants
   (`bin/rails aeos:workflow_worker:provision`, token written to a git-ignored
   `.env.local`, rotated on re-run). Runs are started by an operator with
   `pnpm --filter @aeos/workflow-worker cli start-run`. Rails does not start
   workflows yet; no Ruby Temporal dependency is added.
3. **Gates (fail closed, non-retryable):** the Work Order must be approved by a
   person (`approved`, `queued` or `running`); it must be `low` risk until the Claude
   adapter can prepare a sealed impact prediction; QA must be a different agent from
   the engineer; and while `claude-code-cli` is not `available` with
   `unattended_use: permitted`, a run must be started with `--supervised`.
4. **Claude Code runner (`@aeos/execution`):** `ClaudeCodeSessionAdapter` maps AEOS
   tools to an explicit allow-list (`file_read → Read,Glob,Grep`,
   `file_edit → Edit,Write`, `shell → Bash`, `git →` read-only git), denies
   everything else and network tools unless egress is unrestricted, disables user
   MCP servers, settings, hooks, slash commands and saved sessions, and passes a
   minimal environment (PATH, HOME, LANG, TMPDIR, USER, plus `ANTHROPIC_API_KEY` only
   when configured). Planning agents get `Read,Glob,Grep` only. The architect cannot
   author commands: it selects, by index, from operator-approved verification
   commands. Provider token counts are recorded as `actual`/`provider_telemetry`;
   `total_cost_usd` as `estimated`/`runner_measurement`.
5. **Backend descriptors** come from the honest probe
   (`cli probe-backends`), registered by an administrator with
   `bin/rails "aeos:execution_backends:register[file]"` (upsert + audit event).
   `--verified-run RUN_ID` may mark `claude-code-cli` `available` only after core-api
   shows that run completed; `terms.unattended_use` always stays `unverified`.
6. Local Temporal is the opt-in Compose profile `temporal`; CI starts the same image
   with `docker run` (service containers cannot pass arguments) and runs the
   workflow end-to-end test against it.

## Alternatives considered

- **Ruby `temporalio` gem in core-api** to start workflows from Rails: adds a native
  dependency and a second Temporal client before any Rails-side trigger exists.
  Deferred until the manager UI starts runs.
- **Worker polling core-api for queued runs:** needs a dispatch-request concept the
  API does not have and makes the run id allocation racy.
- **Temporal HTTP API from Rails:** less documented, and still needs a worker.
- **Running Claude Code with `--dangerously-skip-permissions`:** rejected; the
  explicit allow-list plus `dontAsk` keeps the tool boundary auditable.
- **Letting the architect write verification commands:** model-authored argv would
  execute on the host; selection from an approved list removes that path.

## Consequences

- Positive: real execution exists end to end with core-api as the system of record;
  every run, outcome, episode and transition is auditable; tests cover the
  activities (fake core-api + fake CLI) and the workflow on a real Temporal server.
- Known gaps at acceptance, since closed: planning calls are recorded as agent runs,
  the adapter prepares sealed impact predictions (low to high risk run; critical is
  refused), and the manager UI starts runs (ADR-0017). Still open: worktree isolation is a git worktree on the host, not a container, so `Bash` can
  still reach the network — egress `denied` only removes WebFetch/WebSearch.
- The worker removes credentials from `process.env` after loading configuration,
  because verification commands run agent-written code with that environment.
- Each engineer revision is pinned at `refs/aeos/runs/<engineer run id>` in the target
  repository (added 2026-11-29). The worktree is detached and removed after the run,
  so before this the revision under review was unreachable: `git gc` could prune it
  and an accepted Work Order had nothing to merge. Merging an accepted revision stays
  a person's step (`git merge refs/aeos/runs/<id>`); the worker never merges.

## Revisit when

- The manager UI should start runs (add a Rails-side starter, likely the Ruby SDK).
- The Claude adapter can prepare sealed impact predictions (lift the low-risk gate).
- Provider terms for unattended subscription use are verified (record `permitted`
  with source URLs) or an API key is configured for unattended runs.
- Container or microVM isolation is available for agent sessions.

## Amendment (2026-11-29, W12): run heartbeats to core-api

Long runs were projected as `stale` (ADR-0014) because the worker reported nothing to
core-api between registering runs and completing them (GAP C-6.4-04).

- **Endpoint.** `POST /api/v1/agent_runs/:id/heartbeat` (service principals with manage
  rights on the run's company only; people are refused so a browser never keeps a run
  looking alive) moves `heartbeat_at`, which the world projection and the agents'
  activity snapshot already read as the latest evidence time. Beats closer than 5 s are
  coalesced; terminal runs are refused (422). It writes no outbox or audit event: it is
  liveness, not output, and `last_evidence_event_id` keeps pointing at the last real event.
- **Worker.** `executeVerticalSlice` starts `runHeartbeat.ts` next to the Temporal
  heartbeat: every `AEOS_RUN_HEARTBEAT_MS` (default 30 s, bounded 10–60 s) one beat per
  run of the slice that is still active, never two beats in flight; runs core-api reports
  as terminal or unknown are dropped, transient errors retried next interval; failures
  never fail the activity; it stops when the activity ends. With the 120 s threshold a run
  turns `stale` only after about four missed beats.
- **Limitation.** All four runs of a slice are registered `running` when it starts and the
  planning runs are completed when the outcome is recorded, so the business analyst and
  architect also show as live until then. Heartbeats say the executor holding those runs
  is alive, not which agent is producing output; completing planning runs at the end of
  their stage would make that precise.
- Alternatives considered: an outbox event per heartbeat (would grow the outbox and the
  SSE stream by one event per run every 30 s for no new fact); raising the staleness
  threshold (would hide a dead worker for longer); reusing Temporal's activity heartbeat
  (core-api cannot see it).
