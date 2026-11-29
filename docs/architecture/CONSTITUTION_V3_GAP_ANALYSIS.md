# AEOS Constitution v3.0 — Architecture Gap Analysis

- Date: 2026-11-26
- Constitution: [PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md) (Final Master Implementation Prompt v3.0, verbatim)
- Verified built state: [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md) (source of truth for what actually works — never confuse with the constitution)
- Related ADRs: [ADR-0010](../adr/0010-execution-adapters-and-byor.md), [ADR-0011](../adr/0011-standards-and-skills-os.md), [ADR-0012](../adr/0012-continual-experiential-intelligence.md), [ADR-0013](../adr/0013-context-intelligence-and-token-economics.md), [ADR-0014](../adr/0014-living-world-and-dual-view-architecture.md)
- Roadmap: [ROADMAP.md](../ROADMAP.md) (Milestones 3–12)

## 1. Repository Baseline (Ground Truth)

Audited on branch `feat/m2-standards-skills`:

| Layer | Status | Verified Facts |
|---|---|---|
| Milestones 0–1 (Control plane, org model, auth/authz, Manager Web) | ✅ Implemented & verified locally | Rails 8.1.4.1 modular monolith (`services/core-api`), PostgreSQL 18, UUIDv7, composite tenant FKs, Pundit, cookie sessions + CSRF + Origin, bearer tokens, audit log, outbox; derived blueprint v0.3 (7 executive domains, 23 holding offices, 12 subsidiaries with CEOs, 109 departments, 347 positions); 347 persistent AI employee identities; role catalog + gap reporting; provisional capability ownership; OpenAPI 3.1 at 100% response coverage; React 19 + TS 6 + Vite 8 Manager Web. |
| Milestone 2 (Standards & Skills OS) | ✅ Implemented & verified locally (CI remote & `rails-api-postgresql` promotion open) | `@aeos/standards` loader, resolver, compiler, golden-path runner, deterministic evaluators; registry `0.3.1` (**27 standards**, **3 candidate skills**, **1 candidate golden path** `rails-api-postgresql`); Ruby/TS byte-identical canonical JSON; `Standards::RegistryImporter` + `/api/v1/registry*` + `/standards` UI. |
| Phase 2 correctness fixes (this iteration) | ✅ Immediate fixes scoped in this iteration | `Standards::RegistryImporter` silent downgrade bypass; `aeos-standards compile --check` honoring `.aeos/standards.lock.json` context; stale skill cleanup for deleted registry skills; OpenAPI `RegistrySkill.applies_when.risk_levels`; Manager Web `SkillsTab` shipped-vs-eval file distinction and honest `goldenPathStatusMeta` wording. |
| Contracts prepared for M3–M7 | 🟡 Contract-level only (no runtime producers) | Work Order + lifecycle (`work-order.v1`, `work-order-lifecycle.v1`); backend descriptor (`execution-backend.v1`); Amendment v1.3 (`impact-prediction.v1`, `execution-metadata.v1`, `experience-episode.v1` + shared TS checker in `@aeos/contracts`); v3.0 foundational contracts (`context/context-packet.v1`, `execution/agent-run-request.v1`, `execution/agent-run-result.v1`, `world/world-scene.v1`, `world/visual-state-projection.v1`). |
| Living World visual exploration | 🟡 Static mockups only (not functional UI) | 3 visual directions (Concepts A, B, C) generated in `design/concepts/` with `manifest.json` and comparative evaluation in [LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md), awaiting human selection. |
| Execution, Intelligence, Evolution, Live UI, Research runtime | ⛔ Not started | Zero Work Order tables, Temporal workers, outbox relay, BYOR runners, real model/CLI execution, context assembler, experience tables/capture/retrieval, VED pipeline, AI Academy / Tech Radar, OCP workflows, SSE activity projector, Operations Network graph, Living World renderer, cost ledger, Customer Portal, or AEOS-CEB datasets/harness. |

## 2. Classification Legend (Constitution v3.0 §29)

Every gap below is classified into exactly one of the five categories defined in [PROJECT_CONSTITUTION.md §29](../PROJECT_CONSTITUTION.md):

