# ADR-0012: Continual Experiential Intelligence

- Status: Accepted (contracts and governance now; runtime capture and enforcement from Milestone 3)
- Date: 2026-11-22 (revised the same day after an independent review)
- Source: [AEOS Architecture Amendment v1.3](../requirements/architecture-amendment-v1.3.md)
  (incremental; does not restart the project)
- Impact assessment: [architecture/EXPERIENCE_IMPACT_ASSESSMENT.md](../architecture/EXPERIENCE_IMPACT_ASSESSMENT.md) ·
  Roadmap: [ROADMAP.md](../ROADMAP.md)

## Context
AEOS must become more capable through accumulated, **verified** experience:
agents should learn the consequences of their decisions (A changed → B broke →
repair of B broke C), not just remember answers. Static rules, skills, plain RAG
and conversation summaries do not capture causes, overlooked dependencies,
violated invariants or the conditions under which a fix stops working.

Facts at the time of this decision (repository audit, 2026-11-22):
- Milestones 0–2 are implemented. There is **no agent execution, Work Order,
  AgentRun, usage ledger or Research Lab code**, so no real experience exists
  to capture, and nothing enforces anything below at runtime yet.
- The amendment refers to an existing "Context Intelligence Plane". **It does not
  exist** in code or documents. The closest pieces are the Standards Resolver
  (selects task-relevant standards and skills, with reasons) and the
  policy / rule / skill / knowledge layer concept (Knowledge is not implemented).

Terminology used below: **contract-level invariant** = a rule checked by the
JSON Schemas plus the shared checker in `@aeos/contracts` (`src/experience.ts`)
over a document or a set of documents. It detects violations in what a producer
submits; it cannot prove facts the producer controls (clocks, who really ran a
command). **Runtime enforcement** = what core-api will guarantee from Milestone 3
(receipt times, append-only storage, authorization). Today only contract-level
invariants exist.

## Decision

### 1. System-level learning first; model-level learning is a separate, later track
- **System-level experiential learning** (priority): the foundation model is
  unchanged; AEOS improves through structured experience, evidence-based memory,
  consequence prediction, selective retrieval, reusable procedures and tools.
- **Model-level continual learning** (later, optional): verified experiences may
  feed fine-tuning, parameter-efficient adaptation or distillation only for
  models whose licence and API permit training.
- AEOS never claims that a proprietary model (Claude, Codex, Gemini, …) changed
  its weights because AEOS stored an experience.

### 2. Two logical bounded contexts — no new services
- **CEE — Causal Experience Engine:** impact prediction, dependency analysis,
  consequence observation, before/after comparison, regression detection,
  causal hypotheses, controlled validation where feasible, the experience graph,
  selective retrieval, longitudinal evaluation.
- **VED — Verified Experience Distillation:** turns verified episodes into
  compact, reusable knowledge (insights, failure patterns, procedures,
  regression-prevention strategies, test templates, executable utilities,
  candidate skills).
- Both are namespaces inside existing deployables: persistence, authorization and
  lifecycle in core-api (`Experience::` context, from Milestone 3–4); capture in
  the runner / agent runtime (TypeScript). No microservice per subsystem.

### 3. Causal correctness and evidence provenance
Temporal correlation is never recorded as causation. Every relation carries an
evidence level (`observation`, `hypothesis`, `supported`, `refuted`,
`inconclusive`) and an `asserted_by` (`agent` | `human` | `tool` | `system`).

Every evidence item records `produced_by` (`tool` | `agent` | `human` |
`external`, with the producing `execution_id` and tool). **Strong causal
evidence** is exactly: `reproduction`, `patch_reversal`, `baseline_comparison`,
`before_after_test`. `patch_reversal` and `before_after_test` carry
`paired_runs` (≥ 2 runs at distinct revisions — e.g. with and without the patch —
each with its own command, exit code and output digest, with different pass/fail
outcomes). Strong evidence must have a digest, be produced by a tool, and be
captured after the step it implicates. Text from web pages, repositories or logs
(`produced_by: external`) never supports a causal claim.

