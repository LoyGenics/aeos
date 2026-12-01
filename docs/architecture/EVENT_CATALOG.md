# Event catalog

Envelope: `packages/contracts/schemas/events/envelope.v1.schema.json`.
Payload: `packages/contracts/schemas/events/<event_type>.v<n>.schema.json`.
Publishing an event without a payload schema raises (enforced by
`Aeos::Contracts.validate_event!`).

Consumers must be idempotent on `event_id`. Events never contain prompt
content, credentials or secrets.

Status on `codex/aeos-v5` (2026-12-01, plus ADR-0037): 32 payload schemas plus the envelope exist and
every one has a producer in `services/core-api/app` (checked by searching each
`event_type` string; producers below are the files that publish it). Events are
written to the transactional outbox. Consumers today: the Living World SSE stream
and projection builder (`World::ProjectionBuilder`, `world_streams_controller.rb`),
the Work Order trace and investigation (`OperationsNetwork::WorkOrderTrace`,
`Investigation`), and event-triggered schedules (`Scheduling`, which read the
outbox with a created-at cursor and are idempotent on the occurrence key
`event:<event id>`). `Governance::OutboxRelay` still has no caller outside tests.

## Implemented

| Event | v | Producer | Payload fields | Notes |
|---|---|---|---|---|
| `organization.blueprint_imported` | 1 | `Organizations::BlueprintImporter` | blueprint_import_id, blueprint_key, version, status, source_sha256, outcome, stats | One per import attempt, including `unchanged` |
| `standards.registry_imported` | 1 | `Standards::RegistryImporter` | registry_import_id, registry_version, digest, outcome, stats | One per snapshot import attempt, including `unchanged` |
| `work_order.created` | 1 | `WorkManagement::Lifecycle` | work_order_id, work_order_key, company_id, title, state, risk_classification, parent_work_order_id | |
| `work_order.assigned` | 1 | `WorkManagement::Lifecycle`, `WorkManagement::Assignments` | work_order_id, work_order_key, responsible_org_unit_id, responsible_agent_id | Assignment endpoint is ADR-0025 |
| `work_order.state_changed` | 1 | `WorkManagement::Lifecycle` | work_order_id, work_order_key, from_state, to_state, event, reason, reason_code (optional) | Every transition; `work_order.accepted` is this event with `to_state: accepted`. `reason_code: clarification_required` only on a block for clarification (ADR-0032) |
| `work_order.blocked` | 1 | `WorkManagement::Lifecycle` | work_order_id, work_order_key, reason, blocking_approval_id, reason_code (optional) | `reason_code: clarification_required`: the Work Order unblocks only to clarifying (ADR-0032) |
| `work_order.clarification_requested` | 1 | `WorkManagement::Clarifications` | clarification_id, work_order_id, work_order_key, sequence, blocking, asked_by_agent_run_id, asked_by_agent_id, analysis_digest | One per question recorded from a completed Business Analyst run's analysis; never the question text (ADR-0032) |
| `work_order.clarification_answered` | 1 | `WorkManagement::Clarifications` | clarification_id, supersedes_clarification_id, work_order_id, work_order_key, sequence, revision, blocking, answered_by_principal_id | One per answer revision by a person; never the answer text (ADR-0032) |
| `work_order.dependency_added` | 1 | `WorkManagement::Dependencies` | dependency_id, work_order_id, work_order_key, depends_on_work_order_id, depends_on_work_order_key, kind | `blocks` or `informs` (ADR-0025) |
| `work_order.dependency_retired` | 1 | `WorkManagement::Dependencies` | dependency_id, work_order_id, depends_on_work_order_id, reason | Edges are retired, never deleted |
| `approval.requested` | 1 | `Governance::ApprovalResolver` | approval_id, work_order_id, subject_type, subject_id, kind, independent_review_required | |
| `approval.resolved` | 1 | `Governance::ApprovalResolver` | approval_id, work_order_id, status, resolved_by_principal_id, resolution_note | Also published when a standing policy resolves (ADR-0018) |
| `agent_run.started` | 1 | `Execution::RunOrchestrator` | agent_run_id, work_order_id, agent_id, backend_key, governing_risk, standards_lock_digest, context_packet_digest | |
| `agent_run.impact_predicted` | 1 | `Execution::RunOrchestrator` | agent_run_id, prediction_id, digest, risk_level, recorded_at, received_at | `received_at` is the control-plane receipt (ADR-0012 trust anchor) |
| `agent_run.completed` | 1 | `Execution::RunOrchestrator` | agent_run_id, work_order_id, agent_id, status, execution_metadata_digest | Carries the finalized `execution-metadata.v1` digest |
| `agent_run.failed` | 1 | `Execution::RunOrchestrator` | agent_run_id, work_order_id, agent_id, failure_code, retryable | |
| `experience.episode_recorded` | 1 | `Experience::EpisodeRecorder` | episode_id, episode_version, work_order_id, digest, outcome_status, data_origin | |
| `organization.change_proposed` | 1 | `Evolution::ProposalManager` | proposal_id, proposal_key, proposal_type, company_id, capability_gap | |
| `organization.change_applied` | 1 | `Evolution::ProposalManager` (lifecycle), `Evolution::InterventionApplier` (structure) | proposal_id, proposal_key, proposal_type, state, change_event_count, application_id? | `application_id` set when interventions changed the organization (ADR-0024) |
| `organization.change_reverted` | 1 | `Evolution::InterventionApplier` | proposal_id, proposal_key, proposal_type, application_id, reverted_application_id, change_event_count | Prior structure restored with new rows; nothing deleted (ADR-0024) |
| `customer_request.received` | 1 | `CustomerIntake::Lifecycle` | customer_request_id, customer_request_key, company_id, requesting_company_id, priority | No requester contact details (ADR-0025) |
| `customer_request.state_changed` | 1 | `CustomerIntake::Lifecycle` | customer_request_id, customer_request_key, from_state, to_state, event, reason | |
| `customer_request.plan_submitted` | 1 | `CustomerIntake::Planning` | customer_request_id, customer_request_key, plan_id, version, item_count, digest, author_kind, trigger_work_order_id | |
| `customer_request.plan_decided` | 1 | `CustomerIntake::Planning` | customer_request_id, customer_request_key, plan_id, version, decision, work_order_ids, superseded_plan_id | |
| `schedule.occurrence_finished` | 1 | `Scheduling::Dispatcher` | schedule_id, occurrence_id, occurrence_key, trigger, status, attempts, work_order_id, radar_scan_id, reason | One per occurrence reaching succeeded, failed, skipped or cancelled (ADR-0023) |
| `schedule.notification_raised` | 1 | `Scheduling::Dispatcher` | schedule_id, occurrence_id, recipient_principal_id, level, kind, message | Addressed to the schedule owner; also an audit event (ADR-0023). Kind `company_budget_exhausted` (ADR-0037) when the company's monthly budget cannot cover a scheduled Work Order |
| `company_budget.changed` | 1 | `Finance::CompanyBudgets` | company_id, company_budget_id, monthly_limit_usd, previous_monthly_limit_usd, set_by_principal_id, reason | A person (human enterprise admin) appended a budget version; null clears the budget. Also an audit event (ADR-0037) |
| `budget_alert.raised` | 1 | `Finance::BudgetAlerts` | alert_id, kind, company_id, threshold_percent, period_start, limit_usd, observed_usd, company_budget_id, work_order_id, agent_run_id, schedule_id, message | Company 80%/100% thresholds, run over budget, schedule over or out of budget; once per dedupe key (ADR-0037) |
| `technology_radar.scan_recorded` | 1 | `TechnologyRadar::ScanRecorder` | scan_id, repository_key, status, dependencies_found, entries_recorded, errors_count, ring_counts | Counts only; may trigger event schedules (ADR-0023) |
| `agent_interaction.recorded` | 1 | `Execution::InteractionRecorder` | interaction_id, work_order_id, kind, source_agent_id, target_agent_id, source_agent_run_id, target_agent_run_id, artifact_digests, started_at, ended_at | `handoff` or `review`, reported by the workflow worker and bound to the source run's metadata digest (ADR-0026 amendment). Its event id is the interaction's `started_event_id` |
| `agent_skill.status_changed` | 1 | `Capabilities::SkillManager` | skill_id, agent_id, agent_handle, skill_key, origin, from_status, to_status, reason, profile_version, profile_digest | Every skill status change writes a new capability profile version (ADR-0029) |
| `capability_assessment.recorded` | 1 | `Capabilities::SkillManager` | assessment_id, skill_id, agent_id, skill_key, passed, case_count, passed_case_count, regression_count, transfer_id, digest | Recorded for passing and failing held-out assessments; counts only (ADR-0029) |
| `capability_package.exported` | 1 | `Capabilities::PackageBuilder` | package_record_id, package_id, digest, skill_id, skill_key, scope | Digest of the canonical package; never the package content (ADR-0029) |
| `capability_transfer.state_changed` | 1 | `Capabilities::Transfers`, `Capabilities::TransferMonitor` | transfer_id, package_digest, recipient_agent_id, recipient_skill_id, from_status, to_status, action, negative_transfer, quarantined; optional compatibility_class, quarantine_recommended (ADR-0034) | Import, recognition, rejection with negative transfer, quarantine and rollback (ADR-0029); `negative_transfer_detected` when the monitor flags regressions after recognition (status unchanged, ADR-0034) |

