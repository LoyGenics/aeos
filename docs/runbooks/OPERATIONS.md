# Operations: deploy, upgrade, back up, recover, monitor

Runbook for a deployed AEOS (`docker-compose.coolify.yml`, ADR-0039). Coolify specifics
(creating the resource, domain) are in [COOLIFY.md](COOLIFY.md); the workflow worker's
host is in [WORKFLOW_WORKER_HOST.md](WORKFLOW_WORKER_HOST.md).

**Evidence level.** Nothing here has been run on Coolify. Steps marked **(drilled)** were
executed on 2026-12-01 against the same compose file on a local Docker 28.5.1, with
throw-away credentials, compose project `aeos-deploy-drill`, `TEMPORAL_HOST_PORT=17233`
and a drill-only override publishing `web` on `127.0.0.1:18080` (see "Drill record").
Steps marked **(documented)** follow from the code and contracts but were not executed.

## What runs where

| Service | Image | Role | Data |
|---|---|---|---|
| `postgres` | `postgres:18` | System of record, `aeos_core_production` | volume `postgres-data` |
| `core-api` | built from `services/core-api/Dockerfile` | Puma; boot runs `db:prepare` (create, migrate, seed an empty DB) and `aeos:db:append_only` | none |
| `web` | built from `apps/manager-web/Dockerfile` | nginx: SPA, `/api` and `/up` proxied to core-api, `/healthz` | none |
| `temporal-postgres` | `postgres:18` | Temporal's `temporal` and `temporal_visibility` | volume `temporal-postgres-data` |
| `temporal-admin-tools` | `temporalio/admin-tools:1.32.2` | Schema setup/upgrade, namespace `default`, operator shell | none |
| `temporal` | `temporalio/server:1.32.2` | Workflow engine; frontend on the host's `127.0.0.1:7233` only, no authorizer | none |
| workflow worker | runner host service | Runs Work Orders, dispatches UI requests, fires schedules | provider logins, worktrees |

core-api needs no other process: no Active Job adapter is used, the outbox relay has no
caller (consumers read `outbox_events`), and schedules are claimed by the worker
(ADR-0023). **Scheduled operations fire only while the worker runs.**

Coolify generates `SERVICE_USER_POSTGRES`, `SERVICE_PASSWORD_POSTGRES`,
`SERVICE_PASSWORD_64_RAILS`, `SERVICE_USER_TEMPORALDB`, `SERVICE_PASSWORD_TEMPORALDB`.
Optional: `AEOS_ALLOWED_HOSTS` (set it), `RAILS_MAX_THREADS` (16), `RAILS_LOG_LEVEL` (info),
`TEMPORAL_HOST_PORT` (7233), `TEMPORAL_NAMESPACE_RETENTION` (720h, applied when the
namespace is created), `TEMPORAL_LOG_LEVEL` (warn).

## Conventions

All server commands find containers by their compose labels, so they work whatever names
Coolify gives them. Find the project name once (in Coolify it is the resource UUID):

```bash
docker ps --format '{{.Label "com.docker.compose.project"}}  {{.Label "com.docker.compose.service"}}  {{.Names}}'
export AEOS_PROJECT=<project of the core-api row>
svc() { docker ps -q --filter "label=com.docker.compose.project=$AEOS_PROJECT" --filter "label=com.docker.compose.service=$1"; }
```

Database commands run inside the PostgreSQL containers over the local socket as the
generated superuser (`-U "$POSTGRES_USER"` expands inside the container), so no password
is typed or stored on the host.

## First deployment

1. Create the Coolify resource ([COOLIFY.md](COOLIFY.md)), set `AEOS_ALLOWED_HOSTS`, deploy.
2. **(drilled)** Wait for all six services to be healthy. Then check:
   ```bash
   curl -fsS https://aeos.example.com/healthz          # ok (nginx)
   curl -fsS -o /dev/null -w '%{http_code}\n' https://aeos.example.com/up   # 200 (Rails booted)
   docker exec "$(svc temporal-admin-tools)" temporal operator cluster health          # SERVING
   docker exec "$(svc temporal-admin-tools)" temporal operator namespace describe --namespace default
   docker port "$(svc temporal)"                       # 7233/tcp -> 127.0.0.1:7233 only
   ```
