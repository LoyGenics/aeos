# Local development

## Prerequisites
- Ruby 3.4.13 (`.ruby-version`), Bundler
- Node.js 26 LTS (`.node-version`), pnpm 12 (`corepack enable` or a global install)
- PostgreSQL 18+ — either native (default: local socket, current OS user) or
  `docker compose up -d postgres` with
  `export DATABASE_URL=postgres://aeos:aeos@localhost:5432/aeos_core_development`

## First run
```bash
bin/setup     # gems, database, seeds (blueprint, role catalog, staffing, dev admin), pnpm install
bin/dev       # core-api on :3000, manager-web on :5173 (proxies /api to :3000)
```
Open http://localhost:5173 and sign in as `admin@aeos.localhost`. The password is
`AEOS_DEV_ADMIN_PASSWORD` if you exported it before seeding; otherwise it was
generated into `services/core-api/tmp/dev-admin-credentials.txt` (git-ignored).

## Everyday commands
| Task | Command |
|---|---|
| All quality gates (same as CI) | `bin/check` |
| Rails tests (+ OpenAPI contract coverage) | `cd services/core-api && bin/rails test` |
| Contract tests | `pnpm --filter @aeos/contracts test` |
| Web tests / lint / types | `pnpm --filter @aeos/manager-web test` · `lint` · `typecheck` |
| Regenerate web API types after editing the OpenAPI file | `pnpm --filter @aeos/manager-web gen:api` |
| Re-import the blueprint (idempotent) | `cd services/core-api && bin/rails aeos:blueprint:import` |
| Apply role catalog / staff vacancies | `bin/rails aeos:roles:import` · `bin/rails aeos:workforce:staff` |
| Create an admin (any env) | `EMAIL=you@example.com bin/rails aeos:principals:create_admin` |
| Issue an API token | `EMAIL=you@example.com NAME=cli bin/rails aeos:tokens:issue` |
| Import the standards registry snapshot (idempotent; also run by seeds) | `bin/rails aeos:standards:import` |

## Standards & Skills OS (`@aeos/standards`)
Run from the repo root; the CLI runs TypeScript directly on Node 26 (no build).

| Task | Command |
|---|---|
| Registry summary (version, digest, counts) | `pnpm --filter @aeos/standards cli registry summary` |
| Detect a repository's technologies | `pnpm --filter @aeos/standards cli detect services/core-api` |
| Explain which standards apply | `pnpm --filter @aeos/standards cli resolve <dir> --task-type feature --role backend-engineer --risk medium` |
| Compile AGENTS.md / CLAUDE.md / skills / lock into a project | `pnpm --filter @aeos/standards cli compile <dir>` (add `--check` to fail on drift) |
| List / create / verify a golden-path project | `pnpm --filter @aeos/standards cli golden-path list` · `golden-path init rails-api-postgresql ../demo_api` · `golden-path verify ../demo_api` |
| Grade skill evaluation cases | `pnpm --filter @aeos/standards cli skills eval` |
| Regenerate / check the committed snapshot | `pnpm --filter @aeos/standards snapshot` · `check:snapshot` |
| Unit tests / lint / types | `pnpm --filter @aeos/standards test` · `lint` · `typecheck` |
| Real golden-path e2e | `pnpm --filter @aeos/standards test:e2e` |

Relative paths given to the CLI resolve from `packages/standards` when run
through `pnpm --filter`; pass absolute paths to be safe.

`test:e2e` runs the real `rails new` and every verification command. It needs
Ruby 3.4 on `PATH` (e.g. `RBENV_VERSION=3.4.13`), `gem install rails -v 8.1.4.1`,
and a reachable PostgreSQL (libpq variables such as `PGHOST`, `PGUSER`,
`PGPASSWORD` are honoured). It drops the test database it creates.

Changing a standard, skill or golden path: edit the YAML/Markdown, **bump its
`version`**, run `pnpm --filter @aeos/standards snapshot`, commit both. CI fails
on a stale snapshot; core-api rejects content changes without a version bump.

## Workflow worker, Temporal and Claude Code (ADR-0016)
For a deployed stack instead (production Temporal, worker as a service on a runner host,
backups, upgrades, recovery) see [OPERATIONS.md](OPERATIONS.md) and
[WORKFLOW_WORKER_HOST.md](WORKFLOW_WORKER_HOST.md) (ADR-0039).