| Relation | Allowed evidence level | Evidence required (contract-level) |
|---|---|---|
| `observed_after` | `observation` only | — |
| `hypothesized_cause_of` | `hypothesis`, `refuted`, `inconclusive` | for `refuted` |
| `supported_cause_of` | `supported` only | ≥ 1 strong, tool-produced item |
| `potentially_affects`, `generalizes_to`, `contradicts_experience` | `observation`, `hypothesis`, `inconclusive` | — |
| `depends_on` | any; `supported` only with tool-produced `dependency_analysis` | as stated |
| `resolved_by`, `detected_by_test`, `prevented_by_test`, `violates_invariant` | any | ≥ 1 item |

A relation at `supported` or `refuted` asserted by an agent must cite at least
one tool-produced evidence item, so **agent (LLM) assertion alone can create at
most `hypothesis` edges**. The registry policy STD-GEN-006 lists the same strong
evidence kinds. Where causality cannot be verified, the uncertainty is preserved.

### 4. Pre-action predictions and their trust anchor
`impact-prediction.v1` is recorded **before** acting, with depth proportional to
the governing risk (`light` for low; medium+ requires predicted effects and
`standard`/`deep`; high/critical requires `deep` and invariants at risk).

- **Seal:** `seal.digest` = sha256 of the canonical JSON of the record without
  `seal` (the Ruby/TS canonical JSON of ADR-0011). The seal is unkeyed: it makes
  an edit **detectable after the digest has been received by someone else**; it
  does not stop an author from rewriting and resealing beforehand.
- **Trust anchor (Milestone 3, runtime):** core-api accepts the sealed record,
  stores it append-only as received (verbatim jsonb), assigns `received_at`, and
  emits `agent_run.impact_predicted` (prediction id, digest, `received_at`). The
  runner must not perform the first file- or state-changing action of the run
  before that receipt. Corrections are new records with `supersedes` (id +
  digest); the original is never edited.
- **Contract-level invariants (now):** an episode's prediction ref carries the
  same `recorded_at` as the prediction itself; the prediction was recorded before
  the first action/repair step; an optional `received_at` (null until M3) lies
  between `recorded_at` and the first action/repair; the prediction's
  `execution_id` is one of the episode's executions; tenant scope matches.
- **Governing risk:** episodes carry `governing_risk` (the Work Order's
  `risk.classification`). If it is medium or higher, at least one prediction is
  required and every prediction's `risk_level` is ≥ the governing risk (the agent
  cannot downgrade its own checkpoint).
- **Scoring** (research and CEE) loads predictions from the store by
  `execution_id`, never only from the list an episode chooses to cite, so a
  producer cannot omit an inconvenient prediction.

### 5. Contracts introduced now (`packages/contracts/schemas/experience/`)
- `impact-prediction.v1` — see §4.
- `execution-metadata.v1` — research-grade metadata for every execution:
  backend and client version, model requested / resolved / pinned (parameter
  names allow-listed), harness version, tools, memory mode, injected experience
  refs pinned by `version` and `digest` with disclosure level, `skip_experience`,
  standards lock digest, repository revision (no userinfo or query strings),
  environment, budgets (aligned with `work-order.v1`: ≤ 4 decimal places,
  `max_wall_clock_minutes`), usage, and research fields (`data_origin`,
  experiment, condition, track, seed). Research runs require experiment,
  condition and track; the Model Capability track requires a pinned model.
- `experience-episode.v1` — identity `(id, version)`, sealed like predictions,
  `provenance.supersedes` pinned by digest; tenant scope with nullable
  `company_id` / `agent_id` uuids next to keys and handles (organization changes
  can move agents between positions); agents and their participation; execution
  refs pinned by a required `metadata_digest` of **finalized** metadata;
  problem, constraints and environment; `governing_risk`; sealed prediction refs;
  timeline steps (with optional `execution_id`); evidence with provenance;
  relations; `prediction_assessments`; regressions; outcome; candidate lessons;
  known limitations; episode-level usage; access; retention; redaction;
  provenance (`recorded_by.type` uses the event envelope's actor types
  `human | ai | service | system`).
- **Prediction ↔ outcome (CEE measurement).** Node kinds include `prediction`
  and `predicted_effect`; predicted-effect and invariant refs are qualified
  (`<prediction_id>#PE-n`, `<prediction_id>#INV-n`) and must resolve. Each
  `prediction_assessments[]` entry records whether a predicted effect
  `materialized`, `partially_materialized` or `not_materialized`, or marks a
  regression as an `unpredicted` consequence; every regression is either linked
  to a materialized effect or assessed `unpredicted`.
