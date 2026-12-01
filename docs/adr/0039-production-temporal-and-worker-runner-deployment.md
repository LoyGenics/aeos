# ADR-0039: Production Temporal and workflow worker runner deployment

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (DEPLOY workstream; integration lead to accept)
- Implements: deployment of [ADR-0009](0009-durable-workflows-temporal.md) (Temporal) and [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (worker bridge) · Keeps: [ADR-0017](0017-execution-requests-from-the-manager-ui.md) (worker polls, no inbound endpoint), [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) (command sandbox, sandboxed Bash), [ADR-0023](0023-scheduled-operations-and-technology-radar.md) (scheduler lives in the worker)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- `docker-compose.coolify.yml` deployed PostgreSQL 18, core-api and manager-web only.
  Its header said Temporal and the worker were "not included yet". Local development
  uses the Temporal CLI dev server (`temporalio/temporal:1.10.1`, embedded server
  1.32.2, SQLite file), which the compose file itself labels "Not for production".
- core-api needs no second process: no Active Job adapter is configured and nothing
  calls `perform_later`; `Governance::OutboxRelay` has no caller (the SSE stream and
  event-triggered schedules read `outbox_events` directly); schedules are claimed by the
  worker's scheduler loop (ADR-0023). Puma is the only core-api process. Scheduled
  operations (daily expiry sweep, lesson staleness, radar scans) therefore fire only
  while a worker runs.
- The worker (`services/workflow-worker`, Node 26 running TypeScript from the checkout)
  needs, on one host: the provider CLIs logged in by the owner (Claude Code keeps an
  OAuth login in the user's keychain or home directory unless `ANTHROPIC_API_KEY` is
  set), a Docker daemon for the per-command sandbox (`docker run … -v <worktree>:/workspace`,
  host paths), the target repositories on local disk (`repositories.local.json`, absolute
  paths), the AEOS checkout itself (`governance/` for standards, radar key `aeos`), and
  Claude Code's native Bash sandbox (Seatbelt on macOS, bubblewrap on Linux).
- `workerSecretPaths()` denies sandboxed Bash reads of
  `services/workflow-worker/.env.local`, core-api `tmp/` and keys, plus the repository
  registry file. A token file anywhere else is readable by agent commands running as the
  worker's user.
- `aeos:workflow_worker:provision` wrote `../workflow-worker/.env.local` relative to
  core-api. In the production image that directory does not exist and `/app/services`
  belongs to root: the task failed with `EACCES` (observed), after rotating the token.
- `temporalio/server:1.32.2` reads its configuration from environment variables through
  an embedded template, ships no dynamic config file and refuses to start without one
  (observed). `temporalio/admin-tools:1.32.2` carries `temporal-sql-tool` 1.32.2, the
  PostgreSQL schemas (main 1.19, visibility 1.14) and the `temporal` CLI. Running
  `create-database`, `setup-schema -v 0.0` and `update-schema` twice against PostgreSQL 18
  succeeded both times; the second pass changed nothing (observed).
- `temporalio/auto-setup` (last pulled here at 1.29.7) runs `auto-setup.sh` on every
  start: it creates databases, migrates the schema and registers a namespace with 24 h
  retention plus seven `Custom*Field` test search attributes. Its 1.32 equivalent was
  not checked.

## Decision

### 1. Temporal in the production stack, PostgreSQL-backed, loopback only

`docker-compose.coolify.yml` gains three services:

- `temporal-postgres` (`postgres:18`, volume `temporal-postgres-data`, Coolify-generated
  `SERVICE_USER_TEMPORALDB` / `SERVICE_PASSWORD_TEMPORALDB`), separate from the core
  database so Temporal load, schema upgrades and restores never touch
  `aeos_core_production`, and each has its own backup.
- `temporal-admin-tools` (`temporalio/admin-tools:1.32.2`): applies the schema to
  `temporal` and `temporal_visibility` (idempotent, forward-only), reports healthy, waits
  for the server, registers namespace `default` once (retention
  `TEMPORAL_NAMESPACE_RETENTION`, default 720 h: workflow histories are execution evidence,
  core-api keeps the record), then stays up as the operator shell for `temporal` and
  `temporal-sql-tool`.
- `temporal` (`temporalio/server:1.32.2`, the same server version the dev CLI image
  embeds): starts after the schema step, with an empty dynamic config file created at
  start, `NUM_HISTORY_SHARDS=4` (fixed for the life of the cluster), and
  `TEMPORAL_ALLOW_NO_AUTH=true` stated explicitly. The frontend port is published on
  `127.0.0.1:${TEMPORAL_HOST_PORT:-7233}` only, never on a public interface.

Versions are pinned by tag; the admin-tools tag must equal the server tag. Upgrading
Temporal means bumping both tags together after a backup (docs/runbooks/OPERATIONS.md).

### 2. The worker runs on an operator runner host as a native service (option a)

- The full worker (Temporal worker, execution-request dispatcher, scheduler) runs as a
  service of a dedicated user on a runner host: a systemd unit on Linux, a per-user
  launchd LaunchAgent on macOS (`services/workflow-worker/deploy/`). Restart always,
  SIGTERM with a 120 s stop timeout. No secret is in a template.
- The token and keys stay in `services/workflow-worker/.env.local` of the checkout
  (mode 0600), read with `node --env-file=.env.local`, so the existing sandboxed-Bash deny
  list keeps covering them. Moving them to `/etc` would silently lose that protection.
- The runner reaches core-api over HTTPS through the public origin and Temporal through
  the server's loopback: directly when it runs on the server, or through an SSH tunnel
  unit whose key is restricted to `permitopen="127.0.0.1:7233"`. Nothing on the runner
  accepts inbound connections (ADR-0017).
- A separate runner host is recommended over the Coolify server: agent-written commands
  then never run beside production containers, and the server's Docker socket (root
  equivalent) is never given to the worker user.