One-time setup (core-api running on :3000, development database seeded):
```bash
docker compose --profile temporal up -d temporal        # gRPC :7233, UI http://127.0.0.1:8233
(cd services/core-api && bin/rails aeos:workflow_worker:provision COMPANIES=software)
# pnpm runs the CLI from services/workflow-worker; core-api/tmp is git-ignored
pnpm --filter @aeos/workflow-worker cli probe-backends --out ../core-api/tmp/backends.json
(cd services/core-api && bin/rails "aeos:execution_backends:register[tmp/backends.json]")
```
`provision` creates the `AEOS Workflow Worker` service principal (company_manager
only) and writes `services/workflow-worker/.env.local` (git-ignored, 0600), or the path
in `ENV_FILE=…`. Re-run it to rotate the token. The probe never marks a CLI `available`
on its own. `bin/rails aeos:tokens:revoke PREFIX=…` (or `EMAIL=… [NAME=…]`) revokes API
tokens with an audit event.

Run a Work Order (it must be **low risk and approved by a person** in the
Approvals page; the worker enqueues and starts it, and stops at `review`):
```bash
pnpm --filter @aeos/workflow-worker worker               # terminal 1
pnpm --filter @aeos/workflow-worker cli start-run --supervised --wait \
  --work-order WO-0001 --repo /abs/path/to/repo --repository-ref github.com/org/repo \
  --business-analyst <handle> --architect <handle> --engineer <handle> --qa <handle> \
  --verify "node --test test/" --model sonnet           # terminal 2
```
To start runs from the manager UI instead ("Run with AI agents" on an approved Work
Order, ADR-0017), register the repositories the UI may target in
`services/workflow-worker/repositories.local.json` (git-ignored; see
`repositories.example.json`: absolute path, repository ref, verification commands).
The running worker picks up requests every 10 s; unknown repository keys are
rejected with a reason.

**Isolation (ADR-0021).** Docker must be running: every verification, regression
and QA command runs in a throw-away container (no network, read-only root, the
worktree mounted read-only for QA). The image is picked per stack
(`node:22-bookworm-slim` for `package.json`, `ruby:3.3-slim` for `Gemfile`) or set
per repository with `"sandbox": { "image": "…" }` in the registry (also
`allowNetworkEgress`, `memory`, `cpus`, `pidsLimit`, `commandTimeoutMinutes`);
`cli start-run --sandbox-image IMAGE` does the same for CLI runs. Dependencies the
tests need must be in the worktree or the image. Without Docker a run fails before it
starts; for a supervised run you may start the worker with
`AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1` to run commands on the host (recorded as
`isolation: host`). Worker knobs: `AEOS_DOCKER_BINARY`, `AEOS_SANDBOX_MEMORY`
(2g), `AEOS_SANDBOX_CPUS` (2), `AEOS_SANDBOX_PIDS_LIMIT` (512),
`AEOS_SANDBOX_COMMAND_TIMEOUT_MINUTES` (10), `AEOS_SANDBOX_NODE_IMAGE`,
`AEOS_SANDBOX_RUBY_IMAGE`. The engineer's Bash runs in Claude Code's native sandbox;
on a host without it set `AEOS_CLAUDE_BASH_SANDBOX=remove`. After upgrading Claude
Code, re-run `AEOS_CLAUDE_SANDBOX_E2E=1 pnpm --filter @aeos/execution test` (one
small supervised session); `AEOS_DOCKER_E2E=1` runs the container negative tests.

**Liveness.** While a slice runs, the worker posts a heartbeat for each of its active
runs every `AEOS_RUN_HEARTBEAT_MS` (default 30000, allowed 10000–60000) to
`POST /api/v1/agent_runs/:id/heartbeat`; the Living World and Operations views show a
run as `stale` only after no heartbeat for the staleness threshold (120 s).

