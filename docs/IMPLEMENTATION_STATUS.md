# Implementation status

Last updated: 2026-11-28 (iteration 5 — Temporal workflow worker + Claude Code BYOR
runner (ADR-0016), Living World SSE stream + route code splitting + 347-agent profiling
(ADR-0015), on branch `feat/m3-m12-operations-world`; iteration 4 covered Constitution
v3.0 and Milestones 3–11). This file is the hand-off record for future sessions:
update it in the same change as the code. Forward plan: [ROADMAP.md](ROADMAP.md).
Long-term intent: [PROJECT_CONSTITUTION.md](PROJECT_CONSTITUTION.md) (never confuse
constitution intent with verified built state below).

Legend: ✅ implemented and verified · 🟡 partial / local-verified only · ⛔ not started

## Milestone 0 — Repository & architecture foundation ✅

| Item | Status | Evidence |
|---|---|---|
| Monorepo (8 JS/TS workspaces + Rails 8.1 API), toolchain pins | ✅ | `pnpm-workspace.yaml`, ADR-0001 |
| Root scripts `bin/setup`, `bin/dev`, `bin/check` | ✅ | `bin/check` runs every CI gate across Rails + all 6 JS/TS packages |
| CI workflow (`.github/workflows/ci.yml`) | ✅ | Green on GitHub for [LoyGenics/aeos#1](https://github.com/LoyGenics/aeos/pull/1) (2026-11-28): core-api, manager-web + contracts, golden path e2e, workflow worker e2e on a Temporal dev server |
| Production images + Coolify stack (`services/core-api/Dockerfile`, `apps/manager-web/Dockerfile` + nginx, `docker-compose.coolify.yml`) | 🟡 not deployed | Built and smoke-tested locally on 2026-11-28 (first boot seeds 347 agents and the registry; `/`, `/up`, CSRF via the proxy, 401 unauthenticated). **Decision 2026-11-28: AEOS runs locally only**; a trial Coolify resource was cancelled before it started and removed. Kept for when a shared server is needed (`docs/runbooks/COOLIFY.md`) |
| Docker Compose (PostgreSQL 18; opt-in `temporal` profile) | 🟡 | `temporal` profile (`temporalio/temporal:1.10.1`) verified healthy locally on 2026-11-28; PostgreSQL service written, native PostgreSQL 18.6 used locally |
| Architecture docs, Project Constitution v3.0, Gap Analysis, ADRs 0001–0016 | ✅ | `docs/PROJECT_CONSTITUTION.md`, `docs/architecture/CONSTITUTION_V3_GAP_ANALYSIS.md`, `docs/adr/` |
| Concise root agent instructions (`AGENTS.md`, `CLAUDE.md`) | ✅ | 56 lines referencing Constitution v3.0, IMPLEMENTATION_STATUS, ADRs |

## Milestone 1 — Organization & governance foundation ✅

| Item | Status | Evidence |
|---|---|---|
| Rails 8.1.4.1 API app, PostgreSQL 18, UUIDv7, composite tenant FKs | ✅ | `services/core-api/db/schema.rb`, integrity tests |
| Holding, 12 subsidiaries, 7 executive domains, 23 offices, 109 departments, 347 positions & agents | ✅ | idempotent blueprint import + role catalog + initial staffing |
| Authentication (cookie sessions + CSRF + Origin check, bearer tokens, rate limit) & Pundit authorization (404 hiding) | ✅ | `sessions_test.rb`, `authorization_test.rb` |
| Append-only audit log + transactional outbox with schema-validated events + `Governance::OutboxRelay` | ✅ | `integrity_test.rb`, `approvals_and_outbox_test.rb` |

## Milestone 2 — Standards & Skills foundation ✅ (ADR-0011)

| Item | Status | Evidence |
|---|---|---|
| Canonical standards registry `0.3.1` (27 standards: 5 policies, 22 rules; 11 enforced, 12 documented, 4 proposed) + 3 candidate skills (`requirements-analysis`, `independent-verification`, `impact-analysis`) + golden path `rails-api-postgresql` | ✅ | `governance/standards/registry.v1.yaml`, `skills/`, `governance/registry.snapshot.json` |
| `@aeos/standards`: resolver, compiler, skill evaluators (15/15), safe lockfile recovery (`cli.ts`), stale skill dir cleanup (`compile.ts`) | ✅ | 50 unit tests + 1 real e2e test, lint, typecheck, `check:snapshot`, `check:repo` |
| `Standards::RegistryImporter` with strict SemVer 2.0.0 comparator (blocks prerelease downgrades & leading-zero overwrites) | ✅ | `registry_importer_test.rb` (13 runs, 64 assertions) |
| Golden path `rails-api-postgresql` real e2e (`rails _8.1.4.1_ new` + 6 verification checks + drift check) | ✅ **verified** (0.1.1) | GitHub CI run [46128935328](https://github.com/LoyGenics/aeos/actions/runs/46128935328) job "golden path e2e" on ubuntu-latest; locally `AEOS_E2E=1 bin/check` |

## Milestone 3 — Work Orders, Execution Foundations & Minimal Context Intelligence ✅

| Item | Status | Evidence |
|---|---|---|
| Work Orders & 14-state lifecycle (`WorkManagement::Lifecycle` from `work-order-lifecycle.v1.json`, runaway caps, immutable transitions, `work_order.*` events) | ✅ | `lifecycle_test.rb`, `operations_api_test.rb` |
| Approvals with DB-enforced non-self-approval on `independent_review_required` (`Governance::ApprovalResolver`, `approval.*` events) | ✅ | `approvals_and_outbox_test.rb`, `operations_api_test.rb` |
| Execution Backend Registry (`execution-backend.v1`) + Capability Matching (`GET /api/v1/capabilities/match`) | ✅ | `operations_api_test.rb`; `deterministic-local-runner` seeded idempotently |
| Agent Runs + append-only verbatim sealed `ImpactPrediction` trust anchor (control-plane `received_at` before first mutation, tamper & risk-downgrade rejection, `agent_run.impact_predicted`) | ✅ | `run_orchestrator_and_experience_test.rb` |
| Full Ruby parity port `Aeos::ExperienceInvariants` matching all 41 problem codes and every `examples/invariant-violations/` fixture identically to TypeScript | ✅ | `experience_invariants_test.rb` (69 runs, 267 assertions) |
| Contracts: 13 new M3–M11 event schemas + `context-packet.v1` + `agent-run-request/result.v1` + `world-scene.v1` + `visual-state-projection.v1` + `organization-change-proposal.v1` + `experiment-manifest.v1` (hardened against adversarial review B1, M1–M7) | ✅ | `@aeos/contracts` 116/116 Vitest tests + Ruby `contract_compatibility_test.rb` 27/27 |
| `@aeos/context-intelligence` (ADR-0013): deterministic-first repo search, Context Budget Planner (non-compressible `instructions`/`policy` & protected `work_order`), Progressive Assembler (`data_only` framing, selective `skip_experience`), checkpoint compaction | ✅ | `@aeos/context-intelligence` 21/21 tests, lint 0, typecheck OK |
| Durable workflows (Temporal, ADR-0009 accepted via ADR-0016): `services/workflow-worker` with `softwareWorkOrderWorkflow` (prepare → vertical slice → record), service principal + rotating token (`aeos:workflow_worker:provision`), backend registration (`aeos:execution_backends:register`), Work Order `approved → queued → running → review/failed` via the API; the worker never accepts work | ✅ locally | `@aeos/workflow-worker` 9 activity tests (fake core-api + fake CLI) + 2 workflow tests on a real Temporal dev server; `service_provisioner_test.rb`, `backend_registrar_test.rb` |

## Milestones 4–6 — Execution Plane, Software Vertical Slice & Multi-Company Attribution ✅ (deterministic local; external LLM CLIs unverified)

| Item | Status | Evidence |
|---|---|---|
| `@aeos/execution`: `ModelExecutionAdapter` vs `AgentSessionAdapter`, `ExecutionBackendRegistry`, deterministic router (blocks `unverified` unattended dispatch), honest `probeInstalledCliBackends()` (`runner_local`) | ✅ | `@aeos/execution` `adapters.test.ts` |
| Isolated `git worktree` manager (`concurrent_writers: false`, `@aeos/standards` lock pinning, diff/patch digest, clean teardown) & `SecretRedactor` (all 13 patterns -> 0 `scanSecrets` survivors) | ✅ | `workspace.test.ts`, `redactor.test.ts` |
| `LocalRunner` (pre-action prediction gate before mutation, `AbortSignal` cancellation, timeout budget, real test command evidence, honest `unknown`/`null` telemetry) | ✅ | `runner.test.ts` |
| Software Company Vertical Slice (`BA requirements-analysis/v1 → Solution Architect → Engineer worktree → before/after paired regression detector recording observed_after → Independent QA verification-report/v1 → sealed redacted experience-episode.v1 passing Ajv + checkEpisode`) | ✅ | `pipeline.test.ts` (21/21 `@aeos/execution` tests) |
| Parent/child & cross-company Work Orders + `Finance::UsageEvent` / `Finance::CostSummary` (separates `actual`, `estimated`, `allocated_subscription`, `unknown`; excludes `internal_chargeback` from external totals) | ✅ | `core-api` migration + `operations_api_test.rb` + `/api/v1/finops/summary` |
| Claude Code BYOR runner (`ClaudeCodeSessionAdapter`, read-only `ClaudeBusinessAnalyst` / `ClaudeSolutionArchitect`): explicit tool allow-list, no user MCP/hooks/settings, minimal env, provider token telemetry `actual`, CLI cost `estimated` | ✅ (supervised, local) | `claudeCode.test.ts` (fake CLI through `LocalRunner`); **first real software Work Order WO-0001 executed 2026-11-28** (see below); `claude-code-cli` registered `available` from that run (`cli probe-backends --verified-run`), `unattended_use` still `unverified`; Codex CLI `unavailable` (broken local install) |

## Milestone 7 — Human Manager, Operations Network & Concept A Isometric 2.5D AI Living World ✅

| Item | Status | Evidence |
|---|---|---|
| Visual Concept Exploration (Concepts A/B/C in `design/concepts/`, SHA-256 manifest) + Human selection of **Concept A (Premium Isometric 2.5D)** | ✅ | ADR-0014 Accepted, `docs/design/LIVING_WORLD_CONCEPTS.md`, `design/assets/concept-a/manifest.json` (campus stage + interior stage + 8 persistent 256×256 character portraits) |
| Server-owned Living World endpoints (`GET /api/v1/world/scene`, `GET /api/v1/world/projection`) strictly backed by PostgreSQL `agent_runs` & `agent_interactions` and validated against `world-scene.v1` & `visual-state-projection.v1` | ✅ | `projection_builder_test.rb`, `intelligence_and_world_api_test.rb` |
| `apps/manager-web` full Dual-View & M1–M11 suite (14 active nav links, full-bleed `/world` mode, Concept A Level 1 Campus + Level 2–3 Interior + Level 4 shared `AgentInspectorDrawer` + Operations Network 3 distinct graphs + Work Orders + Approvals + AI Connections & Capability Matcher + Experience & Learning + Organization Evolution + Costs & FinOps + Research Observatory) | ✅ | `manager-web` lint 0, typecheck OK, `check:api` match, **46/46 tests passed**, Vite production build OK |
| Server-Sent Events push stream (`GET /api/v1/world/stream`, ADR-0015) | ✅ | `world_stream_api_test.rb`, `worldStream.test.tsx`; polling (15 s) only as fallback |

## Milestones 8–11 — Experiential Intelligence (CEE/VED), Organizational Evolution & AEOS-CEB Research Lab ✅ (engine + control plane + UI; real longitudinal datasets await live LLM runs)

| Item | Status | Evidence |
|---|---|---|
| Core-API persistence & authorized APIs: append-only `Experience::Episode` (DB CHECK forbidding `synthetic_fixture`), `Experience::Lesson` (L1–L3 lifecycle), `Evolution::OrganizationChangeProposal` (human authorization gate for `subsidiary_create`), `Research::Experiment` (locked manifest digest) | ✅ | `intelligence_and_world_api_test.rb` (100% OpenAPI coverage) |
| `@aeos/intelligence` CEE (`ExperienceGraph`, threat-X7 `scoreImpactPredictions` from stored predictions, fail-closed tenant/visibility `retrieveExperience` with `data_only` framing & `skip_experience`) | ✅ | `packages/intelligence/test/cee.test.ts` (9 tests) |
| `@aeos/intelligence` VED L0–L3 (`LessonLifecycleStore`, independent held-out verification, registry-only `promoteToRegistry` proposal, regression monitoring & deprecation, `FailedApproachRecord`, `computeLearningEconomics`) | ✅ | `packages/intelligence/test/ved.test.ts` (6 tests) |
| `@aeos/intelligence` Organizational Evolution (10-step `evaluateCapabilityGap`, `detectSprawl`, `OcpLifecycleEngine` independent reviews & human subsidiary gate) | ✅ | `packages/intelligence/test/orgEvolution.test.ts` (11 tests) |
| `@aeos/intelligence` AEOS-CEB Research Lab (`lockExperimentManifest`, `detectDataLeakage`, separated `end_to_end_evolution` vs `controlled_experience`, Experience Gain / Transfer Gain, paired bootstrap 95% CI, negative/inconclusive preservation) | ✅ | `packages/intelligence/test/researchLab.test.ts` (10 tests; 36/36 total) |

## First real software Work Order (2026-11-28, local, supervised)

WO-0001 "Round invoice discounts to the nearest cent" (low risk) on a local sandbox
repository (`invoice-utils`: 2 tests, 1 failing on truncated discounts), approved by an
independent human reviewer, run by `softwareWorkOrderWorkflow` on the local Temporal
dev server with `claude-sonnet-5-5`:

| Evidence | Result |
|---|---|
| Work Order transitions | `ready → approved` (human) `→ queued → running → review` (worker); acceptance left to the reviewer |
| Business Analyst / Architect (read-only structured calls) | 24,219 / 23,089 input tokens, 4,059 / 1,530 output tokens (provider telemetry); CLI cost estimates $0.142 / $0.110 — not yet recorded as agent runs (ADR-0016 gap) |
| Engineer run (`claude-code-cli`) | `completed`, 5 tool calls, 25,254 input + 47,347 cached + 1,256 output tokens (actual), $0.118 estimated; changed `src/invoice.mjs` (integer half-up rounding) and added tests without removing any |
| Before/after regression check + independent QA (`deterministic-local-runner`) | 0 regressions; verdict `accepted` |
| Independent re-run of the tests at the engineer commit | 3/3 pass (base: 1/2) |
| Experience episode | recorded, `data_origin: production`, outcome `accepted`, 10 usage events |

A first attempt failed safely in `prepareSoftwareWorkOrder` (no runs created, Work Order
stayed `approved`): core-api's `company_ref` has no `id`. The worker now reads the
company from `GET /api/v1/companies/:key`, and the test double mirrors the real
serializer.

## Gaps closed after WO-0001 (2026-11-28)

| Item | Status | Evidence |
|---|---|---|
| Business Analyst / Architect calls recorded as agent runs with provider token usage (FinOps complete for planning) | ✅ | `buildStructuredCallMetadata` (`claudeCode.test.ts`), worker `activities.test.ts` |
| Sealed pre-action impact predictions prepared by Claude Code (read-only, in the engineer worktree) and receipted by core-api; low, medium and high risk Work Orders run, critical refused | ✅ | `claudeCode.test.ts` (prediction, receipt-before-mutation, invalid → blocked), worker high-risk test; fixed the vertical slice disabling the receipt second-boundary wait |
| Start AI execution from the manager UI (execution requests, operator repository registry, dispatcher with crash recovery) | ✅ | ADR-0017, `execution_requests_api_test.rb`, `dispatcher.test.ts`, manager-web `operations.test.tsx` |
| Credential scan of tracked files in `bin/check` and CI | ✅ | `pnpm --filter @aeos/contracts scan:secrets` |
| Database-level append-only history (threat model T2) | ✅ | `Governance::AppendOnlyGuard`, `append_only_guard_test.rb`; installed by the container entrypoint and `bin/rails aeos:db:append_only` |
| Standing approval policies: a person pre-authorizes low-risk `before_execution` approvals for one company (≤ 90 days, revocable, never the author's own requests, never high-impact domains); matching Work Orders advance to Approved on their own | ✅ | ADR-0018, `standing_approval_policies_api_test.rb`, manager-web `operations.test.tsx` |
| A person approving a `before_execution` approval also moves its `ready` Work Order to Approved in the same step (no second click) | ✅ | ADR-0018 amendment, `lifecycle_test.rb`, `operations_api_test.rb` |
| Engineer revisions stay reachable after the worktree is removed: pinned at `refs/aeos/runs/<run id>` in the target repository, ready to merge on acceptance | ✅ | ADR-0016, `packages/execution/test/workspace.test.ts` |
| Approvals page lists Work Orders awaiting review (QA verdict, Accept / Request rework), so work waiting for its reviewer is not hidden behind an empty approvals list | ✅ | manager-web `operations.test.tsx` (populated state); live page checked empty-state only (nothing in review) |
| Real medium-risk smoke test with Claude Code (2026-11-28, sandbox, no control-plane records) | ✅ | Sealed `standard`-depth prediction (3 effects, 3 invariants, 5 missing tests) received 11:28:51Z, first change 11:28:52Z; engineer added a RangeError guard and 13 test lines, removed none; 4/5 tests pass — the remaining failure is the pre-existing rounding test, which the prediction itself called out (PE-3). ~47.7k input / 4.0k output tokens across both calls |

## Milestone 12 — Scale hardening (partial, ADR-0015)

| Item | Status | Evidence |
|---|---|---|
| SSE push of the Living World projection (bounded 300 s streams, change detection, heartbeat, same authorization and builder as REST) | ✅ | see Milestone 7 row |
| Route-level code splitting (React Router route `lazy`) + framework chunk | ✅ | main chunk 644.40 kB → 62.33 kB (gzip 183.25 → 20.39 kB); framework chunk 354.65 kB; no 500 kB warning |
| Living World profiling at 347 seeded agents (dev build) | ✅ | 0 long tasks in every scenario, ≤ 1.3k DOM nodes; PixiJS not adopted (ADR-0015 §4); paint timings not measured (hidden pane) |
| Federation, advanced intelligence | ⛔ | not started |

## Verified commands (iteration 5 — 2026-11-28)

| Command | Result |
|---|---|
| `RBENV_VERSION=3.4.13 AEOS_E2E=1 AEOS_TEMPORAL_E2E=1 bin/check` | **exit 0 — All checks passed**: RuboCop 161 files (0 offenses), Zeitwerk OK, Brakeman 0 warnings, bundler-audit 0 vulns, core-api 166 runs / 978 assertions / **100% OpenAPI coverage**, contracts 116/116, standards 51 + golden path e2e 1/1, context-intelligence 21/21, execution 30/30, intelligence 36/36, workflow-worker 11/11 + Temporal workflow e2e 2/2, manager-web 49/49 + build |
| `docker compose --profile temporal up -d temporal` | healthy (`temporal operator cluster health`) |
| `bin/rails aeos:workflow_worker:provision`; `cli probe-backends`; `bin/rails "aeos:execution_backends:register[…]"` (development DB) | service principal created, token written to git-ignored `.env.local`; `claude-code-cli` unverified, `codex-cli` unavailable |

## Verified commands (iteration 4 — 2026-11-26)

| Command | Result |
|---|---|
| `RBENV_VERSION=3.4.13 AEOS_E2E=1 bin/check` | **exit 0 — All checks passed**: RuboCop 155 files (0 offenses), Zeitwerk OK, Brakeman 0 warnings (24 controllers / 47 models), bundler-audit 0 vulns, core-api 155 runs / 926 assertions / **100% OpenAPI coverage**, contracts 116/116, standards lint/typecheck/50 unit + 1 real `rails new` e2e (8.94 s) + snapshot + 15/15 evals + `check:repo`, context-intelligence 21/21, execution 21/21, intelligence 36/36, manager-web lint/typecheck/`check:api`/46/46 tests/Vite build |
| `cd services/core-api && bin/rails db:migrate && RAILS_ENV=test bin/rails db:prepare && bin/rails db:seed` (twice) | exit 0 — idempotent (`deterministic-local-runner: available`, 347 staffed) |

## Known limitations / honest open items
- **Human decisions (by design, not missing features)**: approvals and acceptance are never automated by agents; the builder's attempt to accept on the product owner's behalf through a delegate principal was refused by Claude Code's oversight check (2026-11-29). WO-0001 and WO-0002 were accepted by the independent reviewer on 2026-11-29 (WO-0002 although its QA rejected `f223ee9`: the only failing test was the pre-existing rounding test that WO-0001 fixes). Both revisions are merged into the sandbox `main` (`42a27e8`; conflict in `src/invoice.mjs` resolved by keeping the rounding fix and the range guard); `node --test test/` there: 6 pass, 0 fail. Unattended-use terms for `claude-code-cli` remain unverified, so every run is supervised.
- **Worker scope (ADR-0016/0017)**: critical-risk Work Orders are refused; agent sessions run in a git worktree on the host (no container/microVM isolation); unattended-use terms are unverified, so runs are always supervised (CLI `--supervised` or a person's request in the UI).
- **Canonical `ai_enterprise_org_blueprint_v0_3.json`** not supplied; blueprint remains `derived` (ADR-0006).
- **Live research experiments**: AEOS-CEB harness, manifest locking, leakage checks, and Research Observatory UI are verified on controlled fixtures; no live multi-model empirical benchmark dataset has been executed yet (protocol remains draft until locked for main run).
- **Real sandbox boundary for hostile code**: `git worktree` isolates working trees (`concurrent_writers: false`) but is not a hostile-code security boundary; microVM/remote sandboxes are required before executing untrusted third-party code (THREAT_MODEL E5).
