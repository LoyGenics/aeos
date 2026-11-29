# AEOS Constitution v3.0 — Architecture Gap Analysis

> **Historical document.** This analysis was written on 2026-11-26 against the Milestone 2
> repository. Rows marked `[2026-11-29]` were re-checked against `a04906a`; rows marked
> `[2026-11-26 snapshot]` describe the earlier state and may be out of date. For current
> requirement-level status use [TRACEABILITY.md](../TRACEABILITY.md) and
> [GAP_REGISTER.md](../GAP_REGISTER.md); for built state use
> [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md).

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
| Contracts prepared for M3–M7 | [2026-11-29] Integrated | Every contract listed has a producer or consumer at `a04906a`: Work Order lifecycle, backend descriptor, agent run request/result, context packet, experience contracts with the Ruby port, world scene and projection. See EXECUTION_CONTRACTS.md. |
| Living World visual exploration | 🟡 Static mockups only (not functional UI) | 3 visual directions (Concepts A, B, C) generated in `design/concepts/` with `manifest.json` and comparative evaluation in [LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md), awaiting human selection. |
| Execution, Intelligence, Evolution, Live UI, Research runtime | [2026-11-29] Built (Milestones 3–11), unevenly verified | Temporal worker, BYOR Claude Code runner with Docker command isolation, context assembler, experience capture and lesson lifecycle, organization evolution, SSE projector, Operations Network, Living World, cost ledger, customer requests, scheduling, Technology Radar and the AEOS-CEB harness exist. Not built: customer portal, Knowledge Registry, OpenTelemetry (the AI Academy exists as briefs and study queues only). See IMPLEMENTATION_STATUS.md for what is live verified and what is not. |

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
| Backend capability descriptor (`execution-backend.v1`) | [2026-11-29] Implemented and integrated: backends are registered from probes, routed by capability, and `claude-code-cli` ran real Work Orders (supervised; terms still `unverified`) | Verified capability descriptors for `model_execution` and `agent_session` | Foundational (done) | M3 |
| Portable task handoff (`agent-run-request.v1`, `agent-run-result.v1`) | [2026-11-29] Implemented and integrated: `LocalRunner` and the CLI adapters consume and produce both contracts; provider-to-provider handoff (`handoff_from`) is still never used | Provider-independent request/result exchange across runners and backends | Foundational (done) | M3 |
| Work Order persistence, lifecycle state machine, runaway budgets, independent approvals | [2026-11-29] Implemented and integrated: `work_orders`, 14-state lifecycle, approvals, dependencies, customer-request plans (`WorkManagement::`, `CustomerIntake::`) | Authoritative Rails `WorkManagement::` context + deterministic local runner + Temporal spike (ADR-0009) | Next milestone (M3) | M3 |
| Backend registry & deterministic routing | [2026-11-29] Integrated: `Execution::BackendRegistrar`, `ai_connections`, and a capability router the worker uses for the engineer and planning calls (ADR-0022); ranking uses recorded run outcomes, quota, price and latency but no learned policy | Registry of verified backends + deterministic routing by capability, risk, sensitivity, quota | Next milestone (M3) | M3 |
| Real AI execution (`ModelExecutionAdapter` & `AgentSessionAdapter`) + BYOR Local Runner | [2026-11-29] Claude Code adapter live verified (supervised). Codex and Gemini CLI adapters and HTTP model adapters (Anthropic, OpenAI-compatible, Gemini) are implemented and tested with fakes only; Codex install is broken, Gemini is not signed in, no API keys are set (BLOCKED_EXTERNAL, see PROVIDER_VERIFICATION.md) | Secure BYOR runner registration, `runner_local` credentials, isolated worktree/sandbox, streaming, artifacts, cancellation | Future implementation | M4 |
| Learned / historical routing policies | [2026-11-29] Deferred by the Constitution for learned policies; rule-based ranking over recorded outcomes exists in the router | Routing informed by measured task performance and cost, without an LLM router for simple requests | Research-only | M12 |