## Audit actions (Governance::AuditEvent, not integration events)

The append-only audit log records security-relevant actions with actor, subject,
correlation and request ids. Families written today (search `AuditEvent.record!` and
`audit!(` for the exact set): identity (principal, session, API token, access grant),
`organization.*` (blueprint import, proposal changes, applied and reverted
interventions, temporary-structure expiry), `workforce.*`, `standards.registry_imported`,
`work_order.*` (including `work_order.clarification_requested` and `work_order.clarification_answered`, ADR-0032), `approval.*`, `standing_approval_policy.*`, `agent_run.*`,
`execution_backend.registered`, `execution_request.*`, `experience.lesson_*`
(created, evaluated, transitioned, outcome recorded, contradiction resolved, and one
action per content change such as revise, promote and rollback), `customer_request.*`,
`schedule.*` (created, paused, resumed, cancelled, completed, `occurrence_*`,
notification, `operation_executed`), `technology_radar.*` (source authorized/retired,
scan recorded), `research.experiment_created`, `research.results_recorded`, `academy.briefs_built`,
`ai_connection.*` (created, updated, health changed, retired). Data rights (ADR-0040):
`work_order.data_classification_changed` (from, to, state, reason; `work_order.created` also
records `data_classification`), `experience.episode_reuse_consent_recorded` (granted, previous,
basis) and `experience.episode_retention_expired` (written by the retention sweep);
`capabilities.package_exported` lists the lessons withheld for data rights. These are audit
records only; no new integration event.