3. First administrator (you type the password at the prompt; with
   `docker exec -it`): `docker exec -it "$(svc core-api)" bin/rails aeos:principals:create_admin EMAIL=you@example.com NAME="Your Name"`.
   (Drilled with the password in `AEOS_ADMIN_PASSWORD` instead of the prompt.)
4. Worker token and runner host: [WORKFLOW_WORKER_HOST.md](WORKFLOW_WORKER_HOST.md)
   (token, env file, scheduler tick and Temporal connection drilled; service units not run).
5. **(drilled)** Install `aeos-backup` and its schedule, run it once, then run
   `aeos-restore-drill` on the result (below).
6. **(documented)** Create the daily expiry schedule ([LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md),
   "Daily expiry of temporary structure").
7. Put the worker token's expiry date (printed by provision, 90 days) in the calendar.

## Upgrading to a new release

core-api migrates **at boot** (`db:prepare` in `bin/docker-entrypoint`), so the backup must
exist before you press Deploy. Migrations are forward-only in production.

1. Read what changes: `git log --oneline <deployed>..<release>` and
   `git diff --stat <deployed>..<release> -- services/core-api/db/migrate docker-compose.coolify.yml`.
2. Pause execution: no Work Order in `running` (Operations page) and no queued execution
   request; then stop the worker (`systemctl stop aeos-workflow-worker` or `launchctl bootout …`).
   A worker stopped mid-slice cancels that run.
3. **(drilled)** `aeos-backup /var/backups/aeos` and note the directory it prints.
4. Deploy the release commit in Coolify. Watch the core-api log: migration output, then
   `Append-only triggers installed`, then Puma. The health check allows 60 s start plus
   30 × 10 s; a longer migration makes the deploy look failed while it is still running.
   Do not redeploy over a running migration.
5. Verify: health checks as in First deployment, and
   `docker exec "$(svc core-api)" bin/rails db:version` equals the newest file in `db/migrate`.
6. Update the runner checkout to the same commit, `pnpm install --frozen-lockfile`, start
   the worker, check its `polling …` line.
7. **Temporal upgrade** (only when the release changes the image tags): bump the server and
   admin-tools tags together, never skipping a minor version (Temporal's upgrade rule;
   check its release notes). Back up first: admin-tools applies schema updates
   (`update-schema`) on start, before the server starts.