- **Immediate** — Necessary now to preserve correctness, security, compatibility, or current milestone (M2) acceptance.
- **Foundational** — Contracts, metadata, and ADRs needed now to avoid expensive migrations or architectural rework later.
- **Next milestone (M3)** — Runtime features building directly on M0–M2 infrastructure (Work Orders, Execution Foundations, Minimal Context Intelligence, Ruby experience invariants).
- **Future implementation** — Capabilities requiring real operational executions, multi-company workflows, or accumulated verified data (M4–M10, M12).
- **Research-only** — Unvalidated methods requiring controlled experimental evaluation before any production adoption (M11–M12).

---

## 3. Nine-Area Gap Analysis

### Area 1 — Multi-Provider Execution & BYOR (v3.0 §6, ADR-0010)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Backend capability descriptor (`execution-backend.v1`) | 🟡 Contract + unverified `claude-code-cli` example | Verified capability descriptors for `model_execution` and `agent_session` | Foundational (done) | M3 |
| Portable task handoff (`agent-run-request.v1`, `agent-run-result.v1`) | 🟡 Contract added this iteration (`concurrent_writers: false`, workspace isolation, medium+ risk prediction gate) | Provider-independent request/result exchange across runners and backends | Foundational (done) | M3 |
| Work Order persistence, lifecycle state machine, runaway budgets, independent approvals | ⛔ Contract only (`work-order.v1`, `work-order-lifecycle.v1`); no Rails tables | Authoritative Rails `WorkManagement::` context + deterministic local runner + Temporal spike (ADR-0009) | Next milestone (M3) | M3 |
| Backend registry & deterministic routing | ⛔ Not started | Registry of verified backends + deterministic routing by capability, risk, sensitivity, quota | Next milestone (M3) | M3 |
| Real AI execution (`ModelExecutionAdapter` & `AgentSessionAdapter`) + BYOR Local Runner | ⛔ Not started (local Codex CLI broken; Claude Code CLI unattended terms unverified) | Secure BYOR runner registration, `runner_local` credentials, isolated worktree/sandbox, streaming, artifacts, cancellation | Future implementation | M4 |
| Learned / historical routing policies | ⛔ Not started | Routing informed by measured task performance and cost, without an LLM router for simple requests | Research-only | M12 |

### Area 2 — Context Intelligence & Token Economics (v3.0 §9, ADR-0013)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Standards Resolver + Compiler (repo-level instruction selection) | ✅ Implemented & verified (`@aeos/standards`); Phase 2 `compile --check` lock-context & stale-skill bugs fixed | Task-aware standards & skill resolution integrated into runtime context assembly | Immediate (fixes done) | M2 / M3 |
| Context assembly contract (`context-packet.v1`) | 🟡 Contract added this iteration (Budget Planner allocations, non-compressible policy layer, `data_only` framing for experience/untrusted content, `skip_experience` rationale) | Stable contract shared across runner, core-api, and research metadata | Foundational (done) | M3 |
| Minimal runtime context assembler & deterministic-first repo retrieval | ⛔ Not started | Task-aware assembly using exact/symbol/dependency/test/git search, budget planner, compact handoffs | Next milestone (M3) | M3 |
| Provider-aware prompt caching & truthful cache telemetry | ⛔ Not started | Stable prefix separation; report only actual provider-exposed cache metrics (never fabricated for CLIs) | Future implementation | M4–M5 |
| Checkpoint compaction & structured handoff packages | ⛔ Not started | Checkpoint snapshots preserving evidence links; compact multi-agent handoffs (no full transcripts) | Future implementation | M5 |
| Semantic retrieval (`pgvector`), reranking, adaptive context budgets & learning deduplication | ⛔ Not started | Introduced only when measured ablation benefits justify token/compute cost | Research-only | M8–M11 |