## Not implemented (no schema, no producer)

Each schema is added in the same change as its producer (enforced by
`Aeos::Contracts.validate_event!`). None of these exist on `codex/aeos-v5` (2026-12-01):

| Event | Gap | Notes |
|---|---|---|
| `tool.invoked` | C-20.1-02 | Tool use is recorded inside execution metadata and episodes, not as events |
| `agent.interaction_started`, `agent.interaction_completed` | C-20.1-02 | Interactions are recorded once, after the slice, as `agent_interaction.recorded` (see above); there is no separate start or completion event |
| `context.packet_assembled`, `context.experience_skipped`, `context.checkpoint_compacted` | C-20.1-02 | Packet digest and skip reason are stored on the run and in `execution-metadata.v1` instead |
| `world.projection_updated`, `world.scene_layout_changed` | — | The projection is computed per request; the SSE stream pushes the projection itself, not events |
| `experience.lesson_status_changed`, `experience.relation_supported`, `experience.distillation_completed`, `skill.promotion_proposed`, `skill.promoted` | ADR-0020 follow-up | Lesson changes are append-only lesson events and audit events, not outbox events |
| `organization.capability_gap_detected`, `organization.unit_retired` | — | Gaps are computed on request (ADR-0024); retirement is recorded as change events |

Operational, context, world, and experience events carry identifiers, digests,
counts, and timestamps only — never prompt content, episode bodies, credentials,
or secrets. Experience and world contracts reuse the envelope's actor types
(`human | ai | service | system`) and carry nullable `company_id`/`agent_id`
uuids so events and documents reference the same ids. Envelope v1 needs no
change: the Work Order, AgentRun, episode, OCP, or scene projection is the event
`subject`.