**Daily expiry of temporary structure (ADR-0024).** Nothing is scheduled
automatically. An enterprise admin creates the schedule once, in the manager UI:
Scheduled Operations → New schedule → Company: one the worker manages (the default
provisioning grants `software`; use `COMPANIES=holding,software` to host it on the
holding) → Recurring, cron `0 3 * * *`, time zone e.g. `UTC` → Operation "Expire
temporary teams, positions and agents" → schedule budget `0` → Create. Or with an
admin API token:
```bash
curl -sS -X POST http://127.0.0.1:3000/api/v1/schedules \
  -H "Authorization: Bearer $AEOS_ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"company_key":"software","name":"Daily expiry of temporary structure","trigger_kind":"cron",
       "cron_expression":"0 3 * * *","timezone":"UTC","target_kind":"evolution_expire_temporary",
       "target":{},"budget_limit_usd":"0","notify_on":["failed","skipped"]}'
```
The worker's scheduler claims each occurrence and asks core-api to run the sweep
(`POST /api/v1/schedule_occurrences/:id/operation`); the counts are in the
occurrence's result and the audit log. `bin/rails aeos:evolution:expire_temporary`
still runs it by hand.

Claude Code uses your local CLI login, or `ANTHROPIC_API_KEY` from the worker's
environment (then `--bare`). After a completed supervised run, record the evidence:
`cli probe-backends --verified-run <engineer run id> --out …` and register it again.
`AEOS_TEMPORAL_E2E=1 bin/check` adds the workflow test against the local server.

**Supervised HTTP planning (ADR-0022 amendment, ADR-0038).** The BA and Architect calls
can run over a model API instead of a CLI. Each backend has its own worker-only key
variable (in `services/workflow-worker/.env.local`, never the CLI keys):
`anthropic-messages-api` → `AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY`,
`openai-chat-completions-api` → `AEOS_HTTP_PLANNING_OPENAI_API_KEY`,
`deepseek-chat-completions-api` → `AEOS_HTTP_PLANNING_DEEPSEEK_API_KEY`,
`kimi-chat-completions-api` → `AEOS_HTTP_PLANNING_KIMI_API_KEY`,
`gemini-generate-content-api` → `AEOS_HTTP_PLANNING_GEMINI_API_KEY`. Register the
descriptors (no provider call; each is `unavailable` until its key is set):
```bash
pnpm --filter @aeos/workflow-worker cli probe-backends --http-planning --out ../core-api/tmp/http-planning.json
(cd services/core-api && bin/rails "aeos:execution_backends:register[tmp/http-planning.json]")
```
A person then creates an AI connection for the backend (auth `api_key_env`, credential
reference `env:<that variable>`, the backend's provider — `anthropic`, `openai`,
`deepseek`, `moonshot` or `google` — billing `metered_api` with pricing, and a
`structured_text` model) and starts a supervised run with `--backend <key>` on an
operational Work Order with a positive USD budget. Calls are capped at 64 KiB of input and
4,096 output tokens, use no tools, and never retry or fall back; this spends real money.

**Telemetry (OpenTelemetry, ADR-0038).** Off by default: nothing is loaded or exported
unless you name an exporter. To try it against a local collector, start one yourself
(not part of AEOS), for example the official image listening for OTLP/HTTP on :4318:
```bash
docker run --rm -p 4318:4318 otel/opentelemetry-collector:latest   # logs what it receives
export OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
OTEL_TRACES_EXPORTER=otlp bin/rails server                          # core-api (from services/core-api)
OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp pnpm --filter @aeos/workflow-worker worker
```
`console` instead of `otlp` prints spans and metrics to stdout without a collector;
`OTEL_SDK_DISABLED=true` turns everything off; `OTEL_SERVICE_NAME`,
`OTEL_EXPORTER_OTLP_HEADERS` and the other standard `OTEL_EXPORTER_OTLP_*` variables are
honoured; unsupported exporter names stop the process at start. core-api exports request
and database spans (no SQL text); the worker exports workflow, activity, model-call and
core-api request spans (each request also carries `traceparent` next to
`X-Correlation-Id`) and the metrics `aeos.agent_run.duration`, `aeos.model.tokens`,
`aeos.model.cost` and `aeos.budget.exhausted`. Spans keep only allow-listed identifiers:
no prompts, model output, requester text, query strings, credentials or tokens.

## Needs you: pending human actions

