# Execution ledger — AEOS implementation directives

## v1.0 release candidate (2026-12-01)

Directives: v5.1 completion and verification, then the v1.0 final release directive (scope frozen to the Constitution, v5 and v5.1).
Branch `codex/aeos-v5`, draft PR #2 (https://github.com/LoyGenics/aeos/pull/2); release candidate `79ce9b0`. Nothing is merged to `main`.

| Workstream | Merge | Evidence | Remaining |
|---|---|---|---|
| Cleanup and preparation | `8660c47` | 26 merged worktrees and 10 empty v5 test databases removed after checking for unique work; dev database backed up and migrated (row counts unchanged); `invoice-utils` sandbox kept at `~/aeos-sandboxes/invoice-utils` with a recovery bundle; WO-0004–WO-0006 prepared as drafts by `aeos:acceptance:prepare` | Owner checklist A |
| CLAR BA clarification loop (ADR-0032) | `6560297` | `work_order_clarifications_api_test.rb`, `clarification.test.ts`, `clarifications.test.tsx` | Pre-approval analysis (C-7.3-04) |
| CTX code context, prompt caching, rework checkpoints (ADR-0033) | `5131bf6` | `codeContext.test.ts`, `httpModels.test.ts`, `reworkCheckpoint.test.ts` | Usefulness not measured |
| XFER transfer compatibility and negative transfer (ADR-0034) | `c032b9f` | `transfer_compatibility_gates_test.rb`, `capability_compatibility_api_test.rb` | Generalization (C-12.5-02) |
| GOV budgets, alerts, FinOps, idempotency, overdue, sprawl (ADR-0037) | `8549052` | `company_budgets_api_test.rb`, `company_budget_concurrency_test.rb`, `budget_alerts_api_test.rb` | Per-agent budgets (M-10.4-02) |
| RUNTIME telemetry, prediction confinement, HTTP providers (ADR-0038) | `81809e2` | `opentelemetry_tracing_test.rb`, `telemetry.test.ts`, `httpPlanningProviders.test.ts` | Live keys (checklist C) |
| SEC classification and data rights (ADR-0040) | `8be3759` | `work_order_data_classification_api_test.rb`, `episode_data_rights_api_test.rb`, `dataRights.test.ts` | Customer/project/tool authorization (C-19.1-04) |
| UI Needs you, capability forms, inspector | `13b0e88` | `action_items_api_test.rb`, `needsYou.test.tsx`, `capabilityActions.test.tsx`, `agentInspector.test.tsx` | Browser check by a person |
| WORLD department workspace (ADR-0014 amendment) | `0573a62` | `world.test.tsx`, `intelligence_and_world_api_test.rb` | Sprites and animation (post-release) |
| DEPLOY production Temporal, worker runner, runbooks (ADR-0039) | `33e0139` | Drill on a local copy of the production stack: backup and restore, token rotation, worker polling | Coolify itself (checklist F) |
| RES protocol v2 draft (research) | `7d1b354` | `docs/research/EXPERIMENT_PROTOCOL.md` Part A, READINESS | Owner budget, pinned model, human authors |
| CONSEQ replay and counterfactuals | not built | Stopped by the release freeze before any code | Post-release |

### Integration record

- **Review.** QA3 (v5 code) proved 8 defects; QA4-CP and QA4-RT (release-candidate code) proved 10. All were fixed after the failing test was merged (`c91d013`, `ae3eec7`, `0d0d995`) and recorded as ADR amendments. These were AI reviewers, not people.
- **Migrations.** The six v1.0 migrations were renumbered at integration into `20261201400001`–`20261201400006`; Rails 8.1 rejects timestamps more than a day ahead, and the timestamp check stays on.
- **Gates.** `bin/check` with `AEOS_TEMPORAL_E2E=1`, `AEOS_DOCKER_E2E=1` and `AEOS_E2E=1` passed on the code at `79ce9b0` (`All checks passed.`; later release-candidate commits change documentation only). Counts: core-api 713 runs, 5423 assertions, 0 failures, 100% OpenAPI response coverage; RuboCop (429 files), Zeitwerk, Brakeman (0 warnings) and bundler-audit clean; `scan:secrets` found no credentials in 1046 tracked files. contracts 261; standards 51 (golden-path e2e included: real `rails new` and verification), `check:snapshot`, skill evaluation cases and `check:repo`; context-intelligence 30; execution 189 (+1 skipped, Docker suite included); intelligence 163; research 39; workflow-worker 163; manager-web 140 plus build; Temporal workflow e2e 8 of 8. On this host the golden-path preflight needs `RBENV_VERSION=3.4.13` because rbenv's global Ruby (3.2.2) is not installed. Not run: the real Claude sandbox test, which makes live model calls.
- **GitHub Actions.** All four jobs passed on `6078831`; the final run on the release candidate is linked from the PR.