- `aeos:workflow_worker:provision` gains `ENV_FILE=path` and opens the file before
  rotating, so it works in the production image (`ENV_FILE=tmp/workflow-worker.env`,
  copied off with `docker exec … cat`, then deleted). `aeos:tokens:revoke` (by prefix, or
  principal and name) revokes tokens with an audit event, for leaked API tokens.

### 3. No worker container image (option b not built)

A container image limited to HTTP planning cannot execute a Software Work Order: the
engineer session is a CLI, and `prepareSoftwareWorkOrder` fails closed
(`CommandIsolationUnavailable`) without a usable Docker daemon. Giving a container the
host Docker socket would hand it root on that host, and the sandbox's bind mounts use
host paths, which a containerised worker's worktrees do not have. Claude Code's
bubblewrap sandbox also needs user namespaces that an unprivileged container normally
lacks. The only part that would run in a container is the scheduler (`cli scheduler`, no
Temporal, no provider calls), which the runner already hosts.

## Alternatives considered

- **Temporal CLI dev server in production** (`server start-dev` with a SQLite file on a
  volume): one container and already pinned, but single-process SQLite storage, no
  separate schema step, and the image labels itself as not for production. Rejected.
- **`temporalio/auto-setup`**: one image, but schema migration happens implicitly on every
  start (an image bump migrates without the backup step), test search attributes and 24 h
  retention by default. Rejected for production.
- **Temporal tables in the core PostgreSQL** (second database on `postgres`): one
  container less, but Temporal's connection pool, vacuum load and restores would share the
  system of record's instance, and a core restore would need care not to touch Temporal.
- **Temporal Cloud or mTLS-authenticated public frontend**: removes the tunnel, but adds an
  external service and certificate management for a single-owner deployment. Revisit
  when several runner hosts or a team need it.
- **Temporal Web UI in the stack**: no authentication in this setup; the `temporal` CLI in
  `temporal-admin-tools` covers list, describe, cancel, terminate and task-queue checks.
- **Worker on the Coolify server as a systemd unit**: supported by the same templates (no
  tunnel), but agent sessions and command containers would share the production host and
  its Docker daemon.
- **Env file under `/etc/aeos`**: conventional for services, but outside the sandboxed-Bash
  deny list (see Context). Would need a change to `workerSecretPaths()` first.

## Consequences

- One stack holds the system of record and the workflow engine; four PostgreSQL databases
  in two containers are backed up by one script (`aeos-backup` in OPERATIONS.md).
- Temporal adds a server process, an idle admin-tools container and a second PostgreSQL
  to the server. Memory and CPU were not measured on a production-sized host.
- The worker host must stay online for runs and for scheduled operations. A laptop that
  sleeps delays schedules: missed run times collapse into one catch-up firing (ADR-0023).
- The API token of the worker expires after 90 days (`ApiToken::DEFAULT_TTL`); re-running
  provision before expiry is an operational duty.
- Container image versions of Temporal are not tracked by the Technology Radar (its
  toolchain map knows only `temporalio/temporal`).
- Executed locally (Docker 28.5.1, project `aeos-deploy-drill`, throw-away credentials):
  `docker compose config`; all six services healthy; cluster `SERVING`, 4 shards,
  postgres12 persistence and visibility; namespace `default` with 2592000 s retention;
  `create_admin`; provision with `ENV_FILE` in the production image; worker connected
  through the loopback port, polled, and drained to exit 0 on SIGTERM; scheduler tick;
  token rotation and revocation; Temporal and core backups and restores (row counts equal
  in 66 core tables, 40 Temporal tables, 3 visibility tables); append-only trigger active
  after restore. `plutil -lint` and `systemd-analyze verify` passed for the templates.

## What is NOT claimed

- Nothing was deployed to Coolify. Coolify's handling of a loopback `ports:` entry, of
  the long-running admin-tools service and of the `SERVICE_*_TEMPORALDB` variables is
  expected from its Docker Compose build pack, not observed.
- The systemd and launchd units were not run as services; the worker was started with
  the same `node --env-file=… src/worker.ts` command from a helper. The SSH tunnel units
  were not exercised. No provider CLI was probed or logged in; no Work Order ran.
- Worker crash recovery (heartbeat timeout, `abandonRuns`) is described from the code
  (`workflows.ts`, `activities.ts`), not reproduced in the drill.
- Temporal 1.32.2 on PostgreSQL 18 ran for one drill, not under load or across an
  upgrade from an earlier schema version.

## Revisit when

- A second runner host, a team operator or a compliance need requires authenticated
  Temporal access (mTLS or Temporal Cloud).
- Scheduled operations must fire while the runner is offline (then run `cli scheduler`
  on an always-on host, or build the scheduler image deferred in §3).
- `workerSecretPaths()` learns the configured env file path (then `/etc` layouts are safe).
- Temporal publishes a server release whose schema changes require a migration window.
