# AEOS roadmap (Milestones 3–12)

Status of completed milestones lives in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).
This roadmap aligns the full [AEOS Project Constitution v3.0 §27](PROJECT_CONSTITUTION.md)
trajectory with Architecture Amendment v1.3 (CEE, VED, AEOS-CEB —
[ADR-0012](adr/0012-continual-experiential-intelligence.md)), Context Intelligence
([ADR-0013](adr/0013-context-intelligence-and-token-economics.md)), and the AI
Living World Dual-View architecture
([ADR-0014](adr/0014-living-world-and-dual-view-architecture.md)) in dependency
order. Nothing below is implemented unless IMPLEMENTATION_STATUS says so.

**Status at `a04906a` (2026-11-29):** Milestones 3–11 each have working code; the
status line under each milestone heading says what is built and what is not, with the
terms defined in IMPLEMENTATION_STATUS (designed, implemented, integrated, tested,
independently verified, live verified, scientifically validated). The bullet lists
below are the original plan and are kept as written; they are not a statement of built
state. Requirement-level status: [TRACEABILITY.md](TRACEABILITY.md),
[GAP_REGISTER.md](GAP_REGISTER.md). Workstream merge record:
[EXECUTION_LEDGER.md](EXECUTION_LEDGER.md). The 2026-11-26 baseline gap analysis is kept
as history in [CONSTITUTION_V3_GAP_ANALYSIS.md](architecture/CONSTITUTION_V3_GAP_ANALYSIS.md).
Requirement texts: [PROJECT_CONSTITUTION.md](PROJECT_CONSTITUTION.md),
[requirements/](requirements/).

## Milestone 3 — Work Orders, Execution Foundations & Minimal Context Intelligence

**Status: integrated and tested.** Work Orders with the 14-state lifecycle, approvals, capability matching, backend registry, durable workflows through ADR-0016, agent runs, sealed predictions with the control-plane receipt, the Ruby invariant port and the minimal context assembler are built. The outbox is written but no relay process runs (consumers read the table). The Temporal workflow test uses a real Temporal dev server with a fake core-api and fake CLI.
Depends on: M1 (organization, grants), M2 (registry, standards lock).
- Work Order tables and lifecycle enforcement from `work-order-lifecycle.v1`;
  dependencies, budgets, retry/rework/delegation limits; approvals with
  independent-review rules; `work_order.*` and `approval.*` event schemas +
  producers.
- Capability matching; execution backend registry backed by
  `execution-backend.v1` descriptors; deterministic backend routing for
  straightforward cases.
- Temporal spike (ADR-0009); transactional outbox relay. **Done 2026-11-28:** ADR-0009
  accepted through ADR-0016 (`services/workflow-worker`, Temporal compose profile).
- AgentRun records consuming `agent-run-request.v1` and recording
  `agent-run-result.v1` via a deterministic local runner (isolated worktree,
  `concurrent_writers: false`, pinned standards lock).
- **Minimal Context Intelligence (ADR-0013):** task-aware context assembly
  emitting `context-packet.v1` with deterministic-first repository retrieval
  (exact/symbol/dependency/test/git search), Context Budget Planner with
  non-compressible policy/safety layers, and `data_only` framing for untrusted
  content.
- **Experience (built — ADR-0012):** AgentRuns store finalized
  `execution-metadata.v1`; sealed `impact-prediction.v1` records are accepted
  for medium+ governing risk (STD-GEN-007), stored append-only exactly as
  received (jsonb), stamped with a control-plane `received_at`, and announced
  by `agent_run.impact_predicted` (id, digest, `received_at`); the runner is
  not allowed to perform the first file- or state-changing action before
  receipt. Ruby port of the shared invariants (`checkPrediction`,
  `checkExecutionMetadata`, `checkEpisode`) passing the same
  `examples/invariant-violations/` fixtures as TypeScript.

Acceptance:
- A Work Order is created, approved, executed through a deterministic runner,
  cancelled and resumed, with every transition audited.
- Every AgentRun has schema-valid execution metadata; usage figures carry
  measurement quality and cost phase.
- A deterministic context packet (`context-packet.v1`) is assembled with
  non-compressible policy layers intact and pinned in execution metadata.
- A prediction whose control-plane receipt (`received_at`) is later than the
  first file- or state-changing action of its run is rejected; a modified
  prediction fails seal verification against the stored digest; corrections are
  stored as superseding records with the original intact; a prediction with a
  `risk_level` below the Work Order's risk is rejected.
- Minitest runs every invariant-violation fixture and reports the same problem
  codes as Vitest.

## Milestone 4 — First real AI execution

