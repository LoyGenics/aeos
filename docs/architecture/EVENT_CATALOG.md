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
| `organization.change_applied` | 1 | `Evolution::ProposalManager` (lifecycle), `Evolution::InterventionApplier` (structure) | proposal_id, proposal_key, proposal_type, state, change_event_count, application_id? | `application_id` set when interventions changed the organization (ADR-0024) |
| `organization.change_reverted` | 1 | `Evolution::InterventionApplier` | proposal_id, proposal_key, proposal_type, application_id, reverted_application_id, change_event_count | Prior structure restored with new rows; nothing deleted (ADR-0024) |
| `schedule.occurrence_finished` | 1 | `Scheduling::Dispatcher` | schedule_id, occurrence_id, occurrence_key, trigger, status, attempts, work_order_id, radar_scan_id, reason | One per occurrence reaching succeeded, failed, skipped or cancelled (ADR-0023) |
| `schedule.notification_raised` | 1 | `Scheduling::Dispatcher` | schedule_id, occurrence_id, recipient_principal_id, level, kind, message | Addressed to the schedule owner; also an audit event (ADR-0023) |
| `technology_radar.scan_recorded` | 1 | `TechnologyRadar::ScanRecorder` | scan_id, repository_key, status, dependencies_found, entries_recorded, errors_count, ring_counts | Counts only; may trigger event schedules (ADR-0023) |

## Audit actions (Governance::AuditEvent, not integration events)

`organization.blueprint_imported`, `workforce.role_catalog_applied`,
`workforce.initial_staffing_completed`, `identity.principal_created`,
`identity.session_started`, `identity.session_ended`, `identity.api_token_issued`,
`standards.registry_imported`, `schedule.created|paused|resumed|cancelled|completed`,
`schedule.occurrence_created|requested|claimed|retry_scheduled|succeeded|failed|skipped|cancelled`,
`schedule.notification_raised`, `technology_radar.source_authorized|source_retired|scan_recorded`.

## Planned (schemas to be added with their producers — none implemented yet)

No payload JSON Schemas exist yet for any event below; each schema is added in
the same change as its producer (enforced by `Aeos::Contracts.validate_event!`).

| Event | Milestone | Notes |
|---|---|---|
| `work_order.created`, `work_order.assigned`, `work_order.state_changed`, `work_order.blocked`, `work_order.accepted` | M3 | Work Order lifecycle transitions & runaway/budget state |
| `approval.requested`, `approval.resolved` | M3 | Independent review and human authorization gates |
| `agent_run.started`, `agent_run.completed`, `agent_run.failed`, `tool.invoked` | M3–M4 | `agent_run.completed` carries finalized `execution-metadata.v1` digest |
| `agent_run.impact_predicted` | M3 (ADR-0012) | Sealed prediction id + digest + control-plane `received_at` (trust anchor for "recorded before acting") |
| `context.packet_assembled`, `context.experience_skipped`, `context.checkpoint_compacted` | M3 / M5 (ADR-0013) | Packet digest, layer budget counts, `skip_experience` rationale, evidence links — never prompt bodies |
| `experience.episode_recorded` | M4 (ADR-0012) | Episode id, version, digest, `data_origin`, tenant scope |
| `agent.interaction_started`, `agent.interaction_completed` | M5–M7 | Structured handoffs and cross-agent/cross-company collaboration |
| `world.projection_updated`, `world.scene_layout_changed` | M7 (ADR-0014) | Server-owned Living World / Operations Network projection deltas derived strictly from authoritative execution and org events; never fabricated activity |
| `experience.lesson_status_changed` | M7 / M9 (ADR-0012) | Validation (`candidate → evaluated → verified`) in M7; promotion/monitoring/deprecation in M9 |
| `experience.relation_supported` | M8 (ADR-0012) | Causal relation backed by tool-produced strong evidence digest |
| `experience.distillation_completed`, `skill.promotion_proposed`, `skill.promoted` | M9 (ADR-0012, v3.0 §12) | VED L1–L3 distillation & registry-gated promotion (never automatic runtime updates) |
| `organization.capability_gap_detected`, `organization.change_proposed`, `organization.change_applied`, `organization.unit_retired` | M10 (v3.0 §14) | OCP lifecycle, anti-sprawl consolidation, history-preserving retirement |

Operational, context, world, and experience events carry identifiers, digests,
counts, and timestamps only — never prompt content, episode bodies, credentials,
or secrets. Experience and world contracts reuse the envelope's actor types
(`human | ai | service | system`) and carry nullable `company_id`/`agent_id`
uuids so events and documents reference the same ids. Envelope v1 needs no
change: the Work Order, AgentRun, episode, OCP, or scene projection is the event
`subject`.
