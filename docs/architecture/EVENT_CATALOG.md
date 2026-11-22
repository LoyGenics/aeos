# Event catalog

Envelope: `packages/contracts/schemas/events/envelope.v1.schema.json`.
Payload: `packages/contracts/schemas/events/<event_type>.v<n>.schema.json`.
Publishing an event without a payload schema raises (enforced by
`Aeos::Contracts.validate_event!`).

Consumers must be idempotent on `event_id`. Events never contain prompt
content, credentials or secrets.

## Implemented

| Event | v | Producer | Payload | Notes |
|---|---|---|---|---|
| `organization.blueprint_imported` | 1 | `Organizations::BlueprintImporter` | blueprint_import_id, blueprint_key, version, status, source_sha256, outcome, stats | One per import attempt, including `unchanged` |
| `standards.registry_imported` | 1 | `Standards::RegistryImporter` | registry_import_id, registry_version, digest, outcome, stats | One per snapshot import attempt, including `unchanged` |

## Audit actions (Governance::AuditEvent, not integration events)

`organization.blueprint_imported`, `workforce.role_catalog_applied`,
`workforce.initial_staffing_completed`, `identity.principal_created`,
`identity.session_started`, `identity.session_ended`, `identity.api_token_issued`,
`standards.registry_imported`.

## Planned (schemas to be added with their producers)

| Event | Milestone |
|---|---|
| `work_order.created`, `work_order.assigned`, `work_order.state_changed`, `work_order.blocked` | M3 |
| `approval.requested`, `approval.resolved` | M3 |
| `agent_run.started`, `agent_run.completed`, `agent_run.failed`, `tool.invoked` | M3–M4 |
| `agent.interaction_started`, `agent.interaction_completed` | M5–M6 |
| `skill.promotion_proposed` | M4/M8 (needs evaluated agent outputs) |
| `organization.change_proposed`, `organization.change_applied` | M8 |
| `agent_run.impact_predicted` (sealed prediction id + digest + control-plane `received_at` — the trust anchor for "recorded before acting"), `agent_run.completed` (with the digest of finalized execution metadata) | M3 (ADR-0012) |
| `experience.episode_recorded` | M4 (ADR-0012) |
| `experience.lesson_status_changed` (evaluation/validation from M6, promotion/monitoring M8), `experience.relation_supported` | M6+ (ADR-0012) |

Experience events carry identifiers, digests and timestamps only — never
episode content, prompts or evidence bodies. Experience contracts reuse the
envelope's actor types (`human | ai | service | system`) and carry nullable
`company_id`/`agent_id` uuids so events and documents reference the same ids. The envelope v1 needs no change: the AgentRun or
episode is the event `subject`.