### Owner steps

All owner-only steps (approvals, independent verification and assessment, provider keys and logins, decisions, deployment, merge) are in [release/OWNER_ACCEPTANCE.md](release/OWNER_ACCEPTANCE.md). Record each result here.

## v5 checkpoint (2026-12-01)

Integration branch `codex/aeos-v5` starts from `0cb729b5040106c6b4a40fd1236ddd1989c0939f`. Two sessions worked on it:
an earlier one (commits up to `bc75ae7`) and the integration session that produced the record below.
Local and remote `main` matched that commit at preflight. Its [GitHub CI run](https://github.com/LoyGenics/aeos/actions/runs/46280666478)
passed all four jobs, including research lint, types and tests. The integration branch is local.
The baseline matrix tracks 271 requirement rows, of which 196 are integrated or stronger.
The read-only development database preflight counted 347 agents, 12 subsidiaries plus
the holding, 109 departments and 55 application tables. The new Academy table is a
branch migration, verified separately from that development database.

| v5 workstream | Checkpoint and evidence | Remaining work or blocker |
|---|---|---|
| W1 Operational learning (`C-12.3-02`, `C-12.6-01`, `C-12.7-01`, `C-12.8-01`) | Earlier session: `8e2b06f`, `9f6fc43` (pre-disclosure check, version authorship, monitoring, Temporal abandonment test). Integration: `ca70808` (ADR-0031): lesson review dates and `stale` (evaluated at read; never retrieved, exported or briefed), recheck before every disclosing model call (Temporal e2e: a lesson retired during the BA call stops the slice), outcomes attributed to the pinned digest. `8726796` closes the stale gap in capability evidence, export and Academy briefs. | WO-0003 still awaits independent human approval. Independent human lesson verification and a later supervised Work Order are required for live acceptance. [Acceptance runbook](runbooks/LOCAL_DEVELOPMENT.md#supervised-learning-loop-acceptance) |
| W2 AI Academy (`C-13.1-01`, `C-4.2-01`, `M-8.3-01`) | Earlier session: `1bd865d`, `42ee3d2` (practice assignments bound to learner); `b284143` UI. Integration: `c808e80` (ADR-0029): accepted practice opens a candidate skill; held-out assessment by an independent person; operational, suspended, revoked; regression monitoring. | Live practice run: an isolated exercise repository, a person's approval and a budget. Source-grounded research by the agent is not built. [Capability runbook](runbooks/LOCAL_DEVELOPMENT.md#capability-verification-and-transfer-adr-0029) |
| W3 Capability transfer (`C-2.1-01`, `C-4.1-02`, `C-12.5-01`) | `c808e80`, `a774d0b` (authorship rule), `2ae2d6f` (QA2 fixes): versioned capability profiles, digest-checked packages with a content screen, import as candidate only, recipient-side assessment on work authored after import, negative transfer, quarantine by package identity, rollback, file export/import between environments. | Live acceptance needs a skill verified by a person and two authorized agents or environments. Packages are unsigned; cross-technology generalization not built. |
| W4 Execution gateway (`C-6.1-02`, `C-6.1-04`, `C-19.2-01`) | Earlier session: `4611db0`, `b3b1201`, `0a16bf2` (supervised Anthropic HTTP planning, recorded in the ADR-0022 amendment). Integration: provider facts re-checked (no `codex` on PATH; Gemini not signed in; no provider key names set; Antigravity has no documented CLI). | No new live provider. Owner actions in [PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md). |
| W5 Context and economics (`C-9.4-01`, `C-9.7-01`) | `133dc5f` (ADR-0030): per-model context windows and role budgets; opt-in compact orchestration that keeps every gate. | Equivalent-task strategy comparisons, retrieved code slices (`C-9.3-01`) and checkpoint compaction remain open. |
| W6 Governance and FinOps (`C-8.5-02`, `C-8.8-03`, `C-19.5-03`, `C-5.2-11`) | `133dc5f`: workflow budget ledger across all model calls with cancellation and wall clock (Temporal e2e), standards lock and AGENTS.md pinned into the engineer worktree, skill evaluators on live outputs (advisory). `6428902`: workflow id as correlation id. QA2 runtime fixes: `9ac3154`. | OpenTelemetry not added (needs a dependency decision). Learning and organization-change budgets (`C-19.5-04`). A real `--max-budget-usd` stop is unobserved. |
| W7 Consequence intelligence (`C-11.4-02`, `C-11.6-01`, `C-12.4-01`) | `ca70808`: consequence chains with epistemic status (shared Ruby/TS validator and vectors), controlled patch reversal (Docker opt-in 12/12), consequence candidates and component retrieval; the scripted downstream-regression scenario in `consequenceLoop.test.ts` (demonstration, not evidence of effect). | Reproduction, replay and counterfactuals (`C-11.4-03`); a real model run producing a chain. |
| W8 Enterprise operations (`C-17.5-02`, `C-7.3-03`, `C-7.5-02`) | `7a58b3e`: evidence-bound handoffs and QA reviews recorded from the worker (first producer of `agent_interactions`). | BA clarification loop, artifact identity, cross-company attribution and measured organizational interventions remain open. |
| W9 Research (`C-21-01`, `A-12-01`, `C-22.9-01`) | `3005193`: literature review with 72 fetched and matched sources (draft v1). `6c46d00`: exact McNemar power planning; corrected READINESS figures. READINESS lists the design changes the review calls for. | Lock the protocol with the new controls, author tasks across repositories, pin a model, authorize budget. |

### Integration record (2026-12-01)

- **Workstreams and review.** W2/W3, W5/W6, W1/W7 and the W9 literature review ran as separate AI agents in git worktrees. The integration lead merged them, resolved conflicts and fixed cross-workstream gaps (`a774d0b`, `8726796`).
- **QA2 review.** An independent AI reviewer, not a person, attacked the merged capability, interaction and runtime code. It wrote failing tests for 16 defects (`5bfcd4e`). Separate AI engineers fixed them: core-api in `2ae2d6f`, runtime in `9ac3154`. Details are in the QA2 amendments to ADR-0029 and ADR-0030.
- **Schema check.** `schema.rb` was merged by hand after each merge. Migrating a fresh database produced the same structure as `db:schema:load` (pg_dump comparison).
- **Gates.** `bin/check` with `AEOS_TEMPORAL_E2E=1` passed after every merge. The final run is in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md#test-and-gate-results). The branch is local and has no GitHub CI run.

### v5 human steps (none of these can be done by an agent)

1. Approve WO-0003 and request a supervised run; accept or reject the result as an independent reviewer.
2. Verify a candidate lesson with held-out evidence as a person who did not author it, then run a later related Work Order (learning-loop runbook).
3. Run the database migrations on the development database (`bin/rails db:migrate`) before using this branch.
4. For capability acceptance: assign Academy practice, accept it, open the skill, and have an independent person assess it on held-out authored work. Optionally export and import it, then assess the recipient (capability runbook).
5. Providers: install Codex officially in an environment with confined reads; sign in to Gemini CLI; or set `AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY` with an approved spend limit ([PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md)).
6. Decide on unattended use, on adding OpenTelemetry (a new dependency), and whether to accept ADR-0029, ADR-0030 and ADR-0031 (`Proposed`).
7. Before any main experiment: authorize budget and a pinned model, and lock the protocol with the controls listed in [research/READINESS.md](research/READINESS.md).
8. Review and push `codex/aeos-v5` and open a pull request when satisfied; CI has not run on it.

Reproduce the local checks with `bin/check`; set `AEOS_TEMPORAL_E2E=1` with a running
Temporal dev server, `AEOS_DOCKER_E2E=1` for container tests, and `AEOS_E2E=1` for the
golden path. The real Claude model smoke test is a separately authorized opt-in.

## v4 historical record

Recovery checkpoint for the directive received on 2026-11-29 (see `docs/requirements/` for the
specification it supplements). Each workstream ran in its own git worktree and branch; the
integration lead merged verified branches into `main`, ran `bin/check`, and pushed.

Base: `main` @ `320dfcb` (adds `AEOS_TEST_DATABASE` so worktrees use separate test databases).
Historical state: `main` @ `a04906a` with W11. W13 documentation merged later in `bb139c1`.
`bin/check` on `a04906a` (recorded by the integration lead): core-api 446 runs / 3436 assertions,
contracts 152, standards 50, context-intelligence 26, execution 84 (+12 opt-in), intelligence 148,
research 31, workflow-worker 63 (+2 opt-in), manager-web 97 — all passed. Terms (designed,
implemented, integrated, tested, independently verified, live verified, scientifically validated)
are defined in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Workstreams

| ID | Scope | ADR | Status | Merge commit | Evidence |
|---|---|---|---|---|---|
| W1 | Learning loop: memory selection, context delivery to the model input, candidate lessons, usefulness | 0019 | merged | `51219a2` | `learningLoop.test.ts` (fake core-api and fake CLI capturing real argv and stdin); not live |
| W2 | Learning integrity: evidence-checked promotion L0–L3, independent evaluator, registry refs, adversarial tests (Ruby and TypeScript) | 0020 | merged | `534999e` | 104 shared gate vectors (Ruby and TypeScript), 13 adversarial model tests |
| W3 | Execution isolation: Docker boundary for agent-written commands, Claude Code sandbox, enforced budgets, negative tests | 0021 | merged | `e87a9c9` | Real Docker negative tests 11/11; real Claude sandbox session: curl exit 56, `$HOME` write refused |
| W4 | Universal AI gateway: capability router, AI connections, Codex / Gemini / HTTP adapters, probes | 0022 | merged | `c81b2b6` | Fake CLIs and servers; live probes: Claude Code logged in, Codex install broken, Gemini not signed in, no API keys (BLOCKED_EXTERNAL) |
| W5 | Scheduled operations and Technology Radar (live public-registry scan), UI | 0023 | merged | `f7b348f` | Live scan: 50 dependencies, 0 errors, adopt 47 / trial 2 / hold 1 |
| W6 | Enterprise operations: customer requests, dependency-aware plans, blockers, replanning, delivery | 0025 | merged | `2ada50e` | `customer_requests_api_test.rb`, `work_order_dependencies_api_test.rb`; not live |
| W7 | Organizational evolution: applying approved changes, gap detection, verified performance | 0024 | merged | `6c36b0b` | `intervention_applier_test.rb`, `capability_gap_detector_test.rb`, `performance_report_test.rb`, `evolution_api_test.rb`; not applied to the real organization |
| W8 | Executable AEOS-CEB research platform and tiny real pilot | 0027 | merged | `53a3a96` | 31 research tests; pilot CEB-PILOT-001: n = 2 paired units, inconclusive, gain driven by one blocked prediction, $0.4537 estimated |
| W9 | Traceability matrix and gap register at `320dfcb` | — | merged (commit) | `bdfb444` | Superseded by the W13 re-classification |
| W10 | Operations Network: graphs, live trace, replay, root-cause view | 0026 | merged | `5caf409` | `operations_network_api_test.rb`, `operationsNetwork.test.tsx` |
| W1b | Learning-loop fixes against the real lesson API: served digests, outcomes, recommendations, abandoned episodes, `skip_experience` in the UI | 0019 amendment | merged | `b847ee2` | `workflow_worker_lessons_api_test.rb` replaying `workflow-worker-lesson-requests.json` |
| QA1 | Independent adversarial review; failing tests first, then fixes | amendments to 0018, 0020, 0021, 0023–0026 | merged as FIX-A and FIX-B | `a291732` (governance, tenancy, scheduler), `906bc34` (execution and prompt) | `qa1_*` tests in core-api, execution and context-intelligence |
| W12 | Lesson management UI, scheduled expiry sweep, run heartbeat | amendments to 0016, 0020, 0023, 0024 | merged | `3e8bdac` | `lessonManagement.test.tsx`, `scheduled_expiry_sweep_api_test.rb`, `agent_run_heartbeat_api_test.rb`, `runHeartbeat.test.ts`; not live |
| W11 | Security advisories (OSV), relevance assessment, AI Academy briefs and study queues | 0028 | merged | `a04906a` | `radar_advisories_and_academy_api_test.rb`, `advisory_evaluation_test.rb`, `academy.test.tsx`; live: repo `aeos` 47 advisory checks / 0 advisories, fixture repo 40 real OSV advisories, 44 briefs |
| W13 | Documentation engineering: README, status, traceability, gap register, provider and research readiness, architecture docs | — | merged | `bb139c1` | Test suites and `scan:secrets`, `check:snapshot`, `check:repo` re-run at `a04906a`; every cited path checked to exist |

### v4 remaining-work snapshot

Ordered by what the gap register ranks highest ([GAP_REGISTER.md](GAP_REGISTER.md)):

- Live acceptance of the learning loop through the worker (needs the human step below), then a controlled comparison sized from pilot variance.
- A second live provider: Codex or Gemini once the owner fixes the install or login; an API-key backend, which also gives a pinned model and an unattended route.
- Route `structured_text` through an HTTP adapter (none is wired into the worker).
- Compile the standards lock and `AGENTS.md` into agent worktrees (`pinStandards` is unused); run skill evaluators on live outputs; render retrieved code slices into the supplied context.
- A producer of `agent_interactions`; the Living World department level and animation; richer Agent Inspector.
- OpenTelemetry and run-budget alerts; add `@aeos/research` to `.github/workflows/ci.yml` and run CI on the current tree (GAP_REGISTER E1).
- Customer principals and a portal; a BA clarification loop; cross-company chargeback producer; an Artifact entity.
- Research: lock the main protocol, literature review, end-to-end evolution mode, a curated dataset, Organizational track conditions.
- AI Academy practice, capability evaluation and training workflow (ADR-0028 delivers briefs and study queues only).
- Decide whether `@aeos/intelligence` modules without an importer should be deleted or held to shared vectors (GAP_REGISTER E5).

### v4 human steps snapshot

Approvals, acceptance and lesson verification are never done by agents or services (Claude Code's oversight
check refused delegate acceptance on 2026-11-29; the QA1 fixes made it a rule in core-api).

1. **Approve WO-0003** (prepared, low risk, ready) in the Approvals page, then request its run from the UI ("Run with AI agents"), supervised, with the worker, Temporal and Docker running. Accept or reject the result as an independent reviewer.
2. **Verify a candidate lesson as an independent person** with held-out evidence (ADR-0020): add a recommendation by revising the candidate, evaluate it on recorded episodes of other Work Orders, then verify. This is needed for the live learning-loop acceptance: until a lesson is verified the worker has nothing to retrieve.
3. **Optional:** create a standing approval policy (low risk, one company, at most 90 days) on the Approvals page, and, as an enterprise admin, the daily expiry-sweep schedule (steps in `docs/runbooks/LOCAL_DEVELOPMENT.md`). Nothing is scheduled by default.
4. **If those providers are wanted:** fix the Codex install and sign in; sign in to the Gemini CLI (or set `GEMINI_API_KEY`); provide API keys. Exact steps: [PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md).
5. **Decide on unattended use:** Claude Code's unattended-use terms are unverified, so every run is supervised. Unsupervised runs need an Anthropic API key (and the HTTP-adapter routing above) or verified terms.
6. **Optional:** accept or amend ADR-0010, 0023, 0024 and 0028 (still `Proposed`); import the pilot bundle into core-api if the Observatory should show it; supply the canonical `ai_enterprise_org_blueprint_v0_3.json` if it exists (ADR-0006).
7. **Before any main experiment** ([research/READINESS.md](research/READINESS.md)): budget, a pinned model, and permission for unattended runs.
