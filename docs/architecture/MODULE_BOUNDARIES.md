# Module boundaries and ownership

`services/core-api` is one deployable with namespaced bounded contexts.

| Context | Owns (tables) | Code | May depend on |
|---|---|---|---|
| Organizations | enterprises, companies, org_units, blueprint_imports, organization_change_events | `app/models/organizations/`, `app/policies/organizations/` | Workforce (positions as unit heads), Capabilities (ownership on import), Governance |
| Workforce | roles, positions, reporting_lines, agents, position_assignments | `app/models/workforce/`, `app/policies/workforce/` | Organizations (org units), Governance |
| Capabilities | capabilities, capability_ownerships | `app/models/capabilities/`, `app/policies/capabilities/` | Organizations (org units) |
| Identity & Access | principals, identity_sessions, api_tokens, access_grants | `app/models/identity/`, `app/policies/visibility.rb` | Organizations (enterprise, company scope), Workforce (AI principal → agent), Governance |
| Standards | registry_imports, registry_items, registry_item_versions | `app/models/standards/`, `app/policies/standards/`, `lib/aeos/canonical_json.rb` | Governance |
| Work Management | work_orders, work_order_transitions, work_order_dependencies | `app/models/work_management/`, `app/policies/work_management/` | Organizations, Workforce, Governance; reads Capabilities, Execution (allocation workload) |
| Customer Intake | customer_requests, customer_request_plans, customer_request_events | `app/models/customer_intake/`, `app/policies/customer_intake/` | Organizations, Identity, Capabilities, Work Management (via `CustomerIntake::Planning` / `Delivery`), Governance; reads Execution for blockers ([ADR-0025](../adr/0025-enterprise-operations-lifecycle.md)) |
| Execution | execution_backends, agent_runs, agent_interactions, execution_requests, ai_connections (ADR-0022) | `app/models/execution/`, `app/policies/execution/` | Work Management, Organizations, Workforce, Capabilities, Experience, Finance, Governance |
| Finance | usage_events | `app/models/finance/`, `app/policies/finance/` | Organizations, Workforce, Work Management, Execution |
| Experience | impact_predictions, experience_episodes, experience_lessons | `app/models/experience/`, `app/policies/experience/`, `lib/aeos/experience_invariants.rb` | Organizations, Work Management, Execution, Governance |
| Evolution | organization_change_proposals, organization_change_applications | `app/models/evolution/`, `app/policies/evolution/` | Organizations, Workforce, Capabilities, Work Management (via `InterventionApplier`), Governance; reads Execution and Experience for gap detection |
| Research | research_experiments | `app/models/research/`, `app/policies/research/` | Organizations, Governance |
| Scheduling | schedules, schedule_occurrences | `app/models/scheduling/`, `app/policies/scheduling/` | Organizations, Identity (owner re-authorization), Work Management (via `Dispatcher`), Technology Radar (scan link), Governance (reads the outbox for event triggers) |
| Technology Radar | radar_sources, radar_scans, radar_entries, radar_advisories (ADR-0028) | `app/models/technology_radar/`, `app/policies/technology_radar/` | Organizations, Scheduling (completes the occurrence of a scheduled scan), Governance; reads Standards (governance relevance); triggers an Academy rebuild after a recorded scan |
| Academy | academy_briefs (ADR-0028) | `app/models/academy/`, `app/policies/academy/` | Governance; reads Technology Radar, Experience (lessons at verified or above), Standards, Workforce, Capabilities and Evolution (capability gaps for study queues) |
| World | — (read-only projection over Organizations, Workforce, Execution, Work Management) | `app/models/world/`, `app/policies/world_policy.rb` | Organizations, Workforce, Execution, Work Management |
| Operations Network | — (read-only graphs, traces, investigations and organization history, ADR-0026) | `app/models/operations_network/`, `app/policies/operations_network_policy.rb` | Organizations, Workforce, Work Management, Execution, Experience, Evolution (read), Governance (outbox read) |
| Governance | audit_events, outbox_events, approvals, standing_approval_policies | `app/models/governance/`, `app/policies/governance/`, `lib/aeos/contracts.rb` | none (leaf; everyone may record audit events / publish) |
| API v1 (delivery) | — | `app/controllers/api/v1/`, `app/serializers/api/v1/` | all contexts, read-only through models/policies |

