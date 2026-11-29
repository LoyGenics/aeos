# Impact assessment — Architecture Amendment v1.3 (Continual Experiential Intelligence)

Date: 2026-11-22 · Decision: [ADR-0012](../adr/0012-continual-experiential-intelligence.md) ·
Roadmap: [ROADMAP.md](../ROADMAP.md)

Requirement text: [docs/requirements/architecture-amendment-v1.3.md](../requirements/architecture-amendment-v1.3.md).
"Contract-level" below means checked by JSON Schemas plus the shared checker in
`@aeos/contracts`; nothing is enforced at runtime until Milestone 3.

Classification follows the amendment:
- **NOW** — minimal foundational changes that avoid expensive migrations later.
- **NEXT** — alongside real agent execution and Work Orders (Milestones 3–5).
- **LATER** — after real evidence exists.

## Repository state at assessment
- Branch `feat/m2-standards-skills`: Milestone 2 implemented and verified locally
  (`AEOS_E2E=1 bin/check` exit 0), uncommitted. `main` holds Milestones 0–1.
- No agent execution, Work Orders, AgentRun, usage ledger, context assembly or
  Research Lab code exists. Two integration event types exist.
- The "Context Intelligence Plane" named by the amendment does not exist.

## Area by area

### 1. Data models and contracts
- **Exists:** language-neutral contracts with enforced conformance (ADR-0005);
  Work Order, lifecycle and execution-backend contracts; canonical JSON digests
  shared by Ruby and TypeScript; immutable registry versions.
- **NOW:** `impact-prediction.v1` (sealed), `execution-metadata.v1`,
  `experience-episode.v1` (sealed, `(id, version)` identity) with synthetic
  fixtures, a shared invariant checker exported by `@aeos/contracts`
  (`checkPrediction`, `checkExecutionMetadata`, `checkEpisode`, stable problem
  codes) and violation fixtures. Fields that would be expensive to add later are
  in now: nullable `company_id`/`agent_id`, `governing_risk`, evidence
  `produced_by`, relation `asserted_by`, qualified prediction refs and
  `prediction_assessments`, pinned `experience_refs`, canonical timestamp/
  integer/decimal/digest formats. No database tables (nothing produces
  experience yet).
- **NEXT:** `agent-run-request/result` contracts embed execution metadata and
  prediction refs; `Experience::` tables for predictions (append-only, with
  `received_at`) and episodes (verbatim jsonb); Ruby port of the invariants
  running the same violation fixtures (Milestone 3).
- **LATER:** lesson contract with full lifecycle; distilled knowledge items.

### 2. Standards & Skills registry
- **Exists:** registry with policies/rules, skills with deterministic evaluators,
  promotion only via version bump + review (ADR-0011).
- **NOW:** STD-GEN-006 (policy: observation is not causation; lists the same
  strong evidence kinds as the contracts), STD-GEN-007 (rule: pre-action impact
  prediction, medium+ risk), skill `impact-analysis` (candidate, applies at
  medium+ risk) whose evaluator `impact-prediction/v1` reuses `checkPrediction`
  for validity plus a labelled quality rubric; registry 0.3.0. Both standards
  are `documented` (no automated enforcement). The registry is the only
  promotion path for lessons (ADR-0012 §8).
- **NEXT:** skill evidence from real runs (AgentSkill records).
- **LATER:** VED drafts candidate skills/tools from verified lessons — still
  reviewed and versioned like any registry change.

### 3. Context intelligence integration
- **Exists:** no context assembly layer. Standards Resolver selects task-relevant
  standards/skills deterministically.
- **NOW:** execution metadata records `experience_refs` (pinned by version and
  digest, with disclosure level), `skip_experience` and `memory_mode` (refs must
  be empty when skipping or when memory is off), so usefulness can be measured
  from the first real retrieval.
- **NEXT (M5):** minimal retrieval with `skip_experience`, tenant filtering and
  progressive disclosure — restricted to relations and evidence summaries from
  accepted, independently verified, non-synthetic, same-company episodes, quoted
  as data; no candidate lessons until lesson validation exists (M6).