**Status: live verified (supervised).** Claude Code ran WO-0001 and WO-0002 on a sandbox repository (2026-11-28/29); episodes are captured and redacted. Skill evaluators are not run on live outputs. Codex and Gemini adapters exist and are tested with fake CLIs; neither is runnable on this host (see PROVIDER_VERIFICATION.md).
Depends on: M3.
- At least one provider-supported real AI backend end to end
  (`ModelExecutionAdapter` and/or `AgentSessionAdapter` via BYOR local runner
  keeping subscription credentials `runner_local`), in an isolated worktree
  and documented sandbox boundary with the compiled standards lock, tool
  permissions, streaming where supported, artifacts, verification, and usage
  attribution (`UsageEvent` / cost ledger foundation).
- Provider-aware prompt caching where officially supported (stable prefix
  separation; never fabricating CLI cache telemetry).
- **Experience (built):** capture real `experience-episode.v1` records
  (actions, patches, test evidence, outcomes, usage) from real runs; redaction
  before persistence; `Experience::` tables; `experience.episode_recorded`
  event; first skill evidence (`requirements-analysis`,
  `independent-verification`, `impact-analysis` evaluators on real outputs).

Acceptance:
- A real agent performs a bounded task and produces an independently verified
  artifact. If credentials or provider permissions are unavailable, the
  integration is reported as `unverified` rather than claiming success from a
  mock.
- A real backend run produces a stored episode whose evidence refs resolve to
  stored artifacts; no secret-like strings survive redaction (tested).
- Synthetic fixtures are rejected by the production capture path
  (`data_origin`).

## Milestone 5 — Software company vertical slice

**Status: live verified for the pipeline; retrieval integrated, not live in production.** BA → Architect → Engineer → QA runs on real repositories with before/after regression detection. Selective retrieval and context delivery are integrated (ADR-0019) and were observed in the CEB pilot's research runs. There is no Planner stage; delivery is a recorded act (ADR-0025), and accepted revisions are merged by hand.
Depends on: M4.
- Software Company production pipeline: Customer Request → Business Analyst →
  Solution Architect → Planner → Engineer → Independent QA → Delivery with real
  repository operations, checkpoint compaction preserving evidence links, and
  compact structured handoff packages (no full conversation transcripts).
- **Experience (built):** regression detection (before/after test comparison
  against the base revision, recorded as `before_after_test` evidence with
  paired runs); minimal experience retrieval scoped by tenant and visibility,
  with `skip_experience` and progressive disclosure, **restricted to relations
  and evidence summaries from accepted, independently verified, non-synthetic
  episodes of the same company, quoted as `data_only` with provenance — no
  candidate lessons, no imperative text as instructions**; candidate lessons
  are generated and stored but not retrieved; injected refs pinned (version +
  digest) in execution metadata and `context-packet.v1`.

Acceptance:
- A small software request ends in a verified artifact with inspectable work
  history and cost evidence.
- A regression introduced by a change is detected by comparison with the base
  revision and recorded as an `observed_after` relation, not as a cause.
- Retrieval returns at most N items (configurable), never across tenants or
  companies, never synthetic or unverified episodes, never candidate lessons,
  and can return `skip_experience` (tested).

## Milestone 6 — Multi-company collaboration

**Status: integrated and tested in core-api, not live.** Cross-company plans, `requesting_company`, parent/child Work Orders and dependency edges work through the API and UI (ADR-0025). No real two-company deliverable has run, chargebacks are never produced, and there is no formal artifact handoff.
Depends on: M5.
- Cross-company capability discovery, inter-company parent/child Work Orders,
  delegation, formal artifact handoffs, resource ownership, and economic cost
  attribution without double-counting internal chargebacks.
- Experience: cross-company episode visibility follows `access`
  (`confidential`/`restricted` never shared; sharing requires explicit
  approval).

Acceptance:
- Two companies collaborate on a real deliverable with traceable ownership,
  handoff, and cost attribution; no episode leaks across company boundaries
  without an approved share (tested).

## Milestone 7 — Human Manager, Operations Network & AI Living World Dual-View (+ Lesson Validation)

**Status: integrated and tested.** Living World (Concept A, SSE) and the Operations Network (four graphs, Work Order trace and replay, investigation; ADR-0026) read one projection; the lesson lifecycle with held-out evaluation is built (ADR-0020) with a management UI. React Flow and ELK.js were not adopted. No lesson has been verified by an independent person yet.
Depends on: M3–M6 events (plus human review of Living World Concepts A/B/C in
[LIVING_WORLD_CONCEPTS.md](design/LIVING_WORLD_CONCEPTS.md) prior to renderer
install and sprite production).
- **Unified Dual-View UI (ADR-0008, ADR-0014):** server-owned activity
  projector + SSE stream implementing `visual-state-projection.v1`; full-bleed
  shell layout mode inside `apps/manager-web`; shared URL state switching
  cleanly between:
  - **Operations Network:** React Flow + ELK.js waterfall graph keeping
    Organization, Work Dependency, Interaction, and Experience graphs distinct,
    with search, filters, focus mode, Work Order trace (real episode timeline
    only), and historical replay.
  - **AI Living World vertical slice:** 1 professionally designed company /
    department (`world-scene.v1` templates + versioned asset manifest) with
    5–10 persistent characters bound to `agent_id`, deterministic event-driven
    state machines (zero LLM calls), unified Agent Inspector, reduced-motion
    and keyboard accessibility, and strict anti-hallucination guarantees.
