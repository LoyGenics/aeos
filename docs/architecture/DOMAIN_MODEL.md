# Domain model (implemented in Milestones 1–2)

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
| Work assignment | Work Orders (Milestone 3) | — |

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

## Planned entities (contracts exist, tables do not)

WorkOrder, Task, TaskDependency, AgentRun, AgentInteraction, ExecutionBackend,
Runner, AgentSkill (skill evidence per agent), LearningExperiment,
OrganizationChangeProposal, Approval, Artifact, Evaluation, UsageEvent,
CostLedgerEntry. See [EXECUTION_CONTRACTS.md](EXECUTION_CONTRACTS.md).

**Experience** (Amendment v1.3, [ADR-0012](../adr/0012-continual-experiential-intelligence.md)) —
contracts only (`packages/contracts/schemas/experience/`) plus a shared
contract-level checker in `@aeos/contracts`; no tables until real executions
produce experience (Milestones 3–4):
- ImpactPrediction (`impact-prediction.v1`) — sealed, recorded before acting;
  from M3 stored append-only exactly as received with a control-plane
  `received_at`; corrections supersede (id + digest).
- ExecutionMetadata (`execution-metadata.v1`) — attached to AgentRun; must be
  final (`ended_at` set) before an episode pins it by digest.
- ExperienceEpisode (`experience-episode.v1`) — identity `(id, version)`,
  sealed, stored verbatim as jsonb; carries `governing_risk`, timeline steps,
  evidence (with `produced_by`), regressions, `prediction_assessments`, outcome
  and candidate lessons.
- ExperienceRelation — experience graph edge with evidence level and
  `asserted_by` (part of the episode contract; relational storage in PostgreSQL,
  no graph database). Predicted-effect and invariant nodes use qualified refs
  `<prediction_id>#PE-n` / `#INV-n`.
- Lesson (Milestone 6+) — lifecycle `candidate → evaluated → verified →
  promoted → monitored → deprecated/retired`; promotion only through the
  standards registry.
- Identifiers: keys and handles are labels; nullable `company_id` / `agent_id`
  uuids are the stable references (agents can move between positions).
