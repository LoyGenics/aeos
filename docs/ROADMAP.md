# AEOS roadmap (Milestones 3–9)

Status of completed milestones lives in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).
This roadmap places the master-prompt milestones and Architecture Amendment v1.3
work (CEE, VED, AEOS-CEB — [ADR-0012](adr/0012-continual-experiential-intelligence.md))
in order. Nothing below is implemented unless IMPLEMENTATION_STATUS says so.

Contracts already prepared: Work Order + lifecycle, execution backend descriptor,
standards lock, `impact-prediction.v1`, `execution-metadata.v1`,
`experience-episode.v1` (with the shared contract-level checker in
`@aeos/contracts` and violation fixtures). Requirement texts:
[requirements/](requirements/).

## Milestone 3 — Execution contracts & Work Orders
Depends on: M1 (organization, grants), M2 (registry, standards lock).
- Work Order tables and lifecycle enforcement from `work-order-lifecycle.v1`;
  budgets, retry/rework/delegation limits; approvals with independent-review
  rules; `work_order.*` events.
- Capability matching; execution backend registry from descriptors.
- Temporal spike (ADR-0009); outbox relay.
- AgentRun records; `agent-run-request/result` contracts.
- **Experience (NEXT):** AgentRuns store finalized `execution-metadata.v1`;
  sealed `impact-prediction.v1` records are accepted for medium+ governing risk
  (STD-GEN-007), stored append-only exactly as received (jsonb), stamped with a
  control-plane `received_at`, and announced by `agent_run.impact_predicted`
  (id, digest, `received_at`); the runner is not allowed to perform the first
  file- or state-changing action before receipt. Ruby port of the shared
  invariants (`checkPrediction`, `checkExecutionMetadata`, `checkEpisode`)
  passing the same `examples/invariant-violations/` fixtures as TypeScript.

Acceptance:
- A Work Order is created, approved, executed through a deterministic runner,
  cancelled and resumed, with every transition audited.
- Every AgentRun has schema-valid execution metadata; usage figures carry
  measurement quality and cost phase.
- A prediction whose control-plane receipt (`received_at`) is later than the
  first file- or state-changing action of its run is rejected; a modified
  prediction fails seal verification against the stored digest; corrections are
  stored as superseding records with the original intact; a prediction with a
  `risk_level` below the Work Order's risk is rejected.
- Minitest runs every invariant-violation fixture and reports the same problem
  codes as Vitest.

## Milestone 4 — First real AI execution
Depends on: M3.
- One provider-supported backend end to end (BYOR local runner or API), in an
  isolated worktree with the compiled standards lock.
- **Experience (NEXT):** capture real `experience-episode.v1` records (actions,
  patches, test evidence, outcomes, usage) from real runs; redaction before
  persistence; `Experience::` tables; `experience.episode_recorded` event;
  first skill evidence (requirements-analysis / independent-verification /
  impact-analysis evaluators on real outputs).

Acceptance:
- A real backend run produces a stored episode whose evidence refs resolve to
  stored artifacts; no secret-like strings survive redaction (tested).
- Synthetic fixtures are rejected by the production capture path
  (`data_origin`).

## Milestone 5 — Software company vertical slice
Depends on: M4.
- BA → Architect → Engineer → QA → Delivery with real repository operations.
- **Experience (NEXT):** regression detection (before/after test comparison
  against the base revision, recorded as `before_after_test` evidence with
  paired runs); minimal experience retrieval scoped by tenant and visibility,
  with `skip_experience` and progressive disclosure, **restricted to relations
  and evidence summaries from accepted, independently verified, non-synthetic
  episodes of the same company, quoted as data with provenance — no candidate
  lessons, no imperative text as instructions**; candidate lessons are generated
  and stored but not retrieved; injected refs pinned (version + digest) in
  execution metadata.

Acceptance:
- A small software request ends in a verified artifact with inspectable work
  history and cost evidence.
- A regression introduced by a change is detected by comparison with the base
  revision and recorded as an `observed_after` relation, not as a cause.
- Retrieval returns at most N items (configurable), never across tenants or
  companies, never synthetic or unverified episodes, never candidate lessons, and
  can return `skip_experience` (tested).

## Milestone 6 — Realtime enterprise network
Depends on: M3–M5 events.
- Activity projection, SSE, waterfall graph, agent inspector, Work Order trace.
- Experience: episode timeline view inside the Work Order trace (only real
  episodes; no simulated data).
- **Experience (NEXT, moved earlier so nothing unvalidated is ever injected):**
  lesson evaluation and validation — `candidate → evaluated → verified` — on
  reproducible tasks the lesson did not come from, with independent evaluation
  and recorded evidence; only `verified` lessons become retrievable.

Acceptance:
- The UI reflects real execution state; stale evidence is shown as stale.
- A lesson reaches `verified` only after passing validation on held-out
  reproducible tasks; retrieval returns no lesson below `verified` (tested).

## Milestone 7 — Multi-company collaboration
Depends on: M5.
- Inter-company capability requests, parent/child Work Orders, artifact handoff,
  cost attribution.
- Experience: cross-company episode visibility follows `access`
  (`restricted` never shared; sharing requires explicit approval).

Acceptance: two companies deliver one artifact; no episode leaks across company
boundaries without an approved share (tested).

## Milestone 8 — Organizational evolution pilot
Depends on: M5–M7.
- Capability gap detection, alternatives evaluation, OCP lifecycle, approvals.
- Experience: verified episodes and lessons are **inputs** to gap analysis and
  change proposals (e.g. repeated failures in a capability); they never
  authorise structural changes — approvals and anti-duplication rules apply.
- **Experience (LATER):** the rest of the lesson lifecycle
  (`verified → promoted → monitored → deprecated/retired`, building on M6
  validation); promotion only through the registry; monitoring and rollback of
  promoted lessons.

Acceptance:
- A capability gap proposal cites episode evidence and still requires the
  configured approvals.
- Promotion of a verified lesson creates a registry change (version bump +
  review), never a direct runtime update; a monitored lesson that regresses is
  deprecated with history preserved.

## Milestone 9 — Research pilot and AEOS-CEB
Depends on: M3–M8.
- Organizational experiments (C-STATIC / C-DYNAMIC / C-EVIDENCE, see the protocol).
- **Experience (LATER):** Experiments A (experience vs none), B (episodic/graph
  memory vs consequence-aware verified learning), C (longitudinal efficiency);
  counterfactual and patch-reversal tooling for causal validation; experience
  graph reasoning; VED distillation into candidate skills and deterministic
  tools; transfer across repositories and providers; adaptive memory selection;
  learning economics.
- **AEOS-CEB:** task datasets and harness for the Model Capability track (fixed
  harness, tools, memory and budgets) and the Adaptive Agent track (system-level
  comparison — not a model ranking).
- Model-level learning experiments only where licences and APIs permit training.

Acceptance:
- The same task stream runs under each condition with locked protocol,
  manifests, sealed pre-registered predictions (scored from the store by
  `execution_id`) and exported, auditable results.
- Held-out tasks are never used to select or train memories (leakage checks).
- Negative and inconclusive results are reported alongside positive ones.