- **Experience — Lesson validation (moved before M8/M9 retrieval so nothing
  unvalidated is ever injected):** lesson evaluation and validation —
  `candidate → evaluated → verified` — on reproducible held-out tasks the
  lesson did not come from, with independent evaluation and recorded evidence;
  only `verified` lessons become retrievable.

Acceptance:
- A meaningful real workflow is visible through both the AI Living World
  vertical slice and the Operations Network reading one server-owned
  projection; the UI reflects real execution state, stale evidence is shown as
  stale, and no operational activity is fabricated.
- A lesson reaches `verified` only after passing validation on held-out
  reproducible tasks; retrieval returns no lesson below `verified` (tested).

## Milestone 8 — Causal Experience Engine (CEE) pilot

**Status: partly integrated.** Capture, before/after evidence, prediction scoring from stored predictions (Ruby) and an Experience graph projection exist. Patch reversal, controlled replay and counterfactuals are not built, and the Experience Graph has no PostgreSQL edge tables (ADR-0026).
Depends on: M5–M7.
- Action/consequence capture and causal validation (before/after comparison,
  reproduction, patch reversal, isolated replay where feasible) preserving
  uncertainty when causality cannot be isolated.
- Dependency relationships, pre-action prediction accuracy evaluation (scored
  from stored predictions by `execution_id` via `prediction_assessments`),
  regression analysis, and relational PostgreSQL Experience Graph (`Problem A
  → Action A → Consequence B → Repair B → Consequence C → verified resolution`).
- Selective retrieval with `skip_experience`, usefulness tracking, and
  negative-transfer guards (verified episodes and M7 `verified` lessons only).

Acceptance:
- An observed work episode produces an evidence-linked consequence record in
  the Experience Graph and informs a later controlled task.
- Causal edges obey evidence-level rules (no `supported_cause_of` without
  tool-produced strong evidence); predictions are scored strictly from stored
  records by `execution_id`.

## Milestone 9 — Verified Experience Distillation (L0–L4) & Learning Economics

**Status: integrated and tested; practice and skill lifecycle not built.** L0–L3 lessons with versions, evaluations, contradictions, outcomes, rollback and registry promotion are built (ADR-0020); the worker distils candidates (ADR-0019). The Technology Radar covers version freshness (ADR-0023) and, since ADR-0028, OSV security advisories re-checked by core-api plus a transparent relevance, urgency, expected-value and upgrade-effort assessment; both were run live. The AI Academy builds deduplicated, `data_only` briefs from verified inputs and per-role study queues (ADR-0028); there is no practice, capability evaluation or training workflow, and briefs never reach agents directly. Learning ROI is recorded as learning cost per evaluation only. ADR-0023 and ADR-0028 are still Proposed.
Depends on: M7–M8.
- **VED distillation pipeline (v3.0 §12):** candidate extraction → evidence
  assessment → mechanism analysis → applicability assessment → independent
  verification → regression evaluation → promotion → monitoring across
  **L0** (Raw Experience), **L1** (Verified Insight), **L2** (Procedural
  Intelligence), and **L3** (Executable Capability — scripts, test templates,
  deterministic tools when cheaper and equally reliable); **L4** (Model
  Adaptation) deferred to M12 for training-permitted models only.
- Rest of lesson lifecycle (`verified → promoted → monitored →
  deprecated/retired`); promotion into rules/skills/tools **only** through the
  existing versioned Standards & Skills registry (PR/review + version bump +
  snapshot), never automatic runtime updates; contradiction detection,
  monitoring, and rollback.
- **Learning Economics (v3.0 §13):** AI Academy shared-learning coordination
  (deduplicating repeated research across agents), budgeted Technology Radar
  monitoring authorized sources, Learning ROI tracking, and longitudinal
  degradation/obsolescence detection.

Acceptance:
- A candidate experience can be evaluated, promoted or rejected, and tested on
  held-out work (do not require a positive research result for implementation
  acceptance).
- Promotion of a verified lesson creates a registry change (version bump +
  review), never a direct runtime update; a monitored lesson that regresses is
  deprecated with history preserved.

## Milestone 10 — Organizational evolution