The manager's **Needs you** page (`/needs-you`, count badge in the navigation) lists every
human step waiting in the companies you can see, from `GET /api/v1/action_items`: Work
Order approvals, Work Orders in review, lessons to evaluate and verify, lessons past their
review date, skills and transfers to assess, Academy practice to mark ready or open a skill
from, and execution backends recorded as unavailable or unverified. Each item shows what
to do, the acceptance rule the performing endpoint enforces, evidence links, and whether
you are eligible (for example "you authored this lesson"). Nothing is performed on the
page: each item links to the page that performs the step, which checks the rule again.
The steps with no other UI (opening a skill from practice, held-out skill assessment,
package export and import, transfer quarantine and rollback) are forms in the agent page's
**Verified skills** panel; each states its independence rule and needs an explicit
confirmation. The count badge shows the steps you can take; at most 100 items per kind are
listed (oldest first), with the full count per kind.

## Supervised learning-loop acceptance

The development preflight on 2026-12-01 found WO-0003 in `ready`, with a pending
before-execution approval and no runs or execution requests. Its recorded limits are
USD 50, 60 minutes and two retries. Choose the spend and time limits for the supervised
exercise before approving the order. The preflight found no existing lessons. The
recorded episodes for WO-0001 and WO-0002 contain zero candidates. WO-0001 has an
accepted episode, and WO-0002 has a rejected episode despite later business acceptance.

1. Start the local control plane, the Temporal profile and the worker as above. The
   approving person selects the registered sandbox repository and approves WO-0003.
   Request a supervised run and leave the independent Work Order acceptance to a person.
2. In the Work Order trace and Experience page, collect the engineer and verifier run
   IDs, sealed episode ID and digest, criterion results, before/after check references,
   regressions, the candidate IDs and their source episode links. Record any refusal
   or failed run alongside those results. Select a recommendation whose evidence and
   applicability can be checked independently.
3. In the lesson detail page, use distinct, applicable held-out Work Orders with
   recorded verifier runs and genuinely passing episodes. A person who did not author
   the lesson or any inherited revision records and verifies the evaluation. The gate
   requires at least one admissible case, an 80% pass rate and zero regressions. The
   evaluation shows whether each case actually applied that version. Current acceptance
   of a held-out episode can corroborate evidence without measuring the effect of the
   candidate lesson. Keep such evaluations distinct from effectiveness measurements.
4. Start a new, independently authorized related Work Order with experience enabled.
   Compare the lesson detail's served version and digest to the Work Order context
   packet, execution metadata and sealed episode's `applied_experience`. Record the
   model input block digest, pinned version outcome, verifier results and cost class.
   A `LessonPinUnavailable` failure means the registered packet was blocked before
   disclosure. Prepare a fresh run after reviewing the current lesson status.
5. Record the result in the [execution ledger](../EXECUTION_LEDGER.md). Describe any
   observed pass, rejection or regression with its comparison and limitations. A causal
   or statistical claim requires the locked protocol and controlled arms.

## Academy practice

An authorized manager assigns a fresh brief to an active agent staffed in its company.
Use `POST /api/v1/academy/briefs/{brief_id}/practice_assignments` with a unique
`idempotency_key`, the learner's `agent_handle`, a title, objective, acceptance criteria,
and a `budget` with `limit` (USD decimal string), `token_limit` and
`max_wall_clock_minutes`. The response links the draft to the exact brief version and
digest. `GET` on the same path lists assignments and their current Work Order states.
The existing authentication and company access rules apply.

Choose an isolated practice repository with operator-approved verification commands.
Mark the draft ready and have a separate person approve it. In "Run with AI agents",
select the assigned learner as Engineer and distinct BA, Architect and QA agents.
The worker also checks the learner for direct `cli start-run` launches. Request a
supervised run, collect the work revision, test results and episode, and have a person
review the Work Order. Track held-out capability evaluation separately from ordinary
Work Order acceptance until the capability pipeline is built.

## v5 migrations

The v5 branch adds migrations for agent capabilities (`20261201100001`), lesson review
dates and attributed outcomes (`20261201200001`, `20261201200002`) and interaction run
evidence (`20261201300001`). Before running the app on this branch, run
`cd services/core-api && bin/rails db:migrate`. Lessons verified before the migration
have no review date, so they are `stale` until a person re-verifies them. No lesson had
been verified in a real run when this was written. `bin/rails aeos:experience:mark_stale_lessons`
records staleness that is already evaluated at read. The daily expiry schedule does the
same as `lessons_marked_stale`.

## Business Analyst clarification loop (ADR-0032)

Migration `20261201400001` adds `work_order_clarifications` (append-only; re-run
`bin/rails aeos:db:append_only` after migrating so the trigger covers it) and
`work_order_transitions.reason_code`.

