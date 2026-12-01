# Implementation status

Last updated: 2026-12-01 for the **v1.0 release candidate** (`79ce9b0` on `codex/aeos-v5`, draft PR #2; release
documents in [release/](release/)). Before that: Implementation Directive v5.0 on top of `main` at `0cb729b`. Earlier sections describe `a04906a` (v4.0) unless a
row says otherwise. The v5 record, with commits and remaining human steps, is in
[EXECUTION_LEDGER.md](EXECUTION_LEDGER.md).
This file is the hand-off record for future sessions: update it in the same change as the
code. Requirement-level status: [TRACEABILITY.md](TRACEABILITY.md) and
[GAP_REGISTER.md](GAP_REGISTER.md). Provider status: [PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md).
Research status: [research/READINESS.md](research/READINESS.md). Plan: [ROADMAP.md](ROADMAP.md).
Long-term intent: [PROJECT_CONSTITUTION.md](PROJECT_CONSTITUTION.md) — never confuse
constitution intent with the built state below.

## Terms

These words are used in this order of strength and are never interchanged.

| Term | Meaning here |
|---|---|
| designed | A document or contract describes it (ADR, schema, protocol). |
| implemented | Code exists, with unit tests, but the real workflow does not call it. |
| integrated | Wired into the real workflow (worker, API, UI) and exercised by that path. |
| tested | Automated tests pass; says nothing about real models or real providers. |
| independently verified | Someone other than the author attacked or checked it: the QA1 adversarial review (defects found, fixed, retested) or an independent human reviewer accepting a Work Order. |
| live verified | A recorded real run against a real provider, container runtime or public service. Cited only as recorded below. |
| scientifically validated | A pre-registered, adequately powered experiment with a defensible result. **Nothing in this repository qualifies.** |

## Test and gate results

**v1.0 release candidate (`79ce9b0`, 2026-12-01).** `bin/check` with `AEOS_TEMPORAL_E2E=1`, `AEOS_DOCKER_E2E=1` and `AEOS_E2E=1` passed on the code at `79ce9b0` (`All checks passed.`; later release-candidate commits change documentation only). Counts: core-api 713 runs, 5423 assertions, 0 failures, 100% OpenAPI response coverage; RuboCop (429 files), Zeitwerk, Brakeman (0 warnings) and bundler-audit clean; `scan:secrets` found no credentials in 1046 tracked files. contracts 261; standards 51 (golden-path e2e included: real `rails new` and verification), `check:snapshot`, skill evaluation cases and `check:repo`; context-intelligence 30; execution 189 (+1 skipped, Docker suite included); intelligence 163; research 39; workflow-worker 163; manager-web 140 plus build; Temporal workflow e2e 8 of 8. On this host the golden-path preflight needs `RBENV_VERSION=3.4.13` because rbenv's global Ruby (3.2.2) is not installed. Not run: the real Claude sandbox test, which makes live model calls.

**v5 (`codex/aeos-v5`, 2026-12-01).** `bin/check` with `AEOS_TEMPORAL_E2E=1` and `AEOS_DOCKER_E2E=1` passed at `9ac3154` (the
QA2 runtime-fix merge) on 2026-12-01. Counts: core-api 608 runs, 4418 assertions, 0 failures,
100% OpenAPI response coverage; RuboCop, Zeitwerk, Brakeman (0 warnings) and bundler-audit clean;
`scan:secrets` found no credentials in 936 tracked files. TypeScript packages: contracts 249;
standards 50 (+1 opt-in), `check:snapshot`, `check:repo` and 15 skill evaluation cases; context-intelligence 26;
execution 167 (+1 skipped, Docker suite included); intelligence 163; research 39;
workflow-worker 113; manager-web 105 plus build. Temporal workflow e2e: 6 of 6 on a local
Temporal dev server. Not run: the golden-path e2e (`AEOS_E2E=1`) and the real Claude sandbox test,
which makes live model calls. The branch is local and has no GitHub CI run.

v4 record:

