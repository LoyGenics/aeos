# Execution, context, experience & world contracts

These contracts exist as validated JSON Schemas (Draft 2020-12, compatible with
both strict Ajv and Ruby `json_schemer`) with examples and tests in
`packages/contracts` (152 contract tests at `a04906a`). Since Milestones 3–7 and the
v4.0 directive every contract below has a runtime producer or consumer; the status
line under each heading says which, and what has and has not run against a real model.
Contract additions after this file's first version (lesson versions, customer-request
plans, radar scan, experiment result, enforcement block) are listed at the end.

## Work Order — `schemas/work/work-order.v1.schema.json`

The business contract for actionable work: requester, lead company, required
capabilities, requirements (`REQ-n`), acceptance criteria (`AC-n`, each with a
verification method and the concrete evidence QA must inspect), deliverables,
dependencies, budget, deadline, risk classification and domains, approval
policy (with `independent_review_required`), responsible unit/agent, execution
and evaluation references. Parent/child Work Orders via `parent_work_order_id`.

Runaway protection is part of the contract, not an afterthought: `budget`
requires `limit` (decimal string — money is never a float), `max_retries` (≤10),
`max_rework_cycles` (≤10), `max_delegation_depth` (≤5) and
`max_wall_clock_minutes`.

## Work Order lifecycle — `schemas/work/work-order-lifecycle.v1.json`

`draft → clarifying → ready → approved → queued → running → review → accepted → delivered`
plus `blocked`, `failed`, `rework_required`, `rejected`, `cancelled`.
Transitions are data (from, to, event, flags such as `requires_approval`,
`requires_independent_reviewer`, `counts_against`). Contract tests verify that
states match the Work Order schema, there are no transitions out of terminal
states, and every state can reach a terminal state.

## Execution backend descriptor — `schemas/execution/execution-backend.v1.schema.json`

Describes one backend under one of two contracts:
- `model_execution` — direct model calls (reasoning, extraction, generation).
- `agent_session` — a complete agent environment operating on a workspace
  (Claude Code CLI, Codex CLI, internal runtime).

Fields: integration kind, **availability with evidence** (`unverified` until
claims are backed by URLs or reproducible commands), authentication methods and
**credential boundary** (`runner_local` for subscription logins — the control
plane never copies them), execution modes, workspace isolation
(`concurrent_writers` is always false), tools, structured events, session
continuity/interruption, model selection and pinning, usage telemetry quality
(`actual|estimated|allocated_subscription|none`), limits, and terms
(`unattended_use` must be `permitted` with sources before unattended dispatch).

Example: `examples/execution-backend.v1/claude-code-cli.json` — flags verified
from the local `claude --help` (2.1.311). Backends are registered by
`Execution::BackendRegistrar` from `cli probe-backends` output; the probe never marks a
CLI `available` on its own (that needs `--verified-run`), and terms stay `unverified`, so
runs are supervised. `ai_connections` (ADR-0022) record how AEOS reaches a provider; the
worker's capability router picks among registered backends and active connections.
Probe results per provider are in [../PROVIDER_VERIFICATION.md](../PROVIDER_VERIFICATION.md).

## Portable agent run handoff — `schemas/execution/` (Constitution v3.0 §6.5, ADR-0010)

Producers: `LocalRunner` and the Claude Code, Codex and Gemini adapters in `@aeos/execution`
(Claude Code ran real Work Orders; Codex and Gemini are tested with fake CLIs only).
Both contracts use canonical UTC second
timestamps, safe integers, normalized decimals, and `sha256:<hex>` digests.

- `agent-run-request.v1` (`aeos.agent-run-request/v1`) — control-plane dispatch
  package to a `model_execution` or `agent_session` backend: tenant/Work Order/
  agent scope (`agent_id` + `agent_handle`), `backend_key`, `governing_risk`,
  pinned `standards_lock_digest`, `context_packet_ref` (`id` + `digest`),
  isolated `workspace` (`repository_ref` without scheme credentials/userinfo,
  `base_revision`, `isolation_mode: git_worktree|container|microvm|remote_sandbox`,
  `concurrent_writers: false`), `objective`, `requirements_refs` (`REQ-n`),
  `acceptance_criteria_refs` (`AC-n`), `constraints`, explicit `tool_policy`
  (`allowed_tools`, `network_egress`, `approval_required_tools`), `budgets`
  (`cost_limit`, `currency`, `token_limit`, `max_wall_clock_minutes`,
  `max_retries`, `max_tool_calls`), `pre_action_prediction_required` (schema
  enforces `true` whenever `governing_risk` is `medium`, `high`, or `critical`),
  and nullable structured `handoff_from` (`prior_execution_id`,
  `prior_backend_key`, `summary`, `artifact_digests` — never hidden reasoning).