When the analyst of a run asks a blocking question that nobody has answered, the worker
stops before the Solution Architect: only the analyst's model call is made and charged,
the Architect, engineer and QA runs are cancelled with the reason, the questions are
recorded and the Work Order moves `running → blocked` with reason code
`clarification_required`. To continue:

1. Open the Work Order page. The "Business analyst questions" panel lists every question,
   the run that asked it and a form to answer (shown only to people who can change the
   Work Order). API: `POST /api/v1/work_orders/{key}/clarifications/{id}/answer` with
   `{"answer": "…"}`. A correction is a new revision; nothing is edited.
2. Unblock to `clarifying` (`unblock` with `to_state: clarifying`); unblocking to `queued`
   or `ready` is refused for a Work Order blocked for clarification.
3. Mark it `ready` (refused while a blocking question is open). A new `before_execution`
   approval is requested: an approval given before the latest answer no longer counts.
4. After a person approves it, request a new run. The answered questions reach the analyst
   inside the Work Order section of the context block, quoted as requester data.

Recording questions needs the registry skill whose evaluator is
`requirements-analysis/v1` (it records the analysis digest the questions are bound to);
without it core-api refuses the questions and the worker fails the Work Order with that
reason instead of blocking it.
## Company budgets and budget alerts (ADR-0037)

Migrations `20261201400003` (company_budgets, budget_alerts, the execution request
commitment column) and `20261201400004` (transition idempotency keys) come with ADR-0037.
A company has no budget until a person sets one, so nothing is refused after migrating.

- Set a budget as a human enterprise admin on **Costs & FinOps** (or
  `POST /api/v1/finops/company_budgets/<company key>` with `{"monthly_limit_usd": "500",
  "reason": "…"}`; `null` clears it). Company managers, AI agents and services get 403.
- From then on, requesting an execution of a Work Order is refused (422
  `company-budget-exceeded`) when the company's cost recorded this UTC month, plus the USD
  limits of executions still in flight, plus the Work Order's limit would exceed the budget.
  The FinOps page shows each number; a run whose cost was not measured counts at its Work
  Order's limit. Scheduled Work Orders the budget cannot cover are skipped and the schedule
  owner is notified (`company_budget_exhausted`).
- Alerts appear on the same page (80% and 100% of a company budget, runs and schedules
  over budget). They are records and outbox events only; nothing is sent elsewhere.
- The anti-sprawl report is on **Organization Evolution**
  (`GET /api/v1/evolution/sprawl_report`); it only reads.
## Data classification and data rights (ADR-0040)

Migrations `20261201400005` (Work Order `data_classification`, default `internal`) and
`20261201400006` (`experience_episode_rights`).

- **Classify before approval.** Choose the data classification when creating a Work Order, or
  change it on the Work Order page (a person with manage rights, with a reason) while it is
  draft, clarifying or ready and not yet approved. Afterwards it is locked.
- **Register connections for classified work.** The worker routes every model call with the
  Work Order's classification. A CLI backend without an AI connection takes internal work only;
  confidential work needs a connection whose maximum classification is `confidential` or higher;
  restricted work needs a local model or internal runtime. Otherwise the run is refused with
  `DataClassificationNotPermitted` before anything is registered.
- **Retention.** Episodes past their `retain_until` date are never reused (lesson retrieval,
  new lessons, Academy briefs, capability package export), with or without the sweep.
  `bin/rails aeos:experience:mark_expired_episodes` (and the daily expiry schedule, result keys
  `episodes_marked_expired` and `lesson_briefs_retired`) records the expiry and retires the
  Academy briefs of lessons that rely only on expired episodes. Nothing is deleted.
- **Reuse consent.** Before a lesson distilled from production episodes can leave in a capability
  package, a person records consent for each source episode:
  `POST /api/v1/experience/episodes/{id}/reuse_consent` with `{"granted": true, "basis": "…"}`
  (ownership, consent and licensing basis). Withdraw with `granted: false`. Without consent the
  export succeeds without that lesson and the audit event names it.

## Capability verification and transfer (ADR-0029)

Agents and services never verify, promote, export, import, quarantine or roll back a
skill. Each step below needs a person.