### Area 2 — Context Intelligence & Token Economics (v3.0 §9, ADR-0013)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Standards Resolver + Compiler (repo-level instruction selection) | [2026-11-26 snapshot] ✅ Implemented & verified (`@aeos/standards`); Phase 2 `compile --check` lock-context & stale-skill bugs fixed | Task-aware standards & skill resolution integrated into runtime context assembly | Immediate (fixes done) | M2 / M3 |
| Context assembly contract (`context-packet.v1`) | [2026-11-26 snapshot] 🟡 Contract added this iteration (Budget Planner allocations, non-compressible policy layer, `data_only` framing for experience/untrusted content, `skip_experience` rationale) | Stable contract shared across runner, core-api, and research metadata | Foundational (done) | M3 |
| Minimal runtime context assembler & deterministic-first repo retrieval | [2026-11-29] Integrated: assembler in `@aeos/context-intelligence`, called by the worker; the packet's policy, rule, skill, Work Order and experience content is rendered into every model input and verified first (ADR-0019); code slices are not rendered | Task-aware assembly using exact/symbol/dependency/test/git search, budget planner, compact handoffs | Next milestone (M3) | M3 |
| Provider-aware prompt caching & truthful cache telemetry | [2026-11-29] Cache token telemetry is recorded from provider output (integrated); stable-prefix hints are computed but CLI sessions give AEOS no control over ordering | Stable prefix separation; report only actual provider-exposed cache metrics (never fabricated for CLIs) | Future implementation | M4–M5 |
| Checkpoint compaction & structured handoff packages | [2026-11-29] Compaction is implemented in `@aeos/context-intelligence` but has no caller outside tests; structured handoffs between pipeline stages are integrated | Checkpoint snapshots preserving evidence links; compact multi-agent handoffs (no full transcripts) | Future implementation | M5 |
| Semantic retrieval (`pgvector`), reranking, adaptive context budgets & learning deduplication | [2026-11-26 snapshot] ⛔ Not started | Introduced only when measured ablation benefits justify token/compute cost | Research-only | M8–M11 |

### Area 3 — Causal Experience Engine — CEE (v3.0 §10–11, ADR-0012)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Contracts + shared TS invariant checker (`impact-prediction.v1`, `execution-metadata.v1`, `experience-episode.v1`) | [2026-11-26 snapshot] 🟡 Contract-level only (`@aeos/contracts` 82 tests, 36 violation fixtures; STD-GEN-006/007 documented; `impact-analysis` skill candidate) | Shared invariants enforced across TS and Ruby on every production execution | Foundational (done) | M3 |
| Append-only pre-action prediction store with control-plane `received_at` + Ruby invariant port | [2026-11-29] Integrated: `impact_predictions` stored verbatim with a control-plane `received_at`, tamper and risk-downgrade rejection; Ruby invariant port passes every violation fixture | `core-api` stores sealed predictions before first state-changing action; Minitest passes all violation fixtures | Next milestone (M3) | M3 |
| Real `ExperienceEpisode` capture + pre-persistence redactor | [2026-11-29] Live verified: episodes from WO-0001/WO-0002, redactor before persistence; `abandoned` episodes for unsuccessful runs are integrated and tested with fakes | Capture real runs into `Experience::` tables; redact secrets/PII before write; reject `synthetic_fixture` | Future implementation | M4 |
| Before/after regression detection & restricted same-company experience retrieval | [2026-11-29] Integrated: paired base/head runs recorded as `observed_after`; retrieval is restricted to verified/monitored lessons of the same company and data origin (ADR-0019) | Paired runs against base revision (`observed_after`); retrieval strictly limited to quoted relations/evidence from verified same-company episodes (`skip_experience` first-class) | Future implementation | M5 |
| Relational Experience Graph (PostgreSQL), causal validation & prediction scoring | [2026-11-29] Partly integrated: graph projection over episode jsonb and foreign keys (ADR-0026), prediction scoring in Ruby; no PostgreSQL edge tables and no patch reversal | Multi-step causal chains (`Problem A → Action A → Consequence B → Repair B → Consequence C`), tool-produced strong evidence, predictions scored from store by `execution_id` | Future implementation | M8 |
| Counterfactual problem solving, patch-reversal automation & graph reasoning | [2026-11-26 snapshot] ⛔ Not started | Controlled counterfactual comparison distinguishing tested vs hypothetical alternatives | Research-only | M8–M11 |