### Area 3 — Causal Experience Engine — CEE (v3.0 §10–11, ADR-0012)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Contracts + shared TS invariant checker (`impact-prediction.v1`, `execution-metadata.v1`, `experience-episode.v1`) | 🟡 Contract-level only (`@aeos/contracts` 82 tests, 36 violation fixtures; STD-GEN-006/007 documented; `impact-analysis` skill candidate) | Shared invariants enforced across TS and Ruby on every production execution | Foundational (done) | M3 |
| Append-only pre-action prediction store with control-plane `received_at` + Ruby invariant port | ⛔ Not started (unkeyed self-seal only today) | `core-api` stores sealed predictions before first state-changing action; Minitest passes all violation fixtures | Next milestone (M3) | M3 |
| Real `ExperienceEpisode` capture + pre-persistence redactor | ⛔ Not started (detection-only secret scanner in `@aeos/contracts`) | Capture real runs into `Experience::` tables; redact secrets/PII before write; reject `synthetic_fixture` | Future implementation | M4 |
| Before/after regression detection & restricted same-company experience retrieval | ⛔ Not started | Paired runs against base revision (`observed_after`); retrieval strictly limited to quoted relations/evidence from verified same-company episodes (`skip_experience` first-class) | Future implementation | M5 |
| Relational Experience Graph (PostgreSQL), causal validation & prediction scoring | ⛔ Not started | Multi-step causal chains (`Problem A → Action A → Consequence B → Repair B → Consequence C`), tool-produced strong evidence, predictions scored from store by `execution_id` | Future implementation | M8 |
| Counterfactual problem solving, patch-reversal automation & graph reasoning | ⛔ Not started | Controlled counterfactual comparison distinguishing tested vs hypothetical alternatives | Research-only | M8–M11 |

### Area 4 — Verified Experience Distillation — VED L0–L4 (v3.0 §12, ADR-0012)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Registry promotion boundary (`candidate` → `verified` via PR/review + version bump + snapshot) | ✅ Implemented & verified for authored standards/skills; silent downgrade bypass fixed | Sole promotion path for distilled lessons/skills/tools; no automatic self-promotion | Immediate (fix done) | M2 |
| Candidate lesson extraction (stored, not retrieved) | ⛔ Not started (schema allows `candidate` lessons inside episodes only) | Extract candidate lessons from verified episodes without injecting unvalidated text | Future implementation | M5 |
| Independent lesson validation (`candidate → evaluated → verified`) | ⛔ Not started | Held-out reproducible task evaluation before any lesson becomes retrievable | Future implementation | M7 |
| L1–L3 distillation (Verified Insight → Procedural Intelligence → Executable Capability) + `promoted → monitored → deprecated/retired` lifecycle | ⛔ Not started | Regression-aware promotion via registry, contradiction detection, monitoring & rollback, deterministic tool conversion | Future implementation | M9 |
| L4 model-level adaptation (SFT / LoRA / distillation on permitted models) | ⛔ Not started | Authorized training on licensed/permitted models only; measure forgetting, transfer, and training cost | Research-only | M12 |

### Area 5 — Learning Economics, AI Academy & Tech Radar (v3.0 §13)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Cost-phase accounting rules in execution metadata & episodes | 🟡 Contract-level (`execution-metadata.v1`, `experience-episode.v1` separate execution vs learning/validation/storage phases) | End-to-end cost accounting for research, experimentation, evaluation, and reuse | Foundational (done) | M3–M4 |
| AI Academy coordination & shared learning workflows | ⛔ Not started (org role gap `agent-learning-specialist` already flagged by M1 role catalog) | Coordinated learning requests, practice, capability evaluation, and deduplicated cross-agent learning | Future implementation | M9 |
| Technology Radar (scheduled monitoring of releases, CVEs, deprecations) | ⛔ Not started (depends on scheduled Work Orders + budgets) | Budgeted, rate-limited evaluation of external technology changes with compatibility/risk assessment | Future implementation | M9 |
| Learning ROI & longitudinal degradation detection (negative transfer, obsolescence) | ⛔ Not started | Measure learning utility on future held-out tasks; retire/revise degrading knowledge | Research-only | M9–M11 |