- `agent-run-result.v1` (`aeos.agent-run-result/v1`) — portable outcome returned
  by the runner: `execution_id`, `request_id`, `completed_at`, `status`
  (`completed|failed|cancelled|timed_out|blocked`), `execution_metadata_digest`,
  `impact_prediction_refs` (`prediction_id`, `digest`, nullable `received_at`),
  nullable `workspace_outcome` (`head_revision`, `patch_digest`, `changed_files`,
  `commits`), `artifacts` (with digests and byte sizes), tool-produced
  `test_evidence` (`command`, `exit_code`, `passed`, `output_digest`,
  `captured_at`), `decisions`, `unresolved_questions`, `verified_summary`, and
  structured `failure` (required object for `failed|timed_out|blocked`, `null`
  for `completed`).

## Context assembly & budget packet — `schemas/context/context-packet.v1.schema.json` (v3.0 §9, ADR-0013)

Producer: `@aeos/context-intelligence` `assembleContextPacket`, called by the worker once
per Work Order; consumer: `supply.ts`, which verifies it against the content of its items
before any model call (ADR-0019). Explicit, authority-separated context
packet (`aeos.context-packet/v1`) assembled before an agent run:
- `scope`, `task_profile` (`task_type`, `risk_level`, `complexity`, `role`),
  pinned `standards_lock_digest`, and `data_origin`.
- `budget_plan`: `model_context_window`, `output_reserve_tokens`,
  `total_allocated_tokens`, `protected_layers` (schema enforces `policy` is
  always protected from eviction/truncation), and per-layer allocations
  (`instructions`, `work_order`, `code`, `knowledge`, `experience`, `tools`,
  `history`) with `measurement: actual|estimated|unknown` (`unknown` requires
  `used_tokens: null` — never fabricated zeros).
- `items[]`: layer, `authority` (`instruction|data_only`), `trust`
  (`system_instruction|verified_data|untrusted_data`), `source_ref`, `version`,
  `digest`, `disclosure_level` (`full|summary|insight|relations|evidence|trace`),
  `token_count`, and `selection_reason`. Schema invariants force both
  `layer: experience` and `trust: untrusted_data` to `authority: data_only`.
- `experience_decision`: first-class `outcome: retrieved|skipped`, `memory_mode`,
  `candidates_evaluated`, `skip_reason`, and pinned `selected_refs` (`kind`,
  `id`, `version`, `digest`, `disclosure_level`). Skipping (`outcome: skipped`)
  requires empty `selected_refs` and a non-empty `skip_reason`; `memory_mode:
  none` requires empty `selected_refs`.
- `cache_hint` (`stable_prefix_digest`, `dynamic_boundary_item_id`) for
  provider-aware prefix separation and nullable `compaction` checkpoint
  (`checkpoint_id`, `compacted_at`, `preserved_evidence_refs`).

## Experience contracts — `schemas/experience/` (Amendment v1.3, ADR-0012)

All three use canonical formats so seals and digests survive Ruby ↔ TypeScript
round trips: UTC timestamps to the second, ±(2^53 − 1) integers, normalized
decimal strings, `sha256:<hex>` digests. Sealed documents are stored verbatim.