Main `a04906a`: `bin/check` passed (recorded by the integration lead): core-api 446 runs,
3436 assertions, 100% OpenAPI response coverage; contracts 152; standards 50; context-intelligence
26; execution 84 (+12 opt-in); intelligence 148; research 31; workflow-worker 63 (+2 opt-in);
manager-web 97. W13 re-ran these suites in its worktree at the same commit and got the same
counts with 0 failures, plus `scan:secrets` (no credentials in 867 tracked text files), `check:snapshot`
(registry `0.3.1`) and `check:repo`. Not re-run by W13 and not in `bin/check` by default:
the golden-path e2e (`AEOS_E2E=1`), the Temporal workflow e2e (`AEOS_TEMPORAL_E2E=1`), the Docker
negative tests (`AEOS_DOCKER_E2E=1`) and the real Claude sandbox test (`AEOS_CLAUDE_SANDBOX_E2E=1`).
GitHub CI last ran green for [LoyGenics/aeos#1](https://github.com/LoyGenics/aeos/pull/1)
(2026-11-28); no CI run is recorded for the v4.0 work, and `.github/workflows/ci.yml` does not
run `@aeos/research` (GAP_REGISTER E1).

## Live evidence (recorded runs)

| Run | Date | Result as recorded |
|---|---|---|
| WO-0001 "Round invoice discounts to the nearest cent" — real Claude Code (`claude-sonnet-5-5`), Temporal dev server, sandbox repository `invoice-utils` | 2026-11-28 | Approved by an independent human reviewer; engineer run completed (5 tool calls, 25,254 input + 47,347 cached + 1,256 output tokens actual, $0.118 estimated); before/after check 0 regressions; deterministic QA verdict `accepted`; independent re-run 3/3 pass (base 1/2); episode recorded (`data_origin: production`, 10 usage events). BA / Architect used 24,219 / 23,089 input tokens (later recorded as agent runs) |
| WO-0002 — real Claude Code, same sandbox repository | 2026-11-29 | QA rejected `f223ee9` because of the pre-existing failing rounding test (the one WO-0001 fixes); the independent reviewer accepted both WO-0001 and WO-0002 and both revisions were merged into the sandbox `main` (`42a27e8`, conflict in `src/invoice.mjs` resolved by hand); `node --test test/` there: 6 pass, 0 fail |
| Medium-risk smoke test with Claude Code (sandbox, no control-plane records) | 2026-11-28 | Sealed `standard`-depth prediction received 11:28:51Z, first change 11:28:52Z; 4/5 tests passed, the remaining failure being the pre-existing rounding test the prediction itself named |
| W3 real Docker negative tests (`AEOS_DOCKER_E2E=1`) | 2026-11-29 | 11/11: no route or DNS, read-only root, writes only to workspace and tmpfs, no host variables, uid ≠ 0 with no capabilities, timeout and cancel remove the container, pids limit, QA mount read-only, `.git` read-only, full vertical slice with engineer checks rw and regression/QA ro in containers (ADR-0021) |
| W3 real Claude sandbox session (`AEOS_CLAUDE_SANDBOX_E2E=1`, haiku) | 2026-11-29 | Sandboxed `curl https://example.com` failed (exit 56, not allow-listed) while the host reached it; a Bash write to `$HOME` was refused; writes inside the worktree were committed (ADR-0021) |
| W5 live Technology Radar scan (worker code path, public registries, throwaway database `aeos_core_w5_live`) | 2026-11-29 | 50 dependencies, 50 entries, 0 errors (npm 35, RubyGems 12, GitHub 3); adopt 47, trial 2 (`typescript`, `ruby/ruby`), hold 1 (`ajv-formats`); a second run superseded all 50 entries; a second claim with nothing due fired nothing (ADR-0023) |
| W11 live acceptance (worker CLI against registry.npmjs.org, rubygems.org, api.github.com and api.osv.dev; throwaway database `aeos_core_w11_live`) | 2026-11-29 | Repository `aeos`: 50 dependencies, 50 entries, 0 errors, 47 advisory checks (35 npm, 12 RubyGems; 3 GitHub toolchains not covered), 0 advisories. A labelled fixture repository pinning old versions (lodash 4.17.20, minimist 1.2.5, rack 2.2.3) returned 40 real OSV advisories (critical 2, high 17, moderate 15, low 6, all `in_range`) and put those three dependencies on hold. 44 Academy briefs built (40 security advisories, 3 major upgrades, 1 unmaintained); a manual rebuild wrote nothing and a rescan refreshed 3 briefs (ADR-0028) |
| W4 provider probes on this host | 2026-11-29 | Claude Code logged in (`claude.ai` login); Codex install broken (empty platform binary directory); Gemini CLI exit 41 (not signed in); no API keys set, so every API provider is BLOCKED_EXTERNAL (ADR-0022, [PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md)) |
| W8 pilot CEB-PILOT-001 — real Claude Code, commands in Docker, dataset `ceb-ledger@1.0.0` | 2026-11-29 | 2 held-out tasks × 2 conditions × 1 seed = 4 of 4 runs executed (n = 2 paired units). Consequence-aware: T2 and T4 pass. No-memory: T4 passes; T2 was blocked at the impact-prediction gate before any change, so its oracle failure reflects the gate, not an engineering outcome. Gain 0.5, bootstrap 95% CI [0, 1], exact sign test p = 1: **inconclusive**; the gain is driven by that one blocked run. Estimated cost $0.4537 ($0.1349 no-memory, $0.3188 consequence-aware; subscription CLI estimates, not invoices); no regressions. The model is not pinned. Bundle: `packages/research/experiments/ceb-pilot-001/` |

**v1.0 added no live runs either.** The release-candidate work (BA clarification loop, code context, prompt caching, rework checkpoints, transfer compatibility and the negative-transfer monitor, company budgets and alerts, OpenTelemetry, five HTTP planning routes, prediction read confinement, data classification and data rights, the Needs you page, the department workspace, production Temporal and the worker runner) was exercised only with fakes, a local Temporal server, Docker and a local copy of the production stack. The owner's acceptance steps are in [release/OWNER_ACCEPTANCE.md](release/OWNER_ACCEPTANCE.md).

**v5 added no live runs.** Every v5 capability below was exercised with fake CLIs, fake or real core-api,
a real Temporal dev server and, for patch reversal, real Docker containers, but never with a real model,
a real provider key or a person's approval.

**Not live verified:** agent skills, held-out assessment and capability transfer (ADR-0029); the
workflow budget ledger, standards pinning, skill evaluators on live outputs and per-model context
limits (ADR-0030); consequence chains, patch reversal, lesson review dates, continuous revocation and
attributed outcomes (ADR-0031); recorded agent interactions; supervised Anthropic HTTP planning;
the operational learning loop through the Temporal worker against a real core-api
(no lesson has been verified by an independent person, so the worker has never retrieved a core-api lesson in a real
run); Codex, Gemini and every HTTP provider; scheduled Work Orders; applying an organization change;
cross-company work; heartbeats during a real run; the Living World and Operations Network in a real browser.

## Milestone 0 — Repository and architecture foundation

| Item | Level | Evidence |
|---|---|---|
| Monorepo (6 TypeScript packages, workflow worker, manager web, Rails 8.1 API), toolchain pins | integrated, tested | `pnpm-workspace.yaml`, ADR-0001 |
| `bin/setup`, `bin/dev`, `bin/check` | integrated | `bin/check` runs every gate across Rails and all JS/TS packages including research; `bin/dev` starts core-api and manager-web only, not the worker |
| CI workflow | integrated, live verified for #1 only | `.github/workflows/ci.yml` (core-api, TypeScript packages except research, golden-path e2e, workflow-worker e2e on a Temporal dev server); green for PR #1 on 2026-11-28 |
| Production images and Coolify stack | implemented; not deployed | Built and smoke-tested locally 2026-11-28; decision: AEOS runs locally only (`docs/runbooks/COOLIFY.md` kept for later) |
| Docker Compose (PostgreSQL 18, opt-in `temporal` profile) | implemented | `temporal` profile verified healthy locally 2026-11-28; native PostgreSQL used locally |
| Docs, Constitution v3.0, ADRs 0001–0028, `AGENTS.md` / `CLAUDE.md` | designed | `docs/DECISIONS.md` (ADR-0010, 0023, 0024 and 0028 still `Proposed`) |

## Milestone 1 — Organization and governance foundation

| Item | Level | Evidence |
|---|---|---|
| Rails 8.1 API, PostgreSQL 18, UUIDv7, composite tenant FKs, 55 tables | integrated, tested | `services/core-api/db/schema.rb`, `integrity_test.rb` |
| Holding, 12 subsidiaries, 7 executive domains, 23 offices, 109 departments, 347 positions and agents (blueprint still `derived`, ADR-0006) | integrated, tested | `blueprint_importer_test.rb`, `organization_test.rb` |
| Authentication (cookie sessions, CSRF, Origin, bearer tokens, rate limit) and Pundit authorization (404 hiding) | integrated, tested | `sessions_test.rb`, `authorization_test.rb` |
| Append-only audit log, transactional outbox (25 event schemas, each with a producer) | integrated, tested | `integrity_test.rb`, `approvals_and_outbox_test.rb`; `Governance::AppendOnlyGuard` covers 13 history tables |
| Tenancy hardening after QA1 (idempotency replays, cross-company references, progress details) | independently verified (QA1), tested | `qa1_idempotency_replay_test.rb`, `qa1_cross_company_references_test.rb`, `governance_hardening_api_test.rb` |

## Milestone 2 — Standards and Skills OS (ADR-0011)

| Item | Level | Evidence |
|---|---|---|
| Registry `0.3.1` (27 standards), 3 candidate skills, golden path `rails-api-postgresql` | integrated, tested | `governance/standards/registry.v1.yaml`, `skills/`, `governance/registry.snapshot.json` (`check:snapshot` passes) |
| `@aeos/standards` resolver, compiler, skill evaluators, lockfile recovery | tested | 50 tests (+1 opt-in e2e); `check:repo` passes |
| `Standards::RegistryImporter` with strict SemVer comparator | tested | `registry_importer_test.rb` |
| Golden path real e2e (`rails new` + verification) | live verified (CI) | GitHub CI run 46128935328, job "golden path e2e" (2026-11-28) |
| Skill evaluators on live agent outputs | integrated, tested (v5); advisory; not live | ADR-0030; `skillEvidence.ts`, `runtimeGovernance.test.ts`. A failing evaluation is shown in the review note and never changes a verdict |
| Compiling the lock and `AGENTS.md` into agent worktrees | integrated, tested (v5); not live | ADR-0030; `workspace.ts` pinning, `standardsPin.test.ts`, Temporal e2e. Digests checked at prepare, slice start and worktree creation; pinned files never enter the revision under review (QA2 fix). Whether the CLIs read them under `--restricted` is unobserved |

## Milestones 3–6 — Work Orders, execution, software slice, operations

| Item | Level | Evidence |
|---|---|---|
| Work Orders, 14-state lifecycle, runaway caps, immutable transitions, approvals with DB-enforced independence, capability matching, backend registry | integrated, tested | `lifecycle_test.rb`, `operations_api_test.rb`, `approvals_and_outbox_test.rb` |
| Human-only approval and acceptance (a service or AI principal can no longer resolve approvals or accept work) | independently verified (QA1), tested | ADR-0018 amendment; `qa1_human_only_governance_test.rb`, `governance_hardening_api_test.rb` |
| Standing approval policies (low risk, ≤ 90 days, revocable, never the author's own request) | integrated, tested | ADR-0018; `standing_approval_policies_api_test.rb` |
| Agent runs, sealed predictions with control-plane `received_at`, Ruby invariants port | integrated, tested | `run_orchestrator_and_experience_test.rb`, `experience_invariants_test.rb`; receipt ordering live verified in the 2026-11-28 medium-risk smoke test |
| Temporal workflow worker (`softwareWorkOrderWorkflow`), service principal, dispatcher with crash recovery, UI-initiated runs | integrated, tested | `activities.test.ts`, `dispatcher.test.ts`, `workflow.e2e.test.ts` (real Temporal server, fake core-api and CLI), `execution_requests_api_test.rb` |
| Claude Code BYOR runner, deterministic QA, before/after regression evidence, sealed redacted episodes | live verified (supervised) | WO-0001, WO-0002 (above); `claudeCode.test.ts`, `pipeline.test.ts` |
| Capability router and AI connections (Claude Code, Codex, Gemini CLI adapters; HTTP adapters for Anthropic, OpenAI-compatible, Gemini; speech and image adapters) | router and connections integrated, tested; adapters other than Claude implemented only | ADR-0022; `router.test.ts`, `routing.test.ts`, `cliAdapters.test.ts`, `httpModels.test.ts`, `ai_connections_api_test.rb`. The worker drives only the three CLI backends; Codex and Gemini cannot run here; HTTP adapters never ran with a real key |
| Docker command isolation (fail closed), Claude Code native sandbox, Work Order budgets enforced for the engineer session, `enforcement` record | integrated, tested; live verified (Docker 11/11, Claude sandbox session) | ADR-0021; `sandbox.test.ts`, `sandbox.docker.test.ts`, `claudeSandbox.e2e.test.ts`. Not exercised live: `--restricted` file-tool confinement, `Edit(.git)` rules, Linux sandbox, a real budget stop |
| Host git hardening, worktree pointer integrity, quoted requester text, redaction of provider keys, Codex read gate | independently verified (QA1), tested | ADR-0021 amendment 1; `qa1_git_hooks.test.ts`, `worktreeIntegrity.test.ts`, `qa1_supply_delimiters.test.ts`, `qa1_redactor.test.ts` |
| Workflow budget ledger across every model call (BA, Architect, prediction, engineer session), wall-clock bound, cancellation with real usage | integrated, tested (v5); Temporal e2e; not live | ADR-0030; `budgetLedger.ts`, `workflowBudget.ts`, `runtimeGovernance.test.ts`, `workflow.e2e.test.ts`. Per workflow, not per Work Order. A real `--max-budget-usd` stop was not observed |
| Per-model context windows and role budgets; opt-in compact orchestration (skips only the Architect call for low-risk work) | integrated, tested (v5) | ADR-0030; `modelLimits.ts`, `orchestration.ts`. Unknown models get a conservative 32K window |
| Supervised Anthropic HTTP planning (BA and Architect only) | integrated, tested (v5); not live | ADR-0022 amendment; `httpPlanning.ts`, `routing.test.ts` (loopback fake API). No key configured |
| Agent interactions (BA, Architect, Engineer handoffs; QA review) recorded from the worker with the source run's metadata digest | integrated, tested (v5); not live | ADR-0026 amendment; `interaction_recorder.rb`, `interactions.ts`, `agent_interactions_api_test.rb`. Reported after the slice, so never shown as active |
| Worker requests carry the Temporal workflow id as `X-Correlation-Id` | integrated, tested (v5) | `coreApi.ts`, `worker.ts`, `correlation.test.ts` |
| Run heartbeat from worker to core-api | integrated, tested; not live | ADR-0016 amendment; `agent_run_heartbeat_api_test.rb`, `runHeartbeat.test.ts` |
| FinOps usage ledger with measurement classes | integrated, tested | `usage_events`, `/api/v1/finops/summary`, `operations_api_test.rb`; `internal_chargeback` is never set by any producer |
| Customer requests: intake, versioned plans (approved by a person other than the author), dependency edges with cycle check, replanning, blockers, allocation suggestions, delivery | integrated, tested | ADR-0025; `customer_requests_api_test.rb`, `work_order_dependencies_api_test.rb`, `planning_and_progress_test.rb`, manager-web `customerRequests.test.tsx`. Operator-side only; no customer principals |
| Cross-company Work Orders (`requesting_company`) | tested through the API; not live | `customer_requests_api_test.rb`; no real two-company deliverable; no chargeback producer |
| Scheduled operations (once, cron, event; exactly-once occurrences, overlap, budget, retries, firing-time checks) | integrated, tested; independently verified (QA1); live verified for radar scans only | ADR-0023; `schedules_api_test.rb`, `qa1_scheduler_radar_test.rb`, `cron_expression_test.rb`, `scheduler.test.ts`. Nothing is scheduled by default |
| Daily expiry sweep of temporary organizational structure as a schedule target | integrated, tested; not scheduled, not live | ADR-0024 amendment; `scheduled_expiry_sweep_api_test.rb`; an enterprise admin must create the schedule |

## Milestone 7 — Manager UI, Operations Network, Living World

| Item | Level | Evidence |
|---|---|---|
| Concept A (Premium Isometric 2.5D) selected by a human; assets with provenance manifest | designed | ADR-0014, `design/assets/concept-a/manifest.json` |
| Server-owned projection and SSE stream, honest `stale` / `no_activity_recorded` | integrated, tested | `projection_builder_test.rb`, `world_stream_api_test.rb`, `worldStream.test.tsx` |
| Manager web: 18 navigation pages (overview, Living World, Operations Network, organization, Work Orders, Customer Requests, agents, AI connections, Scheduled Operations, standards, experience, Technology Radar, AI Academy, evolution, FinOps, research, approvals, audit), light/dark/system | integrated, tested | 97 jsdom tests, lint, typecheck, `check:api`, build; no browser, accessibility or performance suite |
| Operations Network: Organization, Work Dependency, Interaction and Experience graphs; Work Order trace with step-through replay; root-cause investigation; organization history | integrated, tested; independently verified (QA1, work graph edges) | ADR-0026; `operations_network_api_test.rb`, `projections_test.rb`, `qa1_work_graph_dependencies_test.rb`, `operationsNetwork.test.tsx`. Dependency-free SVG; React Flow and ELK.js not adopted. Interaction graph shows run order and verifications because nothing produces `agent_interactions` |
| Living World levels | integrated | enterprise and company-interior scenes only; the department-workspace scene exists in the API and is never requested; no sprites or animation |
| Route code splitting, 347-agent dev-build profile | tested; measured once | ADR-0015 (main chunk 644.40 kB → 62.33 kB; 0 long tasks; paint timings not measured) |

## Milestones 8–10 — Experience, lessons, organizational evolution

| Item | Level | Evidence |
|---|---|---|
| Episode capture, redaction, applied-experience record, abandoned episodes for unsuccessful runs | integrated, tested; capture live verified | ADR-0019; `learningLoop.test.ts`, `pipeline.test.ts`; abandoned episodes not live |
| Deterministic distiller and worker lesson recorder (candidates only, idempotent by key) | integrated, tested | `distill.ts`, `lessonRecorder.ts`; `coreApiVectors.test.ts` + `workflow-worker-lesson-requests.json` replayed by `workflow_worker_lessons_api_test.rb` |
| Evidence-gated lesson lifecycle (L0–L3, versions with digests, independent person, ≥ 4/5 held-out cases from other Work Orders, zero regressions, contradictions, outcomes, registry-ref promotion, rollback) | integrated, tested; independently verified (QA1 independence fix) | ADR-0020; `lesson_gates_test.rb`, `lesson_manager_test.rb`, `experience_lessons_api_test.rb`, `qa1_lesson_independence_test.rb`; 104 shared gate vectors (Ruby and TypeScript) + 13 adversarial model tests |
| Lesson management UI (versions, evaluations, outcomes, contradictions, revise, roll back, promote) | integrated, tested | `lessonManagement.test.tsx` |
| Lesson review dates and `stale` status (default 90 days; stale at read, never retrieved, exported or briefed), continuous revocation before every disclosing model call, outcomes attributed to the pinned digest (`helped`, `harmed`, `no_observable_effect`, never causal) | integrated, tested (v5); Temporal e2e; not live | ADR-0031; `lesson_review_sweeper.rb`, `lessonDisclosure.ts`, `lesson_review_and_consequence_test.rb`, shared gate vectors. Two narrow disclosure windows remain (ADR-0031 §2) |
| Consequence chains in sealed episodes (dependency, observation, effect, mechanism links with epistemic status checked by a shared Ruby/TypeScript validator), controlled patch reversal for regressed checks, consequence candidates and component-based retrieval | integrated, tested (v5); Docker patch reversal 12/12 (opt-in); not live | ADR-0031; `consequence.ts`, `consequence_chains.rb`, `consequenceLoop.test.ts` (a labelled demonstration, not a scientific claim) |
| Agent skills: candidate from accepted Academy practice, independent human held-out assessment (≥ 4/5, zero regressions, authored work only, no reused or earlier-practice cases), operational / suspended / revoked, versioned capability profiles | integrated, tested (v5); independently reviewed by an AI reviewer (QA2) and fixed; not live | ADR-0029 and its QA2 amendment; `skill_manager.rb`, `capability_gates.rb`, `agent_capabilities_api_test.rb`, `qa2_agent_skill_test.rb`; manager-web skills panel |
| Capability packages and transfer: export by a person with a content screen and digest, import as `candidate` only, recipient-side assessment on work authored after import, negative transfer, quarantine by package identity, rollback, file export/import between environments | integrated, tested (v5); independently reviewed (QA2) and fixed; not live | ADR-0029; `transfers.rb`, `package_builder.rb`, `content_screen.rb`, `capability_transfers_api_test.rb`, `qa2_capability_transfer_test.rb`. Packages are unsigned; the content screen is heuristic |
| Academy practice assignments bound to a learner and a draft Work Order; manager UI | integrated, tested (v5); not live | ADR-0028 amendment; `practice_assignments.rb`, `PracticeAssignments.tsx` |
| Worker memory policy and context supply (policies, rules, skills, Work Order and verified lessons rendered into every model input, re-verified before the call; outcomes posted after each run) | integrated, tested; supply observed live in the CEB pilot | ADR-0019 and amendment; `memoryPolicy.test.ts`, `supply.test.ts`; pilot `supplied_context_digest` |
| Capability gap detection, apply and revert of 12 intervention kinds, reviews recorded by reviewers, verified-contribution performance | integrated, tested; independently verified (QA1 review forgery fix) | ADR-0024; `capability_gap_detector_test.rb`, `intervention_applier_test.rb`, `performance_report_test.rb`, `evolution_api_test.rb`. No change applied to the real organization |
| Technology Radar (authorized sources, scans, rings derived by core-api, freshness, report) and UI | integrated, tested; live verified (scans 2026-11-29) | ADR-0023; `ring_policy_test.rb`, `technology_radar_api_test.rb`, `radar.test.ts` |
| Security advisories (OSV.dev, re-checked by core-api against recorded ranges; CVSS v3 scoring; advisories drive the `hold` ring) and a stored relevance / urgency / expected-value / upgrade-effort assessment | integrated, tested; live verified | ADR-0028; `advisory_evaluation_test.rb`, `radar_advisories_and_academy_api_test.rb`, `radar.test.ts`; live results above. npm and RubyGems only (GitHub toolchains not checked); CVSS v4 not scored; rule-based, no model |
| AI Academy: deduplicated `data_only` briefs from verified inputs (confirmed advisories, radar entries, verified lessons), per-role study queues, research needs | integrated, tested; build run live (44 briefs) | ADR-0028; `radar_advisories_and_academy_api_test.rb`, `academy.test.tsx`, `academy-brief.v1` schema and invalid fixtures. No practice, capability evaluation, skill lifecycle or training workflow; briefs never reach agents directly. ADR-0028 is `Proposed` |

## Milestone 11 — Research platform

| Item | Level | Evidence |
|---|---|---|
| `@aeos/research`: dataset format with hidden oracles, locked manifests, four memory arms, hidden-oracle runner, analysis (Clopper–Pearson, paired bootstrap, exact sign test), sealed `experiment-result.v1` | integrated, tested | ADR-0027; 31 tests; `dataset verify` proves each `ceb-ledger` consequence by executed checks |
| Core-api result validation (schema, seal, manifest binding, counts) and Observatory display | integrated, tested | `research_experiments_api_test.rb`, `intelligence.test.tsx` |
| Pilot CEB-PILOT-001 | live verified; **inconclusive, not a finding** | see Live evidence; [research/READINESS.md](research/READINESS.md) |
| Exact sample-size planning for paired designs (`cli power`) | tested (v5) | `power.ts`, `power.test.ts`; corrected two figures in READINESS |
| Literature review with verified sources | designed (v5 draft v1) | `docs/research/LITERATURE_REVIEW.md`: 72 cited works fetched and matched, mostly abstract-level, no novelty claim |
| Main experiment, locked protocol, Model Capability track, Organizational track | **not started or blocked** | protocol is a draft and lacks controls the literature review calls for; the Model Capability track requires a pinned model |

## Milestone 12 — Scale hardening (partial, ADR-0015)

SSE push, route code splitting and the 347-agent profile are done. Federation, learned routing, non-software
domain standards and L4 model adaptation are deferred by the Constitution until measurements exist.

## What needs a person

The consolidated owner checklist for v1.0 is [release/OWNER_ACCEPTANCE.md](release/OWNER_ACCEPTANCE.md); the manager's **Needs you** page lists the same steps with eligibility. Approvals, acceptance and lesson verification are human by design (agents and services never approve; only an
independent person verifies, promotes or rolls back a lesson). The batched list of human-only steps is in
[EXECUTION_LEDGER.md](EXECUTION_LEDGER.md). Credentials and logins for Codex, Gemini and API providers are the owner's.

## Known limitations / honest open items

- **Supervised only.** Claude Code's unattended-use terms are `unverified`, so every run is supervised (CLI `--supervised`
  or a person's request in the UI). An Anthropic API key (a `model_execution` backend) is the owner's decision.
- **Isolation limits.** Containers share the host kernel; the engineer session runs on the host inside Claude Code's native
  sandbox; no microVM or remote sandbox (THREAT_MODEL E5). Critical-risk Work Orders are refused by the worker. Codex runs only
  with `AEOS_CODEX_ALLOW_UNCONFINED_READS=1`. Since v5, Claude planning calls run `--restricted` in an empty scratch
  directory, and every planning and prediction call gets `--max-budget-usd` from the workflow ledger. Since v1.0, impact
  prediction runs with the engineer session's sandbox settings and Read deny rules (ADR-0038; not observed with a real session).
- **Learning loop not live.** See "Not live verified" above. Usefulness counts and outcome attributions are not causal.
- **Research.** One pilot, n = 2 paired units, inconclusive, model not pinned, protocol unlocked, one authored dataset in one
  repository (one cluster). A first literature review exists. Nothing is scientifically validated.
- **Canonical `ai_enterprise_org_blueprint_v0_3.json`** not supplied; the blueprint remains `derived` (ADR-0006).
- **Outbox** has no relay process; consumers read the table (SSE, trace, event schedules).
- **No customer portal**, no Knowledge Registry, no artifact store, no pre-approval BA-only analysis (OpenTelemetry and the BA clarification loop exist since v1.0). Interactions are recorded only after a slice. Capability packages are unsigned.
- **v1.0 independent review was by AI reviewers** (QA3 and QA4), not people. QA3 proved 8 defects and QA4 proved 10 (two release-blocking: an approval bypass through a plain block, and secret files reached through a parent path in code context); every one was fixed with its failing test first. Known limitations and the post-release backlog are in [release/RELEASE_NOTES_v1.0.md](release/RELEASE_NOTES_v1.0.md).
- **v5 independent review was by an AI reviewer** (QA2), not a person. It proved 16 defects with failing tests, all fixed before this record (ADR-0029 and ADR-0030 QA2 amendments). One minor finding remains: the shared secret scanner echoes a matching member name in its 422 detail.
- **Documentation hygiene.** Counts in this file were re-run on 2026-11-29; the live results above are cited as recorded
  and were not re-run.