**Rollback and its limits.**
- Preferred: fix forward with a new release.
- If the new release cannot run: restore the step-3 backup ("Restore after a failed
  migration") and redeploy the previous commit. **Everything written after the backup is
  lost**, audit events included. Export what happened in between first (audit log, Work
  Order states) and record the loss in the execution ledger.
- Redeploying the previous commit without restoring does not undo migrations
  (`db:prepare` never rolls back); old code on a newer schema is untested.
- `bin/rails db:rollback` is not an operational path: migrations that move data may not be
  reversible and rollback is not tested.

## Backups

**Schedule.** Daily, before the 03:00 expiry sweep, on the server:
`30 2 * * * AEOS_PROJECT=<project> /usr/local/sbin/aeos-backup /var/backups/aeos >> /var/log/aeos-backup.log 2>&1`.
Copy each directory off the host and encrypt it with the tool you already use. Keep at
least 14 daily and 8 weekly sets (e.g. `find /var/backups/aeos -mindepth 1 -maxdepth 1 -mtime +14`
to list candidates for removal, keeping weekly ones; not drilled). Run `aeos-restore-drill`
monthly and after every upgrade. Organizational history is never deleted, so backups only
grow; watch the disk.

**(drilled)** `/usr/local/sbin/aeos-backup` (mode 0700):

```sh
#!/bin/sh
# aeos-backup DEST_DIR: dumps aeos_core_production, temporal and temporal_visibility
# from the running stack into DEST_DIR/<UTC timestamp>/, records the core row counts
# right after the dump, checks every archive is readable and writes SHA256SUMS.
# AEOS_PROJECT must name the stack's compose project (in Coolify: the resource UUID).
set -eu
dest=${1:?usage: aeos-backup DEST_DIR}
project=${AEOS_PROJECT:?set AEOS_PROJECT to the compose project name of the AEOS stack}
svc() { docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$1"; }
pg=$(svc postgres)
tpg=$(svc temporal-postgres)
if [ -z "$pg" ] || [ -z "$tpg" ]; then echo "aeos-backup: postgres containers of $project are not running" >&2; exit 1; fi
out="$dest/$(date -u +%Y%m%dT%H%M%SZ)"
umask 077
mkdir -p "$out"
docker exec "$pg" sh -c 'pg_dump -U "$POSTGRES_USER" -d aeos_core_production -Fc' > "$out/aeos_core_production.dump"
for db in temporal temporal_visibility; do
  docker exec "$tpg" sh -c "pg_dump -U \"\$POSTGRES_USER\" -d $db -Fc" > "$out/$db.dump"
done
docker exec -i "$pg" sh -c 'psql -U "$POSTGRES_USER" -d aeos_core_production -At' > "$out/aeos_core_production.counts" <<'SQL'
SELECT table_name || '|' || (xpath('/row/c/text()',
         query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name;
SQL
for f in "$out"/*.dump; do docker exec -i "$pg" pg_restore --list < "$f" > /dev/null; done
(cd "$out" && sha256sum ./*.dump ./*.counts > SHA256SUMS)
echo "$out"
```

Each dump is one consistent snapshot of its database; the three databases are not
mutually consistent, and the row counts are taken just after the core dump (on a busy
system a few rows may differ). Uploaded files and logs are not in the stack, so these
dumps are the whole state besides the runner host's provider logins, repositories and
`.env.local`, which the owner re-creates rather than backs up.

**(drilled)** `/usr/local/sbin/aeos-restore-drill` restores into a scratch database next to
production, compares, and drops it (production is only read):

```sh
#!/bin/sh
# aeos-restore-drill BACKUP_DIR: restores BACKUP_DIR/aeos_core_production.dump into a
# scratch database (aeos_core_restore_drill) next to production, compares its row
# counts with the counts recorded at backup time, then drops the scratch database.
# Production is only read. AEOS_PROJECT as for aeos-backup.
set -eu
dir=${1:?usage: aeos-restore-drill BACKUP_DIR}
project=${AEOS_PROJECT:?set AEOS_PROJECT to the compose project name of the AEOS stack}
pg=$(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=postgres")
if [ -z "$pg" ]; then echo "aeos-restore-drill: postgres container of $project is not running" >&2; exit 1; fi
(cd "$dir" && sha256sum -c SHA256SUMS)
docker exec "$pg" sh -c 'createdb -U "$POSTGRES_USER" aeos_core_restore_drill'
trap 'docker exec "$pg" sh -c "dropdb -U \"\$POSTGRES_USER\" --if-exists aeos_core_restore_drill"' EXIT
docker exec -i "$pg" sh -c 'pg_restore -U "$POSTGRES_USER" --no-owner --no-acl --exit-on-error -d aeos_core_restore_drill' < "$dir/aeos_core_production.dump"
docker exec -i "$pg" sh -c 'psql -U "$POSTGRES_USER" -d aeos_core_restore_drill -At' > "$dir/restore-drill.counts" <<'SQL'
SELECT table_name || '|' || (xpath('/row/c/text()',
         query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name;
SQL
if diff "$dir/aeos_core_production.counts" "$dir/restore-drill.counts"; then
  echo "restore drill passed: $(wc -l < "$dir/restore-drill.counts" | tr -d ' ') tables, row counts equal to the backup"
else
  echo "restore drill: counts differ from those recorded after the dump (rows written meanwhile appear here)" >&2
  exit 1
fi
```

Record each drill (date, backup directory, result line) in the execution ledger.

## Restores

`--no-owner --no-acl` lets a dump restore under a different generated superuser (a new
Coolify resource gets new credentials). It drops any `REVOKE` made with
`aeos:db:append_only ROLE=…`; run that again after a restore. The append-only triggers
themselves are in the dump and were active after the drilled restore.

**Restore core-api (after a failed migration or data loss) (drilled).**
1. Stop the worker, then in Coolify stop `web` and `core-api` (or
   `docker stop "$(svc web)" "$(svc core-api)"`).
2. Replace the database from the chosen backup directory `$B`:
   ```bash
   docker exec "$(svc postgres)" sh -c 'dropdb -U "$POSTGRES_USER" aeos_core_production && createdb -U "$POSTGRES_USER" aeos_core_production'
   docker exec -i "$(svc postgres)" sh -c 'pg_restore -U "$POSTGRES_USER" --no-owner --no-acl --exit-on-error -d aeos_core_production' < "$B/aeos_core_production.dump"
   ```
3. Deploy the commit that matches the backup (after a failed migration: the previous
   release) and start the services. Boot re-runs `db:prepare` (no-op on a migrated
   database) and reinstalls the append-only triggers.
4. Verify health, `db:version`, and compare row counts with `$B/aeos_core_production.counts`.
5. Reconcile with Temporal (below), then start the worker.

**Restore Temporal (drilled).** Stop the worker and `temporal`, then for `temporal` and
`temporal_visibility` run the same `dropdb`/`createdb`/`pg_restore` in
`"$(svc temporal-postgres)"` with `-d <db>` and `$B/<db>.dump`, start `temporal`, and check
`temporal operator cluster health`. Workflows return to their state at backup time.

**Reconcile after either restore (documented).** core-api is the system of record.
List `temporal workflow list --query 'ExecutionStatus="Running"'` and the Work Orders in
`running`. Terminate workflows whose Work Order is no longer `running` in core-api;
cancel runs and fail Work Orders that have no live workflow (see "Orphaned runs").

## Recovery procedures

**Workflow ids.** Runs requested in the UI: `execution-request-<request id>`; CLI runs:
`software-work-order-<engineer run id>`. `temporal workflow show --workflow-id <id>` starts
with the input (Work Order key, run ids).

**Worker crash mid-run (documented from `workflows.ts` and `activities.ts`).** The worker
stops sending run heartbeats, so core-api shows the runs `stale` after 120 s. Temporal
times the slice activity out after 2 minutes without a heartbeat; it is never retried.
When a worker is back (systemd/launchd restart it within seconds), the workflow runs
`abandonRuns`: it records the planning runs that already spent tokens, cancels every
non-terminal run with the reason "Vertical slice failed before an engineer outcome
existed: …", and moves the Work Order `running → failed`. Nothing is deleted. A person may
`retry` it (counts against max retries) and request a new run. On the runner, leftovers
are a git worktree `aeos-wt-*` (under `AEOS_WORKTREE_PARENT_DIR` or the OS temp dir; remove
with `git -C <repo> worktree remove --force <path>` then `git -C <repo> worktree prune`), a
revision ref `refs/aeos/runs/<id>` if the engineer had committed (kept by design), and
possibly a command container `aeos-cmd-*` whose timeout the dead worker could no longer
enforce (`docker ps --filter name=aeos-cmd-`, then `docker rm -f <id>`).
If the worker never comes back, the workflow stays open: see the next item.

**Cancelling a workflow (drilled).** `docker exec "$(svc temporal-admin-tools)" temporal
workflow cancel --workflow-id <id>` only records a cancel request; the workflow acts on it
(stops the slice, records the runs, fails the Work Order) **only when a worker is
running**. Without one the status stays `Running` (observed). `temporal workflow
terminate --workflow-id <id> --reason "<why>"` ends it at once (observed) but runs no
cleanup: then handle core-api as for orphaned runs.

**Orphaned runs or stuck Work Orders (documented, from the OpenAPI contract).** For a
Work Order stuck in `running` with no live workflow, a person with manage rights on its
company cancels its runs and fails it. Issue a short-lived token for yourself and revoke
it afterwards:

```bash
docker exec "$(svc core-api)" bin/rails aeos:tokens:issue EMAIL=you@example.com NAME=recovery
read -rs AEOS_TOKEN                     # paste the token; it is not echoed or kept in history
api() { curl -fsS -H "Authorization: Bearer $AEOS_TOKEN" -H 'Content-Type: application/json' "$@"; }
api "https://aeos.example.com/api/v1/agent_runs?work_order_key=WO-0007&status=running"
api -X POST -d '{"reason":"worker host lost; workflow terminated"}' https://aeos.example.com/api/v1/agent_runs/<run id>/cancel
api -X POST -d '{"event":"fail","reason":"worker host lost; runs cancelled"}' https://aeos.example.com/api/v1/work_orders/WO-0007/transitions
docker exec "$(svc core-api)" bin/rails aeos:tokens:revoke EMAIL=you@example.com NAME=recovery REASON="recovery finished"
```

An execution request left `claimed` by a worker that died between claim and start is
picked up again by the next worker tick (ADR-0017); there is no person-side reset.

**Rotate the worker token (drilled).** Re-run provision with `ENV_FILE`
([WORKFLOW_WORKER_HOST.md](WORKFLOW_WORKER_HOST.md), "Rotate the worker token"). The
previous token stops working at once (observed: `401` on GET, `403 Missing or invalid
CSRF token` on POST). Do it while no run is in progress.

**Rotate or revoke API tokens (drilled).** Issue the replacement first
(`aeos:tokens:issue EMAIL=… NAME=…`), switch the client, then revoke:
`docker exec "$(svc core-api)" bin/rails aeos:tokens:revoke PREFIX=aeos_XXXXXXX REASON="…"`
(the 12-character prefix shown in audit events and provision output), or all of one
principal's tokens with `EMAIL=…` / `PRINCIPAL_ID=…` and optionally `NAME=…`. Each revocation
is an `identity.api_token_revoked` audit event; rows are kept.

**Compromised provider key or login (documented).** 1) Revoke the key, or end the CLI's
session, in the provider's own console; that is the step that stops spending. 2) On the
runner, remove or replace the key in `.env.local` (or sign the CLI out with its own
logout command and sign in again) and restart the worker. 3) If an AI connection in
core-api refers to that credential, retire it (`POST /api/v1/ai_connections/{key}/retire`,
ADR-0022). 4) Review the runs of the exposure window (`GET /api/v1/agent_runs`, cost and
token telemetry) and record the incident. Keys never reach core-api, so no core-api
secret rotates.