1. **Practice.** Assign practice from a fresh Academy brief (see Academy practice above).
   Run it supervised, and have a person other than the requester accept the Work Order.
2. **Open the skill.** `POST /api/v1/agents/{agent_handle}/skills` with `skill_key` (a
   registry skill or an enterprise capability key) and `practice_work_order_key`. The
   skill starts as `candidate`, with proficiency `unassessed`.
3. **Held-out assessment.** Choose decided Work Orders of the skill's company that the
   agent authored, distinct from its practice and from any earlier assessment of the skill.
   A person who did not assign the practice, open the skill, import it or export its package
   posts `POST /api/v1/agents/{agent_handle}/skills/{id}/assessments` with
   `held_out_work_order_keys`. The skill is verified at 4 of 5 passing cases and zero
   regressions. A failing result is kept as a negative result.
4. **Operate and monitor.** A person moves a verified skill to `operational` with
   `POST …/skills/{id}/transitions`. Outcome evidence with a regression
   (`POST …/skills/{id}/evidence`, kind `outcome`) suspends it.
5. **Export and import.** A person exports with `POST /api/v1/capability_packages`
   (`skill_id`, `scope`), or `bin/rails aeos:capabilities:export SKILL_ID=… OUT=file
   SCOPE=portable AS=email` for another environment. They import with
   `POST /api/v1/capability_packages/import` (`package_record_id` or `package`, plus
   `recipient`), or `bin/rails aeos:capabilities:import FILE=… AGENT=handle AS=email`.
   The recipient gets a `candidate` skill and a transfer `pending_assessment`.
6. **Recipient-side assessment.** Assess the recipient as in step 3, on work it authored
   after the import. A pass recognizes the transfer. A failure rejects it and records a
   negative transfer. Quarantine and rollback are `POST /api/v1/capability_transfers/{id}/quarantine`
   and `…/rollback`.

Record each step's Work Order keys, assessment ids, package digest and transfer id in the
[execution ledger](../EXECUTION_LEDGER.md). Steps 1 to 6 have been exercised only by
automated tests, never with real agents or people.

### Compatibility and negative transfer (ADR-0034)

- **Before importing**, check the package against the recipient:
  `POST /api/v1/capability_packages/compatibility` with the same body as the import
  (manager UI: agent page → Verified skills → "Check compatibility"). Nothing is recorded.
  The class is `same_technology`, `adjacent_technology`, `cross_technology` or
  `incompatible`, with reason codes. An import refuses incompatible recipients
  (`compatibility.incompatible`); the rake import prints the class and reasons.
- Give a recipient production work in the company before importing: without recorded runs
  its technology is unknown and the transfer is `cross_technology`.
- **Cross-technology recipients** do not receive the package's source standards locks,
  registry refs, runtimes or technology-specific lessons (`GET /api/v1/capability_transfers/{id}`
  → `recipient_context.withheld`). Assess them on at least 5 Work Orders the recipient
  authored after the import in its own technology (the runs must record their runtimes);
  at least 9 of 10 must pass.
- **After recognition**, the monitor compares outcomes attributed to the transfer (outcome
  evidence on the skill; lesson outcomes of runs that pinned a lesson the transfer delivered)
  with the recipient's own pre-transfer baseline. When it flags a transfer it suspends the
  skill and the transfer shows `quarantine_recommended: true` (manager UI: "Quarantine
  recommended"). A person decides: quarantine or roll back the transfer, or re-verify the
  skill with a new held-out assessment. The monitor never verifies or quarantines.
- Note: the worker records its own Node runtime for every run, so real runs all look like
  `node` until it records repository technologies (ADR-0034, What is NOT claimed).

## Regenerating the v0.3 blueprint
```bash
ruby organization/blueprints/tools/extract_v0_3_from_demo.rb /path/to/demo_data.json \
  > organization/blueprints/aeos-org-blueprint.v0.3.0.yaml
```
The output is deterministic; `provenance.source_sha256` identifies the input.

## Troubleshooting
- `db:migrate` on a fresh database in Rails 8.1 loads `db/schema.rb` first; if
  you edit an unreleased migration, delete `schema.rb` and re-run `db:migrate`.
- Sign-in returns 403 `csrf-token-invalid` when the request Origin differs from
  the API host (e.g. a proxy that rewrites `Host`). Keep the Vite proxy's
  `changeOrigin` disabled.