- `impact-prediction.v1` — pre-action impact prediction: targets, predicted
  effects with likelihood/confidence and evidence refs, invariants at risk,
  existing and missing tests, uncertainty; nullable `company_id`/`agent_id`.
  Depth proportional to risk (schema rules). Sealed with
  `sha256-canonical-json` (detects edits after receipt; the runtime trust anchor
  is core-api's append-only `received_at`, Milestone 3); corrections set
  `supersedes` (id + digest).
- `execution-metadata.v1` — research-grade metadata for every execution
  (backend, model requested/resolved/pinned with allow-listed parameter names,
  harness, memory mode, injected experience refs pinned by version and digest,
  `skip_experience`, standards lock digest, repository revision, environment,
  budgets aligned with `work-order.v1`, usage with measurement quality, source,
  required cost phase and `rate_card_ref` for estimates, research fields with
  conditional requirements).
- `experience-episode.v1` — identity `(id, version)`, sealed; `governing_risk`;
  problem, sealed prediction refs (with optional `received_at`), timeline,
  evidence with `produced_by` and `paired_runs`, relations with evidence levels
  and `asserted_by`, `prediction_assessments` (materialized / not materialized /
  unpredicted), regressions, outcome with an independent verifier, candidate
  lessons, episode-level usage, access, retention, redaction, provenance.

Invariants JSON Schema cannot express are implemented once in
`@aeos/contracts` (`src/experience.ts`: `checkPrediction`,
`checkExecutionMetadata`, `checkEpisode`, stable problem codes) and pinned by
violation fixtures (`examples/invariant-violations/`). The Ruby port
(`Aeos::ExperienceInvariants`) runs on every episode and prediction write. Synthetic
fixtures under `examples/` are marked `data_origin: synthetic_fixture` and are refused
by a database CHECK on `experience_episodes`. Producers: `@aeos/execution` pipeline
(episodes, including `abandoned` episodes), `Execution::RunOrchestrator` (predictions).

## Living World & Dual-View projection — `schemas/world/` (v3.0 §15–18, ADR-0014)

Producer: `World::ProjectionBuilder` in core-api (REST and the SSE stream); consumer: the
manager UI. Human review selected Concept A from
[LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md) (ADR-0014):

- `world-scene.v1` (`aeos.world-scene/v1`) — declarative spatial scene across
  four levels (`enterprise_world`, `company_interior`, `department_workspace`,
  `agent_detail`), `visual_direction` (`isometric_2_5d|illustrated_office|stylized_low_poly`),
  reusable `template_key`, scoped tenant/company/unit ids (schema enforces
  required scope ids for interior/workspace scenes), versioned `asset_manifest`
  (semver, SHA-256 digest, per-asset kind, license, provenance, dimensions, LOD
  levels), modular `locations[]` mapped to authoritative entities, and
  `characters[]` stably bound to persistent `agent_id` UUIDs with
  `accessible_label`. Never embeds simulated execution state.
- `visual-state-projection.v1` (`aeos.visual-state-projection/v1`) — single
  server-owned event projection shared by AI Living World and Operations
  Network: `stream_cursor`, `stream_health` (`connected|degraded|stale|disconnected`),
  `staleness_threshold_seconds`, `data_origin` (`production|demo_simulation|synthetic_fixture`),
  `demo_banner_required`, `agents[]`, `interactions[]`, and deterministic
  `event_mapping_rules[]` (`requires_evidence: true`). Anti-hallucination schema
  invariants enforce:
  - active visual states (`working`, `collaborating`, `reviewing`) require
    non-null `last_evidence_event_id` and `last_evidence_at`,
    `evidence_stale: false`, and `operational_state` in `running|review`;
  - `operational_state: no_activity_recorded` projects only as `idle|offline`;
  - `operational_state: stale` or `evidence_stale: true` projects only as
    `stale|offline`;
  - `data_origin: demo_simulation` requires `demo_banner_required: true`.

## Later additions

- `execution-metadata.v1` — optional `harness.context_supply` (packet id and digest, sha256 of
  the rendered block; ADR-0019) and `enforcement` (ADR-0021): the agent session boundary
  (`shell: sandboxed|removed|not_allowed|unsandboxed`, mechanism, egress), the commands
  boundary (`container|host|none`, network, mount, image and digest, limits, timeout) and
  per-limit `runtime` (named mechanism required) / `advisory` (mechanism must be null) /
  `not_set`. The schema rejects a runtime limit without a mechanism, an advisory one with a
  mechanism, host commands that name an image, and container records without a digest.
- `experience-episode.v1` — optional `applied_experience` per execution, candidate lessons
  with mechanism, context, consequence, applicability, uncertainty and a structured
  `recommendation` (ADR-0019); `checkEpisode` and the Ruby port reject an applied record that
  differs from the pinned metadata (`experience.applied_mismatch`).
- `experience-lesson-version.v1` (`aeos.experience-lesson-version/v1`) — the immutable content
  of one lesson version; its sha256 canonical digest is what runs pin (ADR-0020).
- `customer-request-lifecycle.v1.json`, `customer-request-plan.v1` (ADR-0025).
- `technology-radar-scan.v1` — a document of facts (URL fetched, retrieval time, HTTP
  status, body digest, versions and dates, and since ADR-0028 `advisory_check` entries with
  request and response digests and the advisories reduced to recorded facts); rings and
  advisory matches are derived by core-api (ADR-0023, ADR-0028).
- `academy-brief.v1` (`aeos.academy-brief/v1`) — a brief built from verified inputs with
  fixed templates; `authority` is a schema constant `data_only`, every source carries a
  digest, study items are questions, never directives; invalid fixtures cover imperative
  items, instruction authority, model-generated text and sources without digests (ADR-0028).
- `experiment-manifest.v1` (run plan, dataset digest, arms) and `experiment-result.v1`
  (one raw row per planned run, sealed; validated and made immutable by core-api;
  `evidence_class` `test_fixture` or `executed_live`) (ADR-0027).
- `organization-change-proposal.v1` — optional `interventions` (12 kinds) (ADR-0024).
- Shared vectors: `packages/contracts/test-vectors/` (`canonical-json.json`,
  `lesson-gates.json`, `workflow-worker-lesson-requests.json`).
- OpenAPI: `packages/contracts/openapi/core-api.v1.yaml`, 100% response coverage enforced
  by the core-api test suite.