- **Independent verification.** `verified_by` must be an agent listed with
  participation `reviewer`, must not be the actor of any action/repair step nor
  own an execution that performed one, every `AC-n` in the problem's requirement
  refs has exactly one result, and every `pass` cites evidence produced by the
  verifier's own execution.
- **Canonical formats** (so seals survive Ruby ↔ TypeScript round trips):
  timestamps `YYYY-MM-DDTHH:MM:SSZ` (UTC, seconds), dates `YYYY-MM-DD`, integers
  within ±(2^53 − 1), normalized decimal strings (no leading or trailing zeros),
  one digest format `sha256:<64 hex>`. Sealed documents are stored verbatim
  (jsonb) and never re-rendered from typed columns.
- **Secrets.** A shared scanner (gitleaks-style patterns: provider API keys,
  GitHub/Slack/AWS tokens, JWTs, Bearer headers, private keys, URL userinfo,
  token query parameters, `*_KEY/TOKEN/SECRET/PASSWORD=` assignments, `aeos_`
  tokens) runs over all three contracts; `evidence.command` is stored with
  environment values redacted. This is detection on submitted documents, not a
  redactor — redaction before persistence arrives with capture (Milestone 4).
- **Cost.** Every usage item has a `phase`; `measurement: unknown` has a null
  amount (never a fake zero); `kind: cost` with `measurement: actual` only from
  provider telemetry; estimates carry a `rate_card_ref`. Execution usage lives in
  execution metadata; an episode records only episode-level phases (validation,
  learning, storage) and never restates execution usage.
- **Access and retention rules:** `visibility: work_order` needs a work order,
  `visibility: company` needs a company; confidential/restricted episodes are
  never shareable across companies; production episodes must be redacted;
  `retain_until: null` requires a legal hold or the `indefinite-approved` policy.
- `data_origin: synthetic_fixture` marks contract fixtures; they must never be
  retrieved, distilled or used as evaluation data.
- **Where the invariants live.** `@aeos/contracts` exports `checkPrediction`,
  `checkExecutionMetadata` and `checkEpisode` (stable problem codes such as
  `prediction.late`, `prediction.seal_mismatch`, `verification.self_verified`,
  `causal.weak_evidence`, `tenant.mismatch`, `secret.detected`), together with
  the canonical JSON implementation. Violation fixtures
  (`examples/invariant-violations/<contract>/` + `expected.json`) pin the expected
  codes and run in Vitest. The skill evaluator `impact-prediction/v1` calls
  `checkPrediction` for validity and adds clearly labelled quality-rubric rules.
  **The Ruby port of the invariants is a Milestone 3 deliverable**; the same
  violation fixtures will run in Minitest.

### 6. Experience graph in PostgreSQL
Nodes (steps, components, invariants, predictions, predicted effects, tests,
regressions, lessons, episodes) and typed edges are stored relationally
(Milestone 4+). A chain such as Problem A → Action A → Consequence B → Repair B →
Consequence C → verified resolution is represented with `observed_after`,
`hypothesized_cause_of` / `supported_cause_of`, `prediction_assessments` and
`resolved_by`. Episode-to-episode refs are tenant-checked by core-api. No graph
database until measured query requirements or performance evidence justify one.

### 7. Separation of knowledge layers

| Layer | Authored or derived | Trust path | Storage | Owner |
|---|---|---|---|---|
| Policies | Authored | Registry review + version bump; enforced by checks | `governance/standards` → snapshot → core-api Standards | Accountable role per standard |
| Rules | Authored | Same as policies; may be excluded per task with a reason | same | same |
| Skills | Authored (VED may draft candidates) | Evaluator + recorded evidence before `verified`; external skills untrusted | `skills/` → snapshot → core-api | Skill owner role |
| Knowledge | Retrieved documents with provenance | Source provenance and freshness (not implemented) | planned Knowledge Registry | Knowledge architect |
| Experience | Derived from executions | Evidence levels and provenance, independent verification, lesson lifecycle | planned `Experience::` context (PostgreSQL) | CEE/VED, governed by Agent Learning roles |