**Compromised worker host.** Revoke the worker token
(`aeos:tokens:revoke PRINCIPAL_ID=<worker principal> NAME=workflow-worker`), revoke the
provider keys and sessions as above, remove the tunnel key from the server's
`authorized_keys`, and rebuild the host before provisioning again.

## Monitoring

| Signal | Where | Healthy |
|---|---|---|
| Edge | `GET https://<domain>/healthz` (nginx, static) | `200 ok` |
| core-api | `GET https://<domain>/up` | `200`; proves Rails booted, **not** that the database answers |
| Databases | container health (`pg_isready`) | healthy |
| Temporal | `temporal operator cluster health` in admin-tools | `SERVING`; the container health check is only a TCP check |
| Worker alive | `temporal task-queue describe --task-queue aeos-software-work-orders` | pollers from the runner, `LastAccessTime` seconds |
| Worker process | `systemctl status aeos-workflow-worker` / `launchctl print gui/$(id -u)/com.aeos.workflow-worker` | running, one `polling …` line per start |
| Runs | Living World / Operations | no run `stale` (no heartbeat for 120 s) |
| Dispatch | execution requests | none `queued` for more than about 10 s while a worker runs |
| Schedules | `schedule.notification_raised` (missed run times, budget, owner) | none unexpected |
| Backups | `/var/log/aeos-backup.log`, monthly drill result | a new directory daily, drill passed |
| Expiry | provision output / `api_tokens.expires_at` | worker token rotated before 90 days |
| Disk | volumes `postgres-data`, `temporal-postgres-data`, backup directory | growth expected (history is never deleted) |