### Area 4 — Verified Experience Distillation — VED L0–L4 (v3.0 §12, ADR-0012)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Registry promotion boundary (`candidate` → `verified` via PR/review + version bump + snapshot) | [2026-11-26 snapshot] ✅ Implemented & verified for authored standards/skills; silent downgrade bypass fixed | Sole promotion path for distilled lessons/skills/tools; no automatic self-promotion | Immediate (fix done) | M2 |
| Candidate lesson extraction (stored, not retrieved) | [2026-11-29] Integrated: deterministic distiller and worker lesson recorder create `candidate` lessons through the real API (tested by replay); not run live | Extract candidate lessons from verified episodes without injecting unvalidated text | Future implementation | M5 |
| Independent lesson validation (`candidate → evaluated → verified`) | [2026-11-29] Integrated and tested: evidence-gated lifecycle with held-out evaluation, independence and contradictions (ADR-0020); no lesson has yet been verified by a person | Held-out reproducible task evaluation before any lesson becomes retrievable | Future implementation | M7 |
| L1–L3 distillation (Verified Insight → Procedural Intelligence → Executable Capability) + `promoted → monitored → deprecated/retired` lifecycle | [2026-11-29] Integrated and tested: L0–L3 with versions, registry promotion, rollback and outcome monitoring (ADR-0020); no L3 conversion | Regression-aware promotion via registry, contradiction detection, monitoring & rollback, deterministic tool conversion | Future implementation | M9 |
| L4 model-level adaptation (SFT / LoRA / distillation on permitted models) | [2026-11-26 snapshot] ⛔ Not started | Authorized training on licensed/permitted models only; measure forgetting, transfer, and training cost | Research-only | M12 |

### Area 5 — Learning Economics, AI Academy & Tech Radar (v3.0 §13)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Cost-phase accounting rules in execution metadata & episodes | [2026-11-29] Integrated: usage events carry measurement class and phase; learning cost is recorded per lesson evaluation | End-to-end cost accounting for research, experimentation, evaluation, and reuse | Foundational (done) | M3–M4 |
| AI Academy coordination & shared learning workflows | [2026-11-29] Integrated: deduplicated `data_only` briefs from verified inputs and per-role study queues (ADR-0028); no practice, capability evaluation or skill lifecycle | Coordinated learning requests, practice, capability evaluation, and deduplicated cross-agent learning | Future implementation | M9 |
| Technology Radar (scheduled monitoring of releases, CVEs, deprecations) | [2026-11-29] Integrated and live scanned: version freshness, deprecation, maintenance (ADR-0023) and OSV security advisories with a transparent relevance, urgency, expected-value and upgrade-effort assessment (ADR-0028); research feeds and toolchain advisories are not covered | Budgeted, rate-limited evaluation of external technology changes with compatibility/risk assessment | Future implementation | M9 |
| Learning ROI & longitudinal degradation detection (negative transfer, obsolescence) | [2026-11-26 snapshot] ⛔ Not started | Measure learning utility on future held-out tasks; retire/revise degrading knowledge | Research-only | M9–M11 |

### Area 6 — Organizational Evolution: OCP, Capability Gap & Anti-Sprawl (v3.0 §14)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| History-preserving org model, temporal positions/reporting, critical-role gaps, capability ownership | [2026-11-26 snapshot] ✅ Implemented & verified (`Organizations::`, `Workforce::`, `Capabilities::`; blueprint importer retires without deleting) | Dynamic org evolution preserving full historical identities and accountability | Built foundation (M1) | M1 |
| Inter-company capability discovery & parent/child Work Orders | [2026-11-29] Integrated and tested in core-api: cross-company plan items create Work Orders with `requesting_company` (ADR-0025); no live cross-company deliverable, no chargeback producer | Formal cross-company requests, artifact handoff, cost attribution, explicit sharing authorization | Future implementation | M6 |
| Capability-gap detection & 10-step alternatives evaluation (reuse → skill → train → borrow → collaborate → temporary → permanent → department → subsidiary) | [2026-11-29] Integrated and tested: `Evolution::CapabilityGapDetector` over recorded work (ADR-0024) | Structured evaluation preventing automatic agent creation | Future implementation | M10 |
| Organization Change Proposal (OCP) lifecycle (`proposed → review → pilot → active → reassessment → merged/retired`) + independent cross-functional review + human authority gates | [2026-11-29] Integrated and tested: lifecycle, reviews recorded by reviewers, apply and revert of interventions (ADR-0024); not applied to the real organization | Evidence-cited proposals, independent reviews before synthesis, human approval for subsidiaries/legal/financial boundaries | Future implementation | M10 |
| Anti-sprawl monitoring (duplication, utilization, coordination overhead, consolidation/retirement) | [2026-11-26 snapshot] ⛔ Not started | Automated sprawl metrics triggering consolidation and retirement reviews | Future implementation | M10 |
| Evidence-guided organizational adaptation policies (`C-STATIC` vs `C-DYNAMIC` vs `C-EVIDENCE`) | [2026-11-26 snapshot] ⛔ Not started (draft protocol only) | Controlled empirical evaluation of whether adaptation outperforms fixed structures after overhead | Research-only | M11 |