### Area 6 — Organizational Evolution: OCP, Capability Gap & Anti-Sprawl (v3.0 §14)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| History-preserving org model, temporal positions/reporting, critical-role gaps, capability ownership | ✅ Implemented & verified (`Organizations::`, `Workforce::`, `Capabilities::`; blueprint importer retires without deleting) | Dynamic org evolution preserving full historical identities and accountability | Built foundation (M1) | M1 |
| Inter-company capability discovery & parent/child Work Orders | ⛔ Not started | Formal cross-company requests, artifact handoff, cost attribution, explicit sharing authorization | Future implementation | M6 |
| Capability-gap detection & 10-step alternatives evaluation (reuse → skill → train → borrow → collaborate → temporary → permanent → department → subsidiary) | ⛔ Not started | Structured evaluation preventing automatic agent creation | Future implementation | M10 |
| Organization Change Proposal (OCP) lifecycle (`proposed → review → pilot → active → reassessment → merged/retired`) + independent cross-functional review + human authority gates | ⛔ Not started | Evidence-cited proposals, independent reviews before synthesis, human approval for subsidiaries/legal/financial boundaries | Future implementation | M10 |
| Anti-sprawl monitoring (duplication, utilization, coordination overhead, consolidation/retirement) | ⛔ Not started | Automated sprawl metrics triggering consolidation and retirement reviews | Future implementation | M10 |
| Evidence-guided organizational adaptation policies (`C-STATIC` vs `C-DYNAMIC` vs `C-EVIDENCE`) | ⛔ Not started (draft protocol only) | Controlled empirical evaluation of whether adaptation outperforms fixed structures after overhead | Research-only | M11 |

### Area 7 — AI Living World & Dual-View Human Manager UI (v3.0 §15–18, ADR-0008, ADR-0014)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Manager Web shell, tokens, org explorer, agents, roles, capabilities, standards/skills, audit, search, themes | ✅ Implemented & verified (`apps/manager-web`); Phase 2 `SkillsTab` & `goldenPathStatusMeta` honesty fixes applied | Unified design system extended with full-bleed viewport mode (no competing frontend) | Immediate (fixes done) | M1–M2 |
| Visual concept exploration (Concepts A, B, C) | 🟡 6 static concept mockups in `design/concepts/` + evaluation in [LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md) | Human selection of visual language before mass asset generation or rendering engine install | Foundational (ready for human review) | Pre-M7 gate |
| Scene & projection contracts (`world-scene.v1`, `visual-state-projection.v1`) | 🟡 Contracts added this iteration (4-level hierarchy, `agent_id` character binding, asset manifest provenance, anti-hallucination invariants, `demo_banner_required`) | Single server-owned event projection shared by Living World and Operations Network | Foundational (done) | M7 |
| Server-side activity projector + SSE streaming + truthful stale/unavailable handling | ⛔ Not started (API reports `no_activity_recorded`) | Authoritative event-driven projection; expired evidence degrades to `stale` / `no_activity_recorded` | Future implementation | M7 |
| Operations Network (React Flow + ELK.js: Org, Work Dependency, Interaction, Experience graphs) | ⛔ Not started (ADR-0008 planned) | Professional waterfall network sharing URL state & projection with Living World | Future implementation | M7 |
| AI Living World vertical slice (1 company/dept, 5–10 persistent characters, Agent Inspector, full-bleed shell, accessibility/reduced-motion) | ⛔ Not started (blocked on real execution events M4–M5 and human review of Concepts A/B/C) | Evaluated 2D/isometric renderer (PixiJS vs Canvas/SVG) driven strictly by deterministic state machines + real events | Future implementation | M7 |
| Customer Portal & scaled multi-company Living World (347+ agents with LOD/culling/aggregation) | ⛔ Not started | Customer intake/acceptance portal; benchmarked enterprise-wide world rendering | Future implementation | M5 / M7–M12 |