Logs: core-api writes request-tagged lines to stdout (Coolify log view, `docker logs`);
the worker to journald or `~/Library/Logs/aeos/workflow-worker.log`; Temporal at `warn`.
OpenTelemetry export, where a build supports it, is configured with the standard `OTEL_*`
environment variables and is **off by default**; set them on core-api and the worker only
after choosing a collector, and never export prompt or response content (STD-OPS-001).

## Release checklist

- [ ] `bin/check` green on the release commit; CI green.
- [ ] Migrations and compose changes read (`git diff --stat <deployed>..<release>`).
- [ ] Images build: `docker build -f services/core-api/Dockerfile .` and `-f apps/manager-web/Dockerfile .`.
- [ ] `docker compose -f docker-compose.coolify.yml config` passes.
- [ ] No Work Order running, no queued execution request; worker stopped.
- [ ] `aeos-backup` ran; directory noted; restore drill passed within the last month.
- [ ] Deploy; all six services healthy; `/healthz`, `/up`, cluster `SERVING`, `db:version` as expected.
- [ ] Runner checkout on the same commit, `pnpm install --frozen-lockfile`, worker running, pollers visible.
- [ ] `scheduler --once` from the runner shows no errors.
- [ ] Worker token expiry more than 14 days away (else rotate).
- [ ] Execution ledger entry: release commit, backup directory, checks run and their results.