- **LATER:** adaptive memory selection, negative-transfer detection, learned
  usefulness ranking.

### 4. Agent execution events
- **Exists:** event envelope with correlation/causation ids; outbox; no execution
  events.
- **NOW:** no envelope change is needed (an AgentRun will be the event subject);
  experience contracts use the envelope's actor types and nullable uuids so
  events can reference them without translation. Planned event types are
  documented in [EVENT_CATALOG.md](EVENT_CATALOG.md); schemas are added with
  their producers.
- **NEXT:** `agent_run.impact_predicted` (prediction id, digest, control-plane
  `received_at` — the trust anchor for "recorded before acting"),
  `agent_run.completed` (with execution metadata digest),
  `experience.episode_recorded`.
- **LATER:** `experience.lesson_status_changed`, `experience.relation_supported`.

### 5. Research Lab
- **Exists:** draft protocol only.
- **NOW:** protocol extended with Experiments A/B/C, AEOS-CEB tracks, controls
  and sealed pre-registered predictions scored from the store by
  `execution_id`; research fields (`data_origin`, experiment, condition, track,
  seed, pinned model) in execution metadata, with contract rules (research runs
  need experiment/condition/track; the Model Capability track needs a pinned
  model).
- **NEXT:** experiment manifest and results-export schemas before the first pilot.
- **LATER:** AEOS-CEB datasets, harness, leaderboards.

### 6. Observability and cost accounting
- **Exists:** backend descriptors state telemetry quality; Work Order budgets;
  no usage ledger.
- **NOW:** every usage item carries `measurement`, `source` and a required cost
  `phase`; unknown usage has a null amount (no fake zeros); `cost` can be
  `actual` only from provider telemetry; estimates name a `rate_card_ref`;
  execution usage lives only in execution metadata and episodes record only
  episode-level phases, so figures are never double-counted (contract-level
  rules — no usage ledger exists yet).
- **NEXT:** UsageEvent / CostLedgerEntry attribution to enterprise, company,
  agent, execution and Work Order.
- **LATER:** learning economics (cost of learning vs savings).

### 7. Security and tenant isolation
- **Exists:** tenant id + composite FKs, scoped grants, append-only audit,
  redaction policy for events.
- **NOW:** episodes carry tenant scope, access classification and visibility,
  retention and redaction metadata; contract rules: confidential/restricted
  episodes are never cross-company, visibility needs its scope id, production
  episodes must be redacted; the shared checker rejects tenant mismatches across
  predictions, metadata and episodes; no field for hidden reasoning; repository
  refs cannot embed userinfo or query strings; the shared secret scanner
  (gitleaks-style patterns) **detects** secret-like strings in submitted
  documents — it is not a redactor and cannot catch every secret format. Threats
  in [THREAT_MODEL.md](../security/THREAT_MODEL.md).
- **NEXT:** retrieval enforces tenant/visibility scope in queries; a redactor
  runs before persistence (M4); episode-to-episode refs tenant-checked in core-api.
- **LATER:** memory-poisoning detection, cross-company sharing approvals.

### 8. Milestones
- **NOW:** Milestone 2 objectives are unchanged; they are implemented and verified
  locally, with the commit and the first GitHub CI run still open. Amendment work
  above is additive.
- **NEXT/LATER:** CEE, VED and AEOS-CEB items are placed in Milestones 3–9 with
  dependencies and acceptance criteria in [ROADMAP.md](../ROADMAP.md).

## Independent review
An independent reviewer (2026-11-22) found that the first version of the
invariants could be bypassed (late or rewritten predictions, self-verification,
self-declared strong evidence, overstated lessons) and that several documents
claimed guarantees nothing enforced. Decisions D1–D16 (reflected in ADR-0012)
closed the contract-level gaps; runtime enforcement remains Milestone 3+.

## Deliberately not done now
Experience tables, retrieval, lesson storage, distillation, graph queries,
benchmark datasets, UI screens — no producer or real data exists yet.
