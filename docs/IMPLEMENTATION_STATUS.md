# Implementation status

Last updated: 2026-11-26 (iteration 4 — AEOS Project Constitution v3.0, Phase 2 hardening,
approved Concept A Isometric 2.5D Living World, and Milestones 3–11 Control Plane +
Context/Execution/Intelligence engines + Dual-View Human Manager UI on branch
`feat/m2-standards-skills`). This file is the hand-off record for future sessions:
update it in the same change as the code. Forward plan: [ROADMAP.md](ROADMAP.md).
Long-term intent: [PROJECT_CONSTITUTION.md](PROJECT_CONSTITUTION.md) (never confuse
constitution intent with verified built state below).

Legend: ✅ implemented and verified · 🟡 partial / local-verified only · ⛔ not started

## Milestone 0 — Repository & architecture foundation ✅

| Item | Status | Evidence |
|---|---|---|
| Monorepo (7 JS/TS workspaces + Rails 8.1 API), toolchain pins | ✅ | `pnpm-workspace.yaml`, ADR-0001 |
| Root scripts `bin/setup`, `bin/dev`, `bin/check` | ✅ | `bin/check` runs every CI gate across Rails + all 6 JS/TS packages |
| CI workflow (`.github/workflows/ci.yml`) | 🟡 | Updated for all packages + golden-path e2e; **not yet run on GitHub** (no remote) |
| Docker Compose (PostgreSQL 18) | 🟡 | Written; native PostgreSQL 18.6 used locally |
| Architecture docs, Project Constitution v3.0, Gap Analysis, ADRs 0001–0014 | ✅ | `docs/PROJECT_CONSTITUTION.md`, `docs/architecture/CONSTITUTION_V3_GAP_ANALYSIS.md`, `docs/adr/` |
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
| Golden path `rails-api-postgresql` real e2e (`rails _8.1.4.1_ new` + 6 verification checks + drift check) | ✅ locally (`candidate` until GitHub CI) | `RBENV_VERSION=3.4.13 AEOS_E2E=1 bin/check` passed in 8.94 s |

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
| Durable workflows (Temporal, ADR-0009) | 🟡 | Temporal CLI / server not installed locally; workflow orchestration runs deterministically in-process until Temporal dev server is provisioned |

## Milestones 4–6 — Execution Plane, Software Vertical Slice & Multi-Company Attribution ✅ (deterministic local; external LLM CLIs unverified)

| Item | Status | Evidence |
|---|---|---|
| `@aeos/execution`: `ModelExecutionAdapter` vs `AgentSessionAdapter`, `ExecutionBackendRegistry`, deterministic router (blocks `unverified` unattended dispatch), honest `probeInstalledCliBackends()` (`runner_local`) | ✅ | `@aeos/execution` `adapters.test.ts` |
| Isolated `git worktree` manager (`concurrent_writers: false`, `@aeos/standards` lock pinning, diff/patch digest, clean teardown) & `SecretRedactor` (all 13 patterns -> 0 `scanSecrets` survivors) | ✅ | `workspace.test.ts`, `redactor.test.ts` |
| `LocalRunner` (pre-action prediction gate before mutation, `AbortSignal` cancellation, timeout budget, real test command evidence, honest `unknown`/`null` telemetry) | ✅ | `runner.test.ts` |
| Software Company Vertical Slice (`BA requirements-analysis/v1 → Solution Architect → Engineer worktree → before/after paired regression detector recording observed_after → Independent QA verification-report/v1 → sealed redacted experience-episode.v1 passing Ajv + checkEpisode`) | ✅ | `pipeline.test.ts` (21/21 `@aeos/execution` tests) |
| Parent/child & cross-company Work Orders + `Finance::UsageEvent` / `Finance::CostSummary` (separates `actual`, `estimated`, `allocated_subscription`, `unknown`; excludes `internal_chargeback` from external totals) | ✅ | `core-api` migration + `operations_api_test.rb` + `/api/v1/finops/summary` |
| Live external LLM API / BYOR subscription CLI dispatch | 🟡 unverified | No external API keys or verified unattended subscription credentials configured in this environment; never fabricated |

## Milestone 7 — Human Manager, Operations Network & Concept A Isometric 2.5D AI Living World ✅

| Item | Status | Evidence |
|---|---|---|
| Visual Concept Exploration (Concepts A/B/C in `design/concepts/`, SHA-256 manifest) + Human selection of **Concept A (Premium Isometric 2.5D)** | ✅ | ADR-0014 Accepted, `docs/design/LIVING_WORLD_CONCEPTS.md`, `design/assets/concept-a/manifest.json` (campus stage + interior stage + 8 persistent 256×256 character portraits) |
| Server-owned Living World endpoints (`GET /api/v1/world/scene`, `GET /api/v1/world/projection`) strictly backed by PostgreSQL `agent_runs` & `agent_interactions` and validated against `world-scene.v1` & `visual-state-projection.v1` | ✅ | `projection_builder_test.rb`, `intelligence_and_world_api_test.rb` |
| `apps/manager-web` full Dual-View & M1–M11 suite (14 active nav links, full-bleed `/world` mode, Concept A Level 1 Campus + Level 2–3 Interior + Level 4 shared `AgentInspectorDrawer` + Operations Network 3 distinct graphs + Work Orders + Approvals + AI Connections & Capability Matcher + Experience & Learning + Organization Evolution + Costs & FinOps + Research Observatory) | ✅ | `manager-web` lint 0, typecheck OK, `check:api` match, **46/46 tests passed**, Vite production build OK |
| Server-Sent Events (SSE) push stream | 🟡 | Currently uses TanStack Query polling (`refetchInterval: 15_000`) over `/api/v1/world/projection`; SSE push transport queued for scale hardening |