**Status: integrated and tested in core-api, not live.** Gap detection from work, apply and revert of interventions with independent reviews, expiry sweep (schedulable) and verified-contribution performance are built (ADR-0024). No intervention has been applied to the real organization, and anti-sprawl measurement exists only in `@aeos/intelligence`.
Depends on: M5–M9.
- Capability-gap detection and 10-step alternatives evaluation (reuse → skill →
  train → borrow → collaborate → temporary specialist → temporary team →
  permanent role → department → subsidiary; never auto-creating agents).
- Organization Change Proposal (OCP) lifecycle
  (`proposed → review → pilot → active → reassessment → merged/retired`),
  independent cross-functional review before synthesis, human authority gates
  (required for new subsidiaries, legal entities, funds, external obligations).
- Anti-sprawl controls (duplication, overlapping responsibilities, utilization,
  coordination overhead, consolidation and retirement preserving full history).
- Verified episodes and lessons serve as **inputs** to gap analysis and OCPs
  (e.g., repeated failures in a capability) and never authorise structural
  changes on their own; Living World scenes reflect authorized org changes via
  modular templates.

Acceptance:
- The system identifies a capability gap, compares alternatives, and executes
  an authorized reversible intervention.
- A capability gap proposal cites episode evidence and still requires the
  configured approvals; historical identities and reporting lines are preserved
  across merges or retirements.

## Milestone 11 — Research Lab and AEOS-CEB

**Status: platform executable; one pilot; protocol not locked.** `@aeos/research` runs datasets, hidden oracles, four memory arms and analysis through the real pipeline; results are validated and sealed by core-api (ADR-0027). CEB-PILOT-001 (n = 2 paired units) is inconclusive. The experiment protocol is still a draft, there is no literature review, the Model Capability track needs a pinned model, and the Organizational track has no runnable condition. See research/READINESS.md.
Depends on: M3–M10 (scientific instrumentation runs in parallel from M3).
- Locked, versioned, hashed experimental protocol
  ([EXPERIMENT_PROTOCOL.md](research/EXPERIMENT_PROTOCOL.md)), isolated
  research tenant, experiment manifest and result-export schemas, and
  systematic literature review prior to novelty claims.
- **AEOS-CEB tracks (v3.0 §22):**
  - **Model Capability Track:** fixed harness, tools, memory, and budgets
    (pinned models required).
  - **Adaptive Agent Track:** system-level comparison across architectures,
    memory, context engineering, and backends (explicitly not a foundation
    model ranking).
  - **Organizational Track:** `C-STATIC` vs dynamic temporary teams vs
    `C-DYNAMIC` vs `C-EVIDENCE` under controlled task streams with mandatory
    safety policies in every arm.
- **Controlled studies & ablations:** Experiments A (experience vs none),
  B (episodic/graph memory vs consequence-aware verified learning),
  C (longitudinal efficiency), Context-Efficiency baselines, Cost-Aware VED
  ablations, Experience Gain & Transfer Gain measurement, separating
  **End-to-End Evolution Evaluation** from **Controlled Experience Evaluation**.
- Benchmark curation pipeline from real work (rights & privacy review →
  reproducible environment → independent test oracle → dev / hidden held-out
  splits) and **Research Observatory** UI wired strictly to raw experiment
  records.

Acceptance:
- The same task stream runs under each condition with locked protocol,
  manifests, sealed pre-registered predictions (scored from the store by
  `execution_id`) and exported, auditable results.
- End-to-end evolution and controlled experience evaluations are reported
  separately; held-out tasks are never used to select or train memories
  (leakage checks).
- Negative and inconclusive results are reported alongside positive ones.

## Milestone 12 — Scale, federation and advanced intelligence
Depends on: M3–M11 measurements.
- Implemented only as justified by measured operational or research evidence:
  external federation (evaluate A2A for external agent enterprises and MCP for
  tool interoperability), additional subsidiaries and non-software domain
  standards (Health, Finance, Media, Legal, Science), Living World enterprise
  scaling (347+ agents with benchmarked LOD/culling/aggregation), learned
  backend routing, advanced experience reasoning, expanded AEOS-CEB datasets,
  performance/reliability hardening, infrastructure scaling, and optional **L4**
  model-level learning experiments (SFT / LoRA / distillation) strictly where
  model licences and APIs permit training.

Status 2026-11-29 (ADR-0015): SSE push of the Living World projection, route-level
code splitting, and a 347-agent profiling pass (0 long tasks, ≤ 1.3k DOM nodes; no
PixiJS) are done. Everything else in this milestone is not started; the work gated here
(federation, non-software domain standards, learned routing, L4) still waits for
measurements.

Acceptance:
- Scaling and architecture expansions are backed by reproducible measurements
  rather than speculative infrastructure; any L4 model adaptation reports
  forgetting, transfer, and training cost.