## Drill record (2026-12-01, local Docker 28.5.1, macOS)

Throw-away credentials were generated into a git-ignored scratch file; `aeos_core_development`
was never touched. Results as observed:

| Step | Command (abridged to the `svc` form) | Result |
|---|---|---|
| Compose | `docker compose -f docker-compose.coolify.yml config` | exit 0 (warnings only for unset Coolify variables) |
| Images | `docker build -f services/core-api/Dockerfile -t aeos-core-api:deploy-drill .`; same for `apps/manager-web/Dockerfile` | both exit 0 (19.7 s and 30.0 s with cached layers) |
| Stack | `docker compose -p aeos-deploy-drill --env-file … -f docker-compose.coolify.yml -f override.yml up -d --build --wait` | first attempt: `temporal` exited 1 (no dynamic config file); after the fix all six healthy |
| Temporal | `temporal operator cluster health`; `cluster describe`; `namespace describe --namespace default` | `SERVING`; 4 shards, server 1.32.2, postgres12 persistence and visibility; retention 2592000 s |
| Port | `docker port "$(svc temporal)"` | `7233/tcp -> 127.0.0.1:17233` only |
| Health | `curl http://127.0.0.1:18080/healthz`, `/up`; `curl http://127.0.0.1:3000/up` in core-api | 200, 200, 200 |
| Admin | `create_admin EMAIL=… NAME=…` with `AEOS_ADMIN_PASSWORD` | created |
| Provision (old default path) | `aeos:workflow_worker:provision COMPANIES=software` | `Errno::EACCES … /app/services/workflow-worker` |
| Provision (`ENV_FILE`) | `… ENV_FILE=tmp/workflow-worker.env`; `cat … && rm …` | file mode 600; transferred; removed from the container |
| Scheduler | `node --env-file=<file> src/cli.ts scheduler --once` | `{"fired":[],"failed":[],"errors":[]}` |
| Worker | `node --env-file=<file> src/worker.ts` with `TEMPORAL_ADDRESS=127.0.0.1:17233`, SIGTERM after 30 s | `polling aeos-software-work-orders on 127.0.0.1:17233/default …`, `RUNNING` → `DRAINED` → `STOPPED`, exit 0 |
| Pollers | `temporal task-queue describe --task-queue aeos-software-work-orders` while running | workflow and activity pollers, `LastAccessTime` 1 s |
| Cancel / terminate | `workflow start --task-queue aeos-deploy-drill --type drillProbe` ×2; `cancel`; `terminate --reason …` | cancelled one stayed `Running` with `WorkflowExecutionCancelRequested`; terminated one `Terminated` |
| Temporal backup | `pg_dump -Fc` of `temporal`, `temporal_visibility` (both probes running) | exit 0, 61 399 and 46 124 bytes |
| Temporal restore | stop `temporal`; `dropdb`/`createdb`/`pg_restore --no-owner --no-acl --exit-on-error`; start | exit 0; row counts equal (40 and 3 tables); both probes `Running` again |
| Core scratch restore | `pg_dump -Fc`; `pg_restore --list`; `createdb aeos_core_restore_drill`; `pg_restore …`; counts; `dropdb` | dump 579 474 bytes, 653 entries, 40 triggers; counts equal in 66 tables (3 392 rows); scratch DB dropped |
| Core in-place restore | token issued after the backup; stop `web`, `core-api`; drop/create/restore; start | counts equal to the backup in 66 tables (post-backup token gone); `/up` 200 |
| Append-only | `UPDATE audit_events …` after restore | `ERROR: aeos: UPDATE on audit_events is forbidden (append-only history)` |
| Rotation | provision again; old vs new token | old: GET 401, POST `403 Missing or invalid CSRF token`; new: GET 200 |
| Revocation | `aeos:tokens:revoke PREFIX=… REASON=…` | token 401 afterwards; `identity.api_token_revoked` with the reason |
| Scripts | `aeos-backup <dir>`; `aeos-restore-drill <dir>`; `aeos-backup` with a wrong project | exit 0 and checksums OK; "66 tables, row counts equal to the backup", scratch DB dropped; exit 1 with message |
| Runner env flows | install (provisioned lines + example) and rotation (new lines + kept settings) | mode 600; custom setting kept; old token refused, new accepted |
