# ADR-0023: Scheduled operations and the Technology Radar

- Status: Accepted (implemented, merged to main and covered by bin/check on 2026-11-29; independent review QA1)
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W5; integration lead to accept)
- Implements: Constitution v3.0 §7.6 (scheduled operations), §13.2 (Technology Radar), §18.4 (Technology Radar page) · Keeps: [ADR-0009](0009-durable-workflows-temporal.md) (core-api owns business state), [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (worker talks to core-api over HTTP with a service principal), [ADR-0017](0017-execution-requests-from-the-manager-ui.md) (no paths or commands from the web), [ADR-0018](0018-standing-approval-policies.md) (who may approve)

## Context

Verified facts (this worktree, 2026-11-29):
- core-api had no scheduler, no job runner in use (`app/jobs` holds only
  `ApplicationJob`) and no way to create Work Orders on a timetable or in reaction
  to an event. Domain events are already written to the transactional outbox
  (`outbox_events`, schema-validated, `occurred_at` indexed per event type).
- The workflow worker already polls core-api (execution request dispatcher,
  ADR-0017) with a `service` principal holding `company_manager` grants.
- Public, unauthenticated endpoints answer with what a radar needs (checked live on
  2026-11-29): `registry.npmjs.org/<name>` (full packument: `dist-tags.latest`,
  per-version `time`, `deprecated`), `rubygems.org/api/v1/versions/<name>.json`
  (every version with `created_at` and `prerelease`; yanked versions are absent) and
  `api.github.com/repos/<owner>/<repo>/releases` (60 requests/hour without a token;
  `releases/latest` can return an alpha, e.g. Node `v27.0.0-alpha.0.2.0`, so stable
  releases are filtered from the list instead).
- No cron library is in the bundle (`Gemfile.lock` has no fugit or et-orbi);
  `tzinfo` 2.0.6 is present through Active Support. `semver` exists only in
  `@aeos/standards`.

Constitution §7.6 asks for scheduled and event-triggered Work Orders that respect
budgets, rate limits, authorization and cancellation, without duplicate execution or
uncontrolled recurring LLM spending. §13.2 asks for monitoring of authorized
sources, evaluation by evidence and risk, and no automatic adoption.

## Decision

1. **core-api owns schedules** (`Scheduling::`; tables `schedules`,
   `schedule_occurrences`, tenant-scoped with composite foreign keys).
   - Triggers: `once` (`run_at`), `cron` (five fields or `@hourly`…`@yearly`,
     evaluated in an IANA `timezone`, at most every 5 minutes — the rate limit) and
     `event` (an allow-listed outbox event type plus an equality filter on its data;
     `schedule.*` events are excluded and events about Work Orders the schedule
     created are ignored, so a schedule cannot trigger itself).
   - Targets: `work_order_template` (title with `{{date}}`, risk, budget,
     requirements, acceptance criteria; optionally marked ready) and
     `technology_radar_scan` (a repository key, never a path).
   - People with manage rights on the company create, pause, resume, cancel and run
     schedules now (Pundit `Scheduling::SchedulePolicy`); services and AI principals
     never schedule. Every change and every occurrence transition is an audit event.
2. **Exactly once through idempotent occurrences, not a second scheduler.** A due
   run time or matching event becomes an occurrence whose key is unique per schedule
   (`at:<UTC time>`, `event:<event id>`, `manual:<uuid>`; unique index). The worker
   calls `POST /schedule_occurrences/claim`; core-api materializes due occurrences
   under `FOR UPDATE SKIP LOCKED`, expires stale leases and leases claimable
   occurrences with a fencing attempt number. Effects are idempotent on the
   occurrence and recorded in the transaction that completes it: the Work Order
   carries `idempotency_key = schedule:<id>:<occurrence key>`; a radar scan is unique
   per occurrence (partial unique index) and a replay returns the recorded scan.
   Reports from a stale attempt or another worker are refused (422).
3. **Policies live with the occurrence.** Overlap `skip` records a new occurrence as
   skipped while another is pending or leased; `queue` keeps it pending in order;
   `allow` runs side by side (the claim locks the schedule row, so concurrent workers
   cannot break the policy). A failed attempt or an expired lease is retried after
   `retry_backoff_seconds × 2^(attempt-1)` (capped at 6 h) until `max_attempts`.
   Each claim commits the occurrence's cost ceiling against a per-period budget
   (`budget_limit_usd` per day/week/month in the schedule's time zone): a Work Order
   commits its template budget limit (the most it may spend), deterministic
   operations make no paid calls and commit 0. An occurrence that would exceed the
   budget, or whose schedule owner is no longer active or able to manage the company,
   is skipped. Run times missed while no worker polled are not replayed one by one:
   the latest fires and the owner is told how many were missed. Resume does not
   backfill; events that occur while paused are ignored.
4. **Scheduled work never bypasses approvals.** The Work Order is requested by the
   schedule owner (not the worker) and marking it ready requests its
   before-execution approval; only a person or a standing approval policy of
   someone else can approve it (ADR-0018). Running it stays an explicit act.
5. **Notifications are audited events.** Terminal occurrences publish
   `schedule.occurrence_finished`; outcomes listed in `notify_on`, budget exhaustion,
   owner authorization loss and missed run times publish
   `schedule.notification_raised` addressed to the owner and record the same as an
   audit event. The run history is `GET /schedules/{id}/occurrences`.
6. **Worker side: the existing dispatcher pattern, not Temporal Schedules.**
   `services/workflow-worker/src/scheduler.ts` claims on its own interval
   (`AEOS_SCHEDULER_INTERVAL_MS`, default 30 s; `cli scheduler [--once]` runs without
   Temporal), fires Work Order templates through core-api and runs radar scans.
   Crash safety comes from leases and idempotent effects (decision 2).
7. **Technology Radar** (`TechnologyRadar::`; tables `radar_sources`, `radar_scans`,
   `radar_entries`).
   - **Authorized source registry**: a person authorizes a source per company; only
     HTTPS on the canonical host of its kind is accepted (`registry.npmjs.org`,
     `rubygems.org`, `api.github.com`), enforced by core-api and again by the worker.
     Ecosystems without an active source are reported as errors without any request.
   - **Scan**: the worker reads the repository's workspace `package.json` files,
     `Gemfile.lock` (direct dependencies with resolved versions) and toolchain pins
     (`.node-version`, `.ruby-version`, the Temporal CLI image), fetches from the
     authorized sources and submits an `aeos.technology-radar-scan/v1` document of
     facts: per observation the URL fetched, retrieval time, HTTP status, SHA-256 of
     the body, latest version and release dates. Failed fetches are errors, never
     observations. Repository key `aeos` is the worker's own monorepo; other keys
     resolve only through the operator-local repository registry.
   - **Rings are derived by core-api** (`TechnologyRadar::RingPolicy`), never by the
     scanner: `hold` when the latest release is deprecated, the version in use is no
     longer published, or nothing was released for 730 days; `assess` when a newer
     major appeared less than 30 days ago (or its date is unknown), the version in use
     is ahead of the latest stable, or versions are not comparable; `trial` when a
     newer major has been available 30 days or more; otherwise `adopt`. Gaps compare
     only the components in use, so a runtime pinned to `26` is current on any 26.x.
     Each entry stores its rationale and evidence; nothing is adopted automatically.
   - **Freshness and retirement**: an entry is `fresh` for 7 days after retrieval,
     then `stale`. A new scan supersedes the previous entry of each observed
     dependency (`superseded_by_entry_id`), retires entries of dependencies that left
     the repository and retires entries not refreshed for 30 days. Rows are retired,
     never deleted. A scan that observed nothing is kept as history, changes no
     entries and sends its occurrence back for retry.
   - **Report**: each scan stores a JSON report (ring counts, version gaps, per
     ecosystem counts, hold/trial/assess lists, fetch errors, retirements, sources,
     thresholds, document digest) and a deterministic Markdown rendering.
8. **Manager UI**: "Scheduled Operations" (`/schedules`) and "Technology Radar"
   (`/technology-radar`) pages backed only by these endpoints; with no scan the radar
   page says so instead of showing entries.

## Alternatives considered

- **Temporal Schedules** (suggested in the gap register): durable and with built-in
  overlap policies, but schedules would live in two places. Pause, resume, cancel,
  budget and owner authorization are core-api state and must be checked at firing
  time anyway, so Temporal Schedules would need a reconciliation loop and still could
  not apply the budget. It would also make scheduling depend on Temporal being up.
- **Solid Queue / Active Job recurring tasks in core-api**: adds a job runner process
  and a dependency for work the worker already does; jobs would also need the same
  idempotency keys. Rejected for now (STD-RAILS-005 is still met: the request path
  never does the work).
- **fugit for cron parsing**: a well-known gem, but it brings three gems
  (fugit, et-orbi, raabro) for a five-field parser; a 150-line parser with unit tests
  for steps, names, DOM/DOW semantics and daylight-saving gaps was preferred.
- **Ring assigned by the scanner or an LLM**: rings would not be reproducible from
  stored evidence and could be fabricated; derived server-side from facts instead.
- **Backfilling every missed run time**: a worker down for a day with a 5-minute
  schedule would fire 288 times; one catch-up run plus a notification was chosen.
- **`releases/latest` for GitHub**: returned prereleases for Node; the release list
  filtered to stable versions is used.

## Consequences

- Recurring work is bounded (5-minute floor, per-period budget, attempts cap) and
  fully auditable; a schedule can never approve or run its own Work Orders.
- Up to one scheduler interval (30 s) of firing latency; acceptable for minute-level
  cron. Overlap and budget checks lock the schedule row briefly per claim.
- Event triggers read the outbox with a timestamp cursor and a 200-event batch;
  more than 200 events with an identical timestamp would stall that schedule
  (not observed; revisit with an id cursor if it happens).
- GitHub's unauthenticated limit (60/h) caps how many toolchain items can be tracked.
- The radar covers version freshness, deprecation and maintenance only. Security
  advisories, research feeds and relevance/expected value (§13.2) are not yet
  sources; they need new source kinds and evaluation inputs.
- Live acceptance (2026-11-29, throwaway database `aeos_core_w5_live`, worker code
  path against the public registries): 50 dependencies, 50 entries, 0 errors
  (npm 35, RubyGems 12, GitHub 3); adopt 47, trial 2 (`typescript` 6.0.3 → 7.0.2,
  `ruby/ruby` 3.4.13 → 4.0.10), hold 1 (`ajv-formats` 3.0.1, no release since
  2024-03-30). A second run superseded all 50 entries; a second claim with nothing
  due fired nothing.

## Revisit when

- Several workers serve different companies or repositories (route claims by worker
  capability).
- Event volume makes the timestamp cursor or polling interval insufficient.
- Security advisory feeds (e.g. GitHub Advisory Database, RubySec) or research
  sources are authorized for the radar.
- An organization needs backfill semantics or per-schedule catch-up windows.

## Amendment (2026-11-29, QA1 review): firing-time checks, event cursor, exact rate limit

QA1 proved four defects with failing tests (`qa1_scheduler_radar_test.rb`):

- **Cancellation and owner rights at firing time.** `fire_work_order!` checked only the
  lease, so an occurrence claimed before a cancellation, or before its owner lost manage
  rights, still created a Work Order. Firing now re-reads the schedule: not active → the
  occurrence ends (`cancelled` for a cancelled schedule, `skipped` otherwise) and the
  report is refused (422); owner inactive or unable to manage → `skipped` with the
  `owner_unauthorized` notification, refused. Cancelling a schedule also ends its
  *claimed* occurrences, so a worker still holding a lease is told it is not leased (422).
- **Event cursor.** The cursor followed `occurred_at`, but `agent_run.completed` carries
  the worker-reported end time, earlier than the report, so runs reported after the
  cursor passed their end time never fired. The cursor now follows
  `outbox_events.created_at` (when the event was recorded) and leaves events recorded in
  the last 5 s for the next claim, so a transaction that commits shortly after writing
  its event is not passed over. Occurrence keys keep re-reads harmless. `created_at` is
  not indexed with `(enterprise_id, event_type)`; add that index if event schedules slow
  down.
- **Five-minute floor.** The check sampled the next 12 run times, so
  `0,5,…,55,56 * * * *` created at 06:57 passed. `CronExpression#min_interval_seconds`
  now also derives the smallest gap from the expression (consecutive minutes; the last
  minute of an hour to the first of the next when adjacent hours — or 23 and 0, treated
  conservatively — match) and checks the runs around each daylight-saving transition of
  the zone in the next two years, where a skipped hour shortens a gap (e.g.
  `0,58 1,3 * * *` in Europe/Berlin). It is computed when the expression or time zone is
  set, not on every save.
- **Radar scan replay.** A replay returned the scan recorded for an occurrence before
  checking its company, so another company's worker read it. A replay is now answered
  only within the scan's company; otherwise 422 ("belongs to another company").

## Amendment (2026-11-29, W12): core-api operations as targets

- **Target `evolution_expire_temporary`** (ADR-0024 amendment): a deterministic operation
  core-api executes itself. Its target is `{}`; it commits 0 against the budget (no paid
  calls). Schedules of core-api operations (`Schedule::CORE_OPERATIONS`) act on the whole
  enterprise, so only enterprise admins manage them; owner checks at claim and run time
  use the same rule ("no longer an enterprise admin").
- **`POST /api/v1/schedule_occurrences/:id/operation`** (`attempt`): the leasing worker
  asks core-api to run the operation; the lease and attempt are verified, the schedule and
  owner are re-checked as for Work Order templates (refusal → occurrence ended, 422), the
  operation runs in the transaction that completes the occurrence, its counts are stored
  in `result` and audited as `schedule.operation_executed`. A repeat of the same attempt
  by the lease holder returns the recorded occurrence (200); Work Order templates and
  radar scans are refused here (422) and keep their own endpoints. Policy: the same
  `OccurrencePolicy#process?` rule (service principal managing the occurrence's company).
- **Worker**: `scheduler.ts` maps the target kind to that endpoint; it never runs the
  operation locally. A refused or failed call is reported as a failed attempt as before.
- Migration `20261129151201` widens `schedules_target_kind_check`.
