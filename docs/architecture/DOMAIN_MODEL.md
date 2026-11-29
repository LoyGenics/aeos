# Domain model (55 tables at `a04906a`)

Source of truth: `services/core-api/db/schema.rb`. All tables use UUIDv7 keys and
carry `enterprise_id`; cross-table references are composite FKs on
`(id, enterprise_id)`.

## Relationships that must not be conflated

| Relationship | Table | Temporal? |
|---|---|---|
| Structural containment (unit in company / parent unit) | `org_units.company_id`, `org_units.parent_id` | lifecycle + change events |
| Unit leadership | `org_units.head_position_id` (own position or an ancestor's) | change events |
| Reporting ("reports to") | `reporting_lines` (position → manager position, solid/dotted, basis) | `valid_from/valid_to` |
| Occupancy (agent holds position) | `position_assignments` | `started_at/ended_at` |
| Capability ownership | `capability_ownerships` (capability → org unit, owner/contributor) | `valid_from/valid_to` |
| Access | `access_grants` (principal → role, enterprise or company scope) | `revoked_at` |
| Work assignment | `work_orders.responsible_org_unit_id` / `responsible_agent_id` (assignment endpoint, ADR-0025) | transitions in `work_order_transitions` |
| Work dependency | `work_order_dependencies` (`blocks` / `informs`, retired with a reason) | `created_at` / `retired_at` |

## Entities

**Organizations**
- `enterprises` — tenant root (`key`, `name`).
- `companies` — holding (exactly one per enterprise) or subsidiary (parent = holding); lifecycle; `blueprint_key`.
- `org_units` — kinds `company_root` (one per company, led by the CEO), `executive_domain`, `office`, `department`, `team`, `temporary_team`; tree via `parent_id`; lifecycle; `mandate`.
- `blueprint_imports` — every import attempt with outcome `applied|unchanged`, stats, source SHA-256.
- `organization_change_events` — immutable structural history (`*.created/updated/retired/reactivated`, `reporting_line.changed/closed`, `org_unit.head_changed`, `capability.*`), linked to the import (and, from M8, to an OCP).

**Workforce**
- `roles` — catalog (`key`, `title`, `family`, `critical`, `aliases`, `responsibilities`, `source blueprint|role_catalog`).
- `positions` — seats in org units with a role; lifecycle.
- `reporting_lines`, `position_assignments` — see above.
- `agents` — persistent AI employee identities (`handle`, `display_name`, `status`, `origin`, `profile`). No runtime state is stored here.

**Capabilities**
- `capabilities` — registry; v0.3 derives one provisional capability per department/office mandate (`taxonomy_status: provisional`).
- `capability_ownerships`.

**Identity**
- `principals` (human/ai/service; humans have passwords; AI principals reference an agent), `identity_sessions`, `api_tokens` (digest only), `access_grants`.

**Governance**
- `audit_events` — append-only security log (actor, action, subject, data, correlation/request ids).
- `outbox_events` — integration events (validated envelopes) awaiting relay.

**Standards** (Milestone 2, ADR-0011)
- `registry_imports` — every snapshot import with registry version, digest (`sha256:…`), outcome `applied|unchanged`, stats.
- `registry_items` — one row per standard / skill / golden path (`item_type`, `key`), `current_version_id`, `retired_at` (items missing from a snapshot are retired, not deleted).
- `registry_item_versions` — immutable released content (`version`, content `digest`, `status`, `content` jsonb), linked to the import that introduced it; unique per item and version.

## Lifecycle

`proposed → review → pilot → active → reassessment → merged | retired`
(companies, org units, positions). Blueprint import creates rows as `active`,
retires rows that disappear, reactivates rows that return.

## Operations entities (Milestones 3–6, ADR-0016/0017/0018/0025)

**Work Management**
- `work_orders` — requester, company, optional requesting company, requirements, acceptance criteria, capabilities, budget, risk, approval policy, deadline, deliverables, parent link and delegation depth, `idempotency_key` (a replay returns the record only inside the same company). `dependencies` jsonb is captured input and is never read; edges live in `work_order_dependencies`.
- `work_order_transitions` — immutable (database trigger), one row per lifecycle transition with actor and reason. The 14-state machine is the contract `work-order-lifecycle.v1.json`.
- `work_order_dependencies` — authoritative edges; cycles are refused under an advisory lock; `enqueue` and `start` are refused while a `blocks` dependency is not accepted or delivered.

**Governance** (additions)
- `approvals` — `before_execution` and organization-change approvals; independent-review rule enforced by service and database check; only people resolve them (ADR-0018 QA1 amendment).
- `standing_approval_policies` — a person's bounded pre-authorization of low-risk `before_execution` approvals for one company (ADR-0018).

**Execution**
- `execution_backends` — `execution-backend.v1` descriptors with availability evidence.
- `ai_connections` — how AEOS reaches a provider (auth method, credential *reference* only, capabilities, residency, classification and risk ceilings, billing, health, quota); retired, never deleted (ADR-0022).
- `agent_runs` — runtime records bound to a Work Order, agent and backend; carry the context packet, execution metadata, heartbeat (ADR-0016 amendment) and result.
- `agent_interactions` — structured handoffs between agents. **No producer exists**; only tests create rows.
- `execution_requests` — a person's request, from the manager UI, to run a Work Order (repository key and agent handles only; optional `skip_experience`) (ADR-0017/0019).

**Finance**
- `usage_events` — usage and cost per run, with measurement class `actual | estimated | allocated_subscription | unknown`; `internal_chargeback` exists but no producer sets it true.

**Customer Intake** (ADR-0025)
- `customer_requests`, `customer_request_plans` (sealed versions; a plan is approved only by a person other than its author), `customer_request_events` (append-only; requester contact details never enter events).

## Experience entities (ADR-0012, ADR-0019, ADR-0020)
- `impact_predictions` — sealed predictions stored verbatim with a control-plane `received_at` (append-only).
- `experience_episodes` — sealed `experience-episode.v1` documents stored verbatim as jsonb (append-only; a database CHECK forbids `synthetic_fixture`).
- `experience_lessons` — one row per lesson (status, level, current version, digest).
- `experience_lesson_versions` — immutable `aeos.experience-lesson-version/v1` documents with a sha256 digest; promotion to L2/L3 carries a `registry_ref` that must resolve to a released registry item version with the same digest.
- `experience_lesson_sources`, `experience_lesson_evaluations`, `experience_lesson_evaluation_cases`, `experience_lesson_events`, `experience_lesson_outcomes` — append-only evidence: source episodes, held-out evaluations and their cases (with learning cost), the event log, and regression-monitoring outcomes.
- `experience_lesson_contradictions` — flagged conflicts between active lessons; an open one blocks verification and promotion until a person resolves it.

Lesson lifecycle: `candidate → evaluated → verified → promoted → monitored → deprecated | retired` (plus `rejected`). Only an independent person verifies, promotes, rolls back or resolves a contradiction; agents and services only record candidates and outcomes.

## Evolution, scheduling, radar, research
- `organization_change_proposals` — `organization-change-proposal.v1` documents and their state machine (ADR-0012/0024); reviews are recorded by the reviewers themselves.
- `organization_change_applications` — append-only effect log of applied and reverted interventions (ADR-0024). `org_units`, `positions` and `position_assignments` gained `expires_at`; temporary teams must expire.
- `schedules`, `schedule_occurrences` — triggers `once | cron | event`; targets `work_order_template`, `technology_radar_scan`, `evolution_expire_temporary`; per-period budget, overlap policy, leases and fencing attempts (ADR-0023).
- `radar_sources`, `radar_scans`, `radar_entries` — authorized sources (npm, RubyGems, GitHub releases, OSV advisories), scan documents of facts, and ring entries derived by `TechnologyRadar::RingPolicy` and `AdvisoryEvaluation` (never by the scanner); entries carry a stored `aeos.radar-assessment/v1` (relevance, urgency, expected value, upgrade effort with every input); entries are superseded or retired, never deleted.
- `radar_advisories` — advisories re-checked by core-api against the version in use (`in_range`, `listed`, `not_confirmed`, `withdrawn`); retired as superseded, resolved, dependency removed or stale, never deleted (ADR-0028).
- `academy_briefs` — `aeos.academy-brief/v1` documents, one current brief per topic and company (partial unique index), `authority` always `data_only` (schema const and a database check), versioned by refresh, supersede or retirement (ADR-0028).
- `research_experiments` — locked `experiment-manifest.v1` and a write-once, validated `experiment-result.v1` (ADR-0027).

## Not modelled (no table)
Task, AgentVersion, AgentSkill (skill evidence per agent), Runner (runners are registered backends), Artifact (revisions are git refs `refs/aeos/runs/<run id>` plus digests in jsonb), Knowledge Registry, CostLedgerEntry (usage events are the ledger), per-agent budgets. See [GAP_REGISTER.md](../GAP_REGISTER.md).

**Experience contracts** (Amendment v1.3, [ADR-0012](../adr/0012-continual-experiential-intelligence.md)) —
`packages/contracts/schemas/experience/` plus the shared checker in `@aeos/contracts` and its Ruby port
`Aeos::ExperienceInvariants`, held to the same violation fixtures:
- ImpactPrediction (`impact-prediction.v1`) — sealed, recorded before acting; stored append-only exactly as received with a control-plane `received_at`; corrections supersede (id + digest).
- ExecutionMetadata (`execution-metadata.v1`) — attached to AgentRun; must be final (`ended_at` set) before an episode pins it by digest. Since ADR-0019 it may carry `harness.context_supply`; since ADR-0021 an `enforcement` block (what was enforced, by which mechanism, versus advisory).
- ExperienceEpisode (`experience-episode.v1`) — identity `(id, version)`, sealed, stored verbatim as jsonb; carries `governing_risk`, timeline steps, evidence (with `produced_by`), regressions, `prediction_assessments`, outcome, candidate lessons and (ADR-0019) `applied_experience`. Successful runs and `abandoned` runs both produce episodes.
- ExperienceRelation — graph edge with evidence level and `asserted_by` (part of the episode contract); the Operations Network projects relations from episode jsonb and foreign keys, with no edge table and no graph database (ADR-0026).
- Identifiers: keys and handles are labels; nullable `company_id` / `agent_id` uuids are the stable references (agents can move between positions).