### Area 7 — AI Living World & Dual-View Human Manager UI (v3.0 §15–18, ADR-0008, ADR-0014)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Manager Web shell, tokens, org explorer, agents, roles, capabilities, standards/skills, audit, search, themes | [2026-11-26 snapshot] ✅ Implemented & verified (`apps/manager-web`); Phase 2 `SkillsTab` & `goldenPathStatusMeta` honesty fixes applied | Unified design system extended with full-bleed viewport mode (no competing frontend) | Immediate (fixes done) | M1–M2 |
| Visual concept exploration (Concepts A, B, C) | [2026-11-26 snapshot] 🟡 6 static concept mockups in `design/concepts/` + evaluation in [LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md) | Human selection of visual language before mass asset generation or rendering engine install | Foundational (ready for human review) | Pre-M7 gate |
| Scene & projection contracts (`world-scene.v1`, `visual-state-projection.v1`) | [2026-11-26 snapshot] 🟡 Contracts added this iteration (4-level hierarchy, `agent_id` character binding, asset manifest provenance, anti-hallucination invariants, `demo_banner_required`) | Single server-owned event projection shared by Living World and Operations Network | Foundational (done) | M7 |
| Server-side activity projector + SSE streaming + truthful stale/unavailable handling | [2026-11-29] Integrated: `World::ProjectionBuilder`, REST and SSE stream; worker heartbeats keep long runs live | Authoritative event-driven projection; expired evidence degrades to `stale` / `no_activity_recorded` | Future implementation | M7 |
| Operations Network (React Flow + ELK.js: Org, Work Dependency, Interaction, Experience graphs) | [2026-11-29] Integrated: four graphs, trace with replay, investigation (ADR-0026); dependency-free SVG instead of React Flow/ELK.js | Professional waterfall network sharing URL state & projection with Living World | Future implementation | M7 |
| AI Living World vertical slice (1 company/dept, 5–10 persistent characters, Agent Inspector, full-bleed shell, accessibility/reduced-motion) | [2026-11-29] Integrated: Concept A, 347 agents, shared inspector, reduced motion; department level not requested by the UI; no sprites or animation | Evaluated 2D/isometric renderer (PixiJS vs Canvas/SVG) driven strictly by deterministic state machines + real events | Future implementation | M7 |
| Customer Portal & scaled multi-company Living World (347+ agents with LOD/culling/aggregation) | [2026-11-29] Customer Requests page for operators exists (ADR-0025); no customer principals or portal; scaled Living World profiled at 347 agents in a dev build (ADR-0015) | Customer intake/acceptance portal; benchmarked enterprise-wide world rendering | Future implementation | M5 / M7–M12 |

### Area 8 — Event Model, Cost Ledger & Observability (v3.0 §20)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Event envelope v1 + transactional outbox + schema-validated publisher (`Governance::Events.publish!`) | [2026-11-29] Integrated: 25 event payload schemas plus the envelope, all with producers (see EVENT_CATALOG.md) | Full operational event stream with stable schemas added alongside each producer | Built foundation (M1–M2) | M1–M2 |
| Outbox relay & operational Work Order / AgentRun / Context / Prediction events | [2026-11-29] Events exist for Work Orders, runs, approvals, episodes, customer requests, schedules, radar and organization changes; `OutboxRelay` still has no caller (consumers read the table) | Reliable outbox relay; idempotent consumers; zero prompt text or secrets in payloads | Next milestone (M3) | M3 |
| UsageEvent & CostLedgerEntry attribution (Enterprise → Company → Dept → Agent → Work Order → Execution) | [2026-11-29] Integrated: `usage_events` with measurement classes and FinOps summary; no separate ledger entity | Separate actual API charges, tokens, cache, subscription quota/allocation, local compute, learning, evaluation, rework, unknown; no double-counting internal chargebacks | Next milestone (M3) / Future (M4+) | M3–M4 |
| OpenTelemetry traces/metrics, runner health, budget alerts & CI secret scanning | [2026-11-29] No OpenTelemetry; CI secret scanning exists (`scan:secrets`); AI connection health reports and schedule budget notifications exist | End-to-end trace chain (Work Order → AgentRun → Artifact → Test → Episode → Verification) + automated CI secret scanning | Next milestone (M3) / Future (M4+) | M3–M4 |