Experience is evidence, not instructions: retrieved experience informs an agent
but never overrides policies, rules or task instructions.

### 8. Lesson lifecycle
`candidate → evaluated → verified → promoted → monitored → deprecated / retired`,
with version history and rollback. An episode can only contain `candidate`
lessons, and a lesson may be labelled `supported` only when a supporting relation
is `supported_cause_of`, or `prevented_by_test` with before/after evidence. A
failed attempt is not automatically an anti-pattern: evaluation considers
context, versions, reproduction, tested alternatives, transferability and
obsolescence. Lesson evaluation and validation start in Milestone 6, before any
lesson can be retrieved. **Promotion into a rule or skill happens only through
the existing registry** (registry change + version bump + review + snapshot); it
is never automatic.

### 9. Context integration
When a context assembly layer is built (Milestone 5), retrieval selects a small
number of items by task similarity, dependency relevance, mechanism, environment
compatibility, evidence quality, historical usefulness, negative-transfer risk,
token cost and tenant scope. `skip_experience` is a legitimate outcome.
Progressive disclosure: insight → relations and applicability → evidence →
original action/tool-call trace. Usefulness is measured (injected refs are pinned
in execution metadata), not assumed from relevance.

**Until the lesson lifecycle exists, retrieval injects only relations and
evidence summaries from accepted, independently verified, non-synthetic
episodes of the same company, quoted as data with provenance — never candidate
lessons and never imperative text as instructions.**

### 10. Cost objective
Optimise total cost per independently accepted deliverable (retrieval,
inference, tool calls, failed attempts, rework, regression discovery, learning,
validation, storage, retries), subject to quality and safety. Verified
procedures may become deterministic tools when that is cheaper and as reliable.
Provider telemetry and estimates are never mixed (contract-level rules above).

### 11. Security
Episodes are tenant-scoped (`enterprise_id` mandatory; company / work-order
visibility; confidential and restricted never shared across companies), redacted
(secrets, credentials, personal and customer data, provider internals), retained
under an explicit policy (with legal hold), and contain no hidden reasoning — only
stated actions, observations and evidence references. Contract-level invariants
reject cross-tenant combinations of predictions, metadata and episodes; runtime
tenant filtering arrives with storage and retrieval (Milestones 4–5).

## Alternatives considered
- **Conversation summaries as memory:** cheap, but lose causality, evidence and
  applicability; cannot be validated.
- **Plain RAG over past transcripts:** retrieves similar text, not mechanisms;
  high negative-transfer and prompt-injection risk.
- **Graph database now:** no queries or volume to justify it; PostgreSQL handles
  the expected edge counts.
- **Fine-tuning first:** impossible for proprietary models, irreproducible, and
  blind to whether a lesson is still valid.
- **Building CEE/VED now:** no execution exists to produce real experience;
  would create empty services and fake data.
- **Keyed (HMAC) or signed seals now:** needs key management and a receiving
  service; the control-plane receipt in Milestone 3 provides the anchor with less
  machinery. Revisit if predictions must be verified outside AEOS.

## Consequences
- Milestone 3 stores sealed predictions append-only with `received_at`, emits
  `agent_run.impact_predicted`, attaches execution metadata to AgentRuns, and
  ports the invariants to Ruby; Milestone 4 captures real episodes; retrieval
  (restricted as in §9) and lesson validation follow ([ROADMAP.md](../ROADMAP.md)).
- Registry 0.3.0 adds STD-GEN-006 (observation is not causation) and STD-GEN-007
  (pre-action impact prediction for medium+ risk) and the `impact-analysis`
  skill (candidate, applies at medium+ risk) — governance only; no automated
  enforcement yet.
- Every future agent-run producer must emit `execution-metadata.v1` and pass the
  shared invariants.

## Revisit when
- Real episodes show that the contracts cannot represent observed failure chains.
- Experience graph queries exceed acceptable latency in PostgreSQL (measure first).
- A training-permitted model is adopted and model-level learning becomes testable.
- Experiments A/B/C ([EXPERIMENT_PROTOCOL.md](../research/EXPERIMENT_PROTOCOL.md))
  show no benefit or negative transfer — then narrow or remove retrieval.
- Predictions or episodes must be verifiable by parties outside AEOS (keyed seals).