Rules
1. A context writes only its own tables, except through a documented
   application service. Current cross-context writers:
   - `Organizations::BlueprintImporter` — writes Workforce roles/positions/
     reporting lines and Capabilities ownerships as part of applying a blueprint;
     ends assignments of retired positions. It never creates agents.
   - `Workforce::InitialStaffing` — writes agents and assignments only.
   - `Standards::RegistryImporter` — writes only Standards tables; its input is
     the committed snapshot, never user requests.
   - `Identity::ServiceProvisioner` — creates/rotates service principals, their
     company-scoped grants and API tokens (operator task only).
   - `Execution::BackendRegistrar` — upserts execution backend descriptors
     (operator task only).
   - `Evolution::InterventionApplier` — applies/reverts an authorized
     Organization Change Proposal (ADR-0024): companies and org units, roles,
     positions, reporting lines, agents and assignments, capability ownership,
     and the responsible unit of open Work Orders. Never deletes rows.
   - `CustomerIntake::Planning` / `CustomerIntake::Delivery` — create the parent
     and child Work Orders of an approved plan, cancel dropped unstarted
     children, add and retire their dependency edges, and deliver accepted Work
     Orders, always through `WorkManagement::Lifecycle` and
     `WorkManagement::Dependencies` with the deciding person as actor (ADR-0025).
   - `Evolution::ExpirySweeper` — retires expired temporary structure created
     by organization change (operator task).
   - `Scheduling::Dispatcher` — creates the Work Order of a scheduled
     occurrence through `WorkManagement::Lifecycle` (requested by the schedule
     owner; approval still required) and completes occurrences (ADR-0023).
   - `TechnologyRadar::ScanRecorder` — records a scan and completes the
     schedule occurrence that asked for it, in one transaction (ADR-0023);
     after the scan commits it asks `Academy::BriefBuilder` to rebuild the
     company's briefs (ADR-0028).
   - `Academy::BriefBuilder` writes only Academy tables; it reads radar entries,
     advisories and lessons and never changes them (ADR-0028).
   - `Workforce::PerformanceReport` is read-only over Execution, Experience,
     Finance and Work Management (verified contributions, ADR-0024).
2. Controllers never contain business rules; they authorize, call models/
   services, and serialize.
3. Serializers only read preloaded associations; N+1 risks are handled in controllers.
4. Every integration event goes through `Governance::Events.publish!`
   (schema-validated); every security-relevant action records a
   `Governance::AuditEvent`.
5. No circular *write* dependencies between contexts. Static enforcement
   (Packwerk) is deferred until violations are plausible — reviewers check rule 1.

Outside core-api, `packages/standards` (`@aeos/standards`) owns registry
loading, repository detection, resolution, compilation, golden paths and skill
evaluators. It reads `governance/`, `skills/` and `packages/contracts`, and
writes only `governance/registry.snapshot.json` (in this repo) or compiled files
inside a target project. core-api never re-implements resolution; it imports
the snapshot.

Planned contexts (not yet created): Work Management, Finance & Metering,
Knowledge Registry, Federation, Delivery & Acceptance (delivery and customer
acceptance of requests currently live in Customer Intake, ADR-0025),
Organizational Evolution, **Experience** (CEE + VED, [ADR-0012](../adr/0012-continual-experiential-intelligence.md)).
They will follow the same layout.

Experience is a logical bounded context, not a service: persistence,
authorization, lifecycle and retrieval in core-api (`Experience::`, from
Milestone 3–4); capture of predictions, actions, evidence and usage in the
runner / agent runtime, which submits records through the API. Lessons reach
agents as rules or skills only via the standards registry (ADR-0011 path);
Organizational Evolution may read verified experience but never writes it.

Shared invariants: the contract-level checker for experience documents
(`checkPrediction`, `checkExecutionMetadata`, `checkEpisode`) and the canonical
JSON implementation live in `@aeos/contracts` (`packages/contracts/src/`), which
depends on nothing else in the repo; `@aeos/standards` imports them (no package
cycle). core-api gets a Ruby port in Milestone 3, held to the same violation
fixtures.

`services/workflow-worker` (`@aeos/workflow-worker`, ADR-0016) owns no tables. It
runs Temporal workflows and activities that drive execution through
`@aeos/execution` and `@aeos/context-intelligence`, and changes control-plane state
only through the core-api HTTP API with a `service` principal token
(company_manager grants). Workflow history is execution evidence; core-api remains
the system of record for Work Orders, runs and episodes.