### Area 9 — Research Lab & AEOS-CEB (v3.0 §21–24)

| Capability / Gap | Current Repo State | Target (v3.0) | §29 Category | Milestone |
|---|---|---|---|---|
| Draft experimental protocol (`EXPERIMENT_PROTOCOL.md`) + research fields in `execution-metadata.v1` | [2026-11-29] Protocol still a draft (not locked); manifests lock dataset, code and registry digests | Locked, hashed protocol covering Organizational, Experiential (A/B/C), Cost-Aware VED, and Context-Efficiency tracks | Foundational (updated) | M11 |
| Experiment manifest & result-export JSON Schemas + isolated research tenant | [2026-11-29] Integrated: `experiment-manifest.v1` and `experiment-result.v1` validated and sealed by core-api; research data carries research tenant ids | Reproducible experiment manifests, versioned dataset metadata, audited exports | Future implementation (pre-pilot) | M10–M11 |
| AEOS-CEB sequential task datasets (Model Capability, Adaptive Agent, and Organizational tracks) + leakage/rights curation pipeline | [2026-11-29] One dataset (`ceb-ledger` v1, four related tasks) with hidden oracles; Adaptive Agent track piloted live; Model Capability track needs a pinned model; no Organizational condition runs | Curated development and hidden held-out task streams with independent test oracles; separate End-to-End Evolution vs Controlled Experience reporting | Research-only | M11 |
| Statistical analysis harness (Experience Gain, Transfer Gain, negative transfer, ablations, independent experimental units) & Research Observatory UI | [2026-11-29] Integrated: Clopper–Pearson, paired bootstrap, exact sign test, negative transfer; Observatory shows arms, comparisons and raw runs; no export endpoint | Reproducible runner across controlled arms, confidence intervals, raw-record links, reporting negative and inconclusive findings | Research-only | M11 |
| Systematic literature review prior to novelty claims | [2026-11-26 snapshot] ⛔ Not started | Verified primary citations establishing gap before naming/publishing benchmark or paper claims | Research-only | M11 |

---

## 4. Prioritized Action Summary (v3.0 §29 Discipline)

1. **Immediate (current iteration — M2 hardening):** Close registry downgrade, compiler lock-context, stale-skill cleanup, OpenAPI `risk_levels`, and Manager Web truthfulness bugs; keep `AEOS_E2E=1 bin/check` green; commit branch and run first GitHub CI e2e to promote `rails-api-postgresql` from `candidate` to `verified`.
2. **Foundational (current iteration — contracts & ADRs, zero empty runtime modules):** Land `context-packet.v1`, `agent-run-request.v1`, `agent-run-result.v1`, `world-scene.v1`, `visual-state-projection.v1` with tests; record ADR-0013 and ADR-0014; present Living World Concepts A/B/C ([LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md)) for human design review while engineering continues unimpeded.
3. **Next milestone (Milestone 3):** Build Work Orders + lifecycle state machine + runaway budgets + approvals, capability matching + backend registry, Temporal spike + outbox relay, minimal Context Intelligence assembly (`context-packet.v1`), deterministic local runner (`agent-run-request/result.v1`), append-only sealed prediction store (`received_at`), and Ruby port of `@aeos/contracts` experience invariants.
4. **Future implementation (Milestones 4–10, 12):** Execute sequentially along dependency boundaries — real execution & episode capture (M4) → software vertical slice & restricted retrieval (M5) → multi-company collaboration (M6) → Dual-View Living World + Operations Network & lesson validation (M7) → CEE pilot (M8) → VED L1–L3 & Learning Economics (M9) → Organizational Evolution (M10) → measured scaling & federation (M12).
5. **Research-only (Milestones 11–12):** Lock protocol only after variance pilots; execute AEOS-CEB tracks (Model Capability, Adaptive Agent, Organizational), ablations, Experience Gain evaluation, and (only if permitted by licences/APIs) L4 model adaptation.