## Milestones 8–11 — Experiential Intelligence (CEE/VED), Organizational Evolution & AEOS-CEB Research Lab ✅ (engine + control plane + UI; real longitudinal datasets await live LLM runs)

| Item | Status | Evidence |
|---|---|---|
| Core-API persistence & authorized APIs: append-only `Experience::Episode` (DB CHECK forbidding `synthetic_fixture`), `Experience::Lesson` (L1–L3 lifecycle), `Evolution::OrganizationChangeProposal` (human authorization gate for `subsidiary_create`), `Research::Experiment` (locked manifest digest) | ✅ | `intelligence_and_world_api_test.rb` (100% OpenAPI coverage) |
| `@aeos/intelligence` CEE (`ExperienceGraph`, threat-X7 `scoreImpactPredictions` from stored predictions, fail-closed tenant/visibility `retrieveExperience` with `data_only` framing & `skip_experience`) | ✅ | `packages/intelligence/test/cee.test.ts` (9 tests) |
| `@aeos/intelligence` VED L0–L3 (`LessonLifecycleStore`, independent held-out verification, registry-only `promoteToRegistry` proposal, regression monitoring & deprecation, `FailedApproachRecord`, `computeLearningEconomics`) | ✅ | `packages/intelligence/test/ved.test.ts` (6 tests) |
| `@aeos/intelligence` Organizational Evolution (10-step `evaluateCapabilityGap`, `detectSprawl`, `OcpLifecycleEngine` independent reviews & human subsidiary gate) | ✅ | `packages/intelligence/test/orgEvolution.test.ts` (11 tests) |
| `@aeos/intelligence` AEOS-CEB Research Lab (`lockExperimentManifest`, `detectDataLeakage`, separated `end_to_end_evolution` vs `controlled_experience`, Experience Gain / Transfer Gain, paired bootstrap 95% CI, negative/inconclusive preservation) | ✅ | `packages/intelligence/test/researchLab.test.ts` (10 tests; 36/36 total) |

## Verified commands (iteration 4 — 2026-11-26)

| Command | Result |
|---|---|
| `RBENV_VERSION=3.4.13 AEOS_E2E=1 bin/check` | **exit 0 — All checks passed**: RuboCop 155 files (0 offenses), Zeitwerk OK, Brakeman 0 warnings (24 controllers / 47 models), bundler-audit 0 vulns, core-api 155 runs / 926 assertions / **100% OpenAPI coverage**, contracts 116/116, standards lint/typecheck/50 unit + 1 real `rails new` e2e (8.94 s) + snapshot + 15/15 evals + `check:repo`, context-intelligence 21/21, execution 21/21, intelligence 36/36, manager-web lint/typecheck/`check:api`/46/46 tests/Vite build |
| `cd services/core-api && bin/rails db:migrate && RAILS_ENV=test bin/rails db:prepare && bin/rails db:seed` (twice) | exit 0 — idempotent (`deterministic-local-runner: available`, 347 staffed) |

## Known limitations / honest open items
- **No external LLM API keys or verified unattended subscription sessions** run yet; external model/CLI adapters remain `unverified` until authorized credentials are supplied.
- **Temporal server** is not installed locally (ADR-0009); durable multi-day workflows require provisioning Temporal in Docker Compose / cloud.
- **GitHub CI remote** not yet configured, so `.github/workflows/ci.yml` has run only locally via `bin/check`; golden path `rails-api-postgresql` remains `candidate` until remote CI passes.
- **Canonical `ai_enterprise_org_blueprint_v0_3.json`** not supplied; blueprint remains `derived` (ADR-0006).
- **SSE push stream & route-level code splitting**: `manager-web` bundle is ~644 kB minified (~183 kB gzip); add `React.lazy` route splitting and SSE push transport in M12 scale hardening.
- **Live research experiments**: AEOS-CEB harness, manifest locking, leakage checks, and Research Observatory UI are verified on controlled fixtures; no live multi-model empirical benchmark dataset has been executed yet (protocol remains draft until locked for main run).
- **Real sandbox boundary for hostile code**: `git worktree` isolates working trees (`concurrent_writers: false`) but is not a hostile-code security boundary; microVM/remote sandboxes are required before executing untrusted third-party code (THREAT_MODEL E5).