### Area 8 — Event Model, Cost Ledger & Observability (v3.0 §20)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Event envelope v1 + transactional outbox + schema-validated publisher (`Governance::Events.publish!`) | ✅ Implemented & verified (2 implemented events: `organization.blueprint_imported`, `standards.registry_imported`) | Full operational event stream with stable schemas added alongside each producer | Built foundation (M1–M2) | M1–M2 |
| Outbox relay & operational Work Order / AgentRun / Context / Prediction events | ⛔ Outbox accumulates; no relay or M3+ event schemas yet | Reliable outbox relay; idempotent consumers; zero prompt text or secrets in payloads | Next milestone (M3) | M3 |
| UsageEvent & CostLedgerEntry attribution (Enterprise → Company → Dept → Agent → Work Order → Execution) | ⛔ Contract-level usage rules only (`execution-metadata.v1`); no DB ledger | Separate actual API charges, tokens, cache, subscription quota/allocation, local compute, learning, evaluation, rework, unknown; no double-counting internal chargebacks | Next milestone (M3) / Future (M4+) | M3–M4 |
| OpenTelemetry traces/metrics, runner health, budget alerts & CI secret scanning | ⛔ Not started (OTel GenAI conventions documented in standards; STD-GEN-001 documented) | End-to-end trace chain (Work Order → AgentRun → Artifact → Test → Episode → Verification) + automated CI secret scanning | Next milestone (M3) / Future (M4+) | M3–M4 |

### Area 9 — Research Lab & AEOS-CEB (v3.0 §21–24)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Draft experimental protocol (`EXPERIMENT_PROTOCOL.md`) + research fields in `execution-metadata.v1` | 🟡 Draft (not locked); contract-level research fields & `synthetic_fixture` guard | Locked, hashed protocol covering Organizational, Experiential (A/B/C), Cost-Aware VED, and Context-Efficiency tracks | Foundational (updated) | M11 |
| Experiment manifest & result-export JSON Schemas + isolated research tenant | ⛔ Not started | Reproducible experiment manifests, versioned dataset metadata, audited exports | Future implementation (pre-pilot) | M10–M11 |
| AEOS-CEB sequential task datasets (Model Capability, Adaptive Agent, and Organizational tracks) + leakage/rights curation pipeline | ⛔ Not started | Curated development and hidden held-out task streams with independent test oracles; separate End-to-End Evolution vs Controlled Experience reporting | Research-only | M11 |
| Statistical analysis harness (Experience Gain, Transfer Gain, negative transfer, ablations, independent experimental units) & Research Observatory UI | ⛔ Not started | Reproducible runner across controlled arms, confidence intervals, raw-record links, reporting negative and inconclusive findings | Research-only | M11 |
| Systematic literature review prior to novelty claims | ⛔ Not started | Verified primary citations establishing gap before naming/publishing benchmark or paper claims | Research-only | M11 |

---

## 4. Prioritized Action Summary (v3.0 §29 Discipline)

1. **Immediate (current iteration — M2 hardening):** Close registry downgrade, compiler lock-context, stale-skill cleanup, OpenAPI `risk_levels`, and Manager Web truthfulness bugs; keep `AEOS_E2E=1 bin/check` green; commit branch and run first GitHub CI e2e to promote `rails-api-postgresql` from `candidate` to `verified`.
2. **Foundational (current iteration — contracts & ADRs, zero empty runtime modules):** Land `context-packet.v1`, `agent-run-request.v1`, `agent-run-result.v1`, `world-scene.v1`, `visual-state-projection.v1` with tests; record ADR-0013 and ADR-0014; present Living World Concepts A/B/C ([LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md)) for human design review while engineering continues unimpeded.
3. **Next milestone (Milestone 3):** Build Work Orders + lifecycle state machine + runaway budgets + approvals, capability matching + backend registry, Temporal spike + outbox relay, minimal Context Intelligence assembly (`context-packet.v1`), deterministic local runner (`agent-run-request/result.v1`), append-only sealed prediction store (`received_at`), and Ruby port of `@aeos/contracts` experience invariants.
4. **Future implementation (Milestones 4–10, 12):** Execute sequentially along dependency boundaries — real execution & episode capture (M4) → software vertical slice & restricted retrieval (M5) → multi-company collaboration (M6) → Dual-View Living World + Operations Network & lesson validation (M7) → CEE pilot (M8) → VED L1–L3 & Learning Economics (M9) → Organizational Evolution (M10) → measured scaling & federation (M12).
5. **Research-only (Milestones 11–12):** Lock protocol only after variance pilots; execute AEOS-CEB tracks (Model Capability, Adaptive Agent, Organizational), ablations, Experience Gain evaluation, and (only if permitted by licences/APIs) L4 model adaptation.
