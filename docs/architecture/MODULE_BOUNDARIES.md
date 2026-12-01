# Module boundaries and ownership

`services/core-api` is one deployable with namespaced bounded contexts.

| Context | Owns (tables) | Code | May depend on |
|---|---|---|---|
| Organizations | enterprises, companies, org_units, blueprint_imports, organization_change_events | `app/models/organizations/`, `app/policies/organizations/` | Workforce (positions as unit heads), Capabilities (ownership on import), Governance |
| Workforce | roles, positions, reporting_lines, agents, position_assignments | `app/models/workforce/`, `app/policies/workforce/` | Organizations (org units), Governance |
| Capabilities | capabilities, capability_ownerships (org-unit accountability); agent capability profiles (ADR-0029): agent_skills, agent_skill_events, capability_evidence, capability_assessments, capability_assessment_cases, agent_capability_profile_versions, capability_packages, capability_transfers | `app/models/capabilities/`, `app/policies/capabilities/`, `lib/aeos/capability_gates.rb` | Organizations (org units), Governance; agent skills read Workforce (agents, assignments), Academy (practice assignments), Work Management (Work Orders, transitions), Execution (runs), Experience (episodes, lesson versions), Finance (usage) and Standards (registry skills) as evidence |
| Identity & Access | principals, identity_sessions, api_tokens, access_grants | `app/models/identity/`, `app/policies/visibility.rb` | Organizations (enterprise, company scope), Workforce (AI principal → agent), Governance |
| Standards | registry_imports, registry_items, registry_item_versions | `app/models/standards/`, `app/policies/standards/`, `lib/aeos/canonical_json.rb` | Governance |
| Work Management | work_orders, work_order_transitions, work_order_dependencies | `app/models/work_management/`, `app/policies/work_management/` | Organizations, Workforce, Governance; reads Capabilities, Execution (allocation workload) |
| Customer Intake | customer_requests, customer_request_plans, customer_request_events | `app/models/customer_intake/`, `app/policies/customer_intake/` | Organizations, Identity, Capabilities, Work Management (via `CustomerIntake::Planning` / `Delivery`), Governance; reads Execution for blockers ([ADR-0025](../adr/0025-enterprise-operations-lifecycle.md)) |
| Execution | execution_backends, agent_runs, agent_interactions, execution_requests, ai_connections (ADR-0022) | `app/models/execution/`, `app/policies/execution/` | Work Management, Organizations, Workforce, Capabilities, Experience, Finance, Governance |
| Finance | usage_events, company_budgets, budget_alerts (ADR-0037) | `app/models/finance/`, `app/policies/finance/` | Organizations, Workforce, Work Management, Execution, Scheduling (schedule budgets for alerts), Governance |
| Experience | impact_predictions, experience_episodes, experience_lessons, experience_lesson_versions, experience_lesson_sources, experience_lesson_evaluations, experience_lesson_evaluation_cases, experience_lesson_events, experience_lesson_outcomes, experience_lesson_contradictions | `app/models/experience/`, `app/policies/experience/`, `lib/aeos/experience_invariants.rb`, `lib/aeos/lesson_gates.rb` | Organizations, Work Management, Execution, Finance (learning cost), Standards (registry refs), Governance (audit log) |
| Finance | usage_events | `app/models/finance/`, `app/policies/finance/` | Organizations, Workforce, Work Management, Execution |
| Experience | impact_predictions, experience_episodes, experience_episode_rights (ADR-0040), experience_lessons, experience_lesson_versions, experience_lesson_sources, experience_lesson_evaluations, experience_lesson_evaluation_cases, experience_lesson_events, experience_lesson_outcomes, experience_lesson_contradictions | `app/models/experience/`, `app/policies/experience/`, `lib/aeos/experience_invariants.rb`, `lib/aeos/lesson_gates.rb` | Organizations, Work Management, Execution, Finance (learning cost), Standards (registry refs), Governance (audit log) |
| Evolution | organization_change_proposals, organization_change_applications | `app/models/evolution/`, `app/policies/evolution/` | Organizations, Workforce, Capabilities, Work Management (via `InterventionApplier`), Governance; reads Execution and Experience for gap detection |
| Research | research_experiments (manifest and write-once, validated result) | `app/models/research/`, `app/policies/research/` | Organizations, Governance |
| Scheduling | schedules, schedule_occurrences | `app/models/scheduling/`, `app/policies/scheduling/` | Organizations, Identity (owner re-authorization), Work Management (via `Dispatcher`), Technology Radar (scan link), Finance (company budget check, schedule budget alerts; ADR-0037), Governance (reads the outbox for event triggers) |
| Technology Radar | radar_sources, radar_scans, radar_entries, radar_advisories (ADR-0028) | `app/models/technology_radar/`, `app/policies/technology_radar/` | Organizations, Scheduling (completes the occurrence of a scheduled scan), Governance; reads Standards (governance relevance); triggers an Academy rebuild after a recorded scan |
| Academy | academy_briefs, academy_practice_assignments (ADR-0028) | `app/models/academy/`, `app/policies/academy/` | Governance; reads Technology Radar, Experience (lessons at verified or above), Standards, Workforce, Capabilities and Evolution (capability gaps for study queues); creates practice drafts through Work Management |
| World | — (read-only projection over Organizations, Workforce, Execution, Work Management) | `app/models/world/`, `app/policies/world_policy.rb` | Organizations, Workforce, Execution, Work Management |
| Operations Network | — (read-only graphs, traces, investigations and organization history, ADR-0026) | `app/models/operations_network/`, `app/policies/operations_network_policy.rb` | Organizations, Workforce, Work Management, Execution, Experience, Evolution (read), Governance (outbox read) |
| Action Items | — (read-only aggregation of pending human actions for one principal: approvals, acceptances, lesson verification and review, skill and transfer assessments, practice decisions, blocked backends) | `app/models/action_items/`, `app/policies/action_item_policy.rb` | reads Governance, Work Management, Experience, Capabilities, Academy and Execution through their policy scopes; eligibility from their policies and gates (`WorkManagement::Lifecycle.author_principal_ids_by_work_order`, `Experience::Lesson.content_author_principal_ids_for`, `Capabilities::SkillFacts.excluded_principal_ids`); writes nothing. New kinds are providers in `ActionItems::Catalog::PROVIDERS` |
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
     by organization change; run by an enterprise admin's schedule through
     `POST /api/v1/schedule_occurrences/:id/operation` (ADR-0024 amendment) or by hand
     with `bin/rails aeos:evolution:expire_temporary`.
   - `Experience::LessonReviewSweeper` — marks lessons past their review date `stale`
     through `Experience::LessonManager`; `Scheduling::Dispatcher` runs it in the same
     daily expiry operation (result key `lessons_marked_stale`), or by hand with
     `bin/rails aeos:experience:mark_stale_lessons` (ADR-0031).
   - `Experience::RetentionSweeper` — records retention expiry of episodes on
     `experience_episode_rights` and asks `Academy::BriefBuilder.retire_lesson_topics!` to retire
     the current briefs of lessons relying only on expired episodes; run in the same daily expiry
     operation (result keys `episodes_marked_expired`, `lesson_briefs_retired`) or with
     `bin/rails aeos:experience:mark_expired_episodes` (ADR-0040).
   - `Experience::EpisodeRightsRecorder` — records a person's reuse-consent decision on
     `experience_episode_rights`; episodes themselves stay immutable (ADR-0040).
   - `WorkManagement::DataClassificationChange` — changes a Work Order's data classification
     for a person before execution is approved, with an audit event (ADR-0040).
   - `Experience::LessonManager` — creates, revises, evaluates, transitions, promotes,
     rolls back and monitors lessons; reads episodes, runs, usage, the audit log and
     released registry versions as facts (`Experience::LessonEvidence`) and writes only
     Experience tables (ADR-0020).
   - `Research::ResultRecorder` — validates and stores a sealed `experiment-result.v1`
     against its experiment's manifest; write-once (ADR-0027).
   - `Scheduling::Dispatcher` — creates the Work Order of a scheduled
     occurrence through `WorkManagement::Lifecycle` (requested by the schedule
     owner; approval still required) and completes occurrences (ADR-0023).
   - `TechnologyRadar::ScanRecorder` — records a scan and completes the
     schedule occurrence that asked for it, in one transaction (ADR-0023);
     after the scan commits it asks `Academy::BriefBuilder` to rebuild the
     company's briefs (ADR-0028).
   - `Academy::BriefBuilder` writes only Academy tables; it reads radar entries,
     advisories and lessons and never changes them (ADR-0028).
   - `Academy::PracticeAssignments` pins a fresh brief and an eligible learner to a
     draft Work Order through `WorkManagement::Lifecycle` (ADR-0028 amendment).
   - `Workforce::PerformanceReport` is read-only over Execution, Experience,
     Finance and Work Management (verified contributions, ADR-0024).
   - `Capabilities::SkillManager`, `Capabilities::PackageBuilder` and
     `Capabilities::Transfers` write only the agent capability tables (skills, their
     events, evidence, assessments and cases, profile versions, packages, transfers);
     they read practice assignments, Work Orders, runs, episodes, lesson versions,
     usage and registry versions as facts (`Capabilities::SkillFacts`) and never change
     them (ADR-0029). Org-unit capabilities and ownerships are untouched.
   - `Capabilities::TransferMonitor` (ADR-0034) reads capability evidence, Experience lesson
     outcomes and episodes as facts and writes only capability tables (suspends a recipient
     skill, records the finding). It runs in the transaction that records outcome evidence
     (`SkillManager`) or a lesson outcome (the lesson outcome endpoint calls it after
     `Experience::LessonManager.record_outcome!`; Experience itself never calls Capabilities).
   - `Finance::CompanyBudgets` writes company budget versions (append-only) and, called
     by `Execution::ExecutionRequests.request!` inside its transaction, locks the
     company row (`FOR NO KEY UPDATE`) to reserve a Work Order's USD limit against the
     monthly budget; the commitment is stored on the execution request by Execution.
     `Finance::BudgetAlerts` writes only budget_alerts (plus their outbox event); it is
     called after a run's usage commits (`Execution::RunOrchestrator`) and when the
     scheduler skips an occurrence for its schedule budget (`Scheduling::Dispatcher`),
     and reads runs, Work Orders and schedule occurrences as facts (ADR-0037).
   - `Evolution::SprawlReport` / `SprawlDetector` are read-only over Organizations,
     Workforce, Capabilities (agent skills) and Execution (runs); port of
     `@aeos/intelligence` `detectSprawl` (ADR-0037).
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

Contexts not created: Knowledge Registry and Federation (no feature needs them yet;
Federation is deferred by the Constitution until measurements exist). Delivery and
customer acceptance of requests live in Customer Intake (ADR-0025). Every other context
named in the Constitution exists as a namespace above.

Experience is a logical bounded context, not a service: persistence, authorization,
lifecycle and the lesson evidence gates in core-api (`Experience::`); capture of
predictions, actions, evidence and usage in the runner / agent runtime, which submits
records through the API. The worker selects verified lessons for a run itself (ADR-0019)
and posts outcomes; it never transitions a lesson. Lessons reach agents as rules or skills
only via the standards registry (ADR-0011 path) once promoted; before that, verified
lessons reach agents only as `data_only` experience. Organizational Evolution may read
verified experience but never writes it.

Shared invariants: the contract-level checker for experience documents
(`checkPrediction`, `checkExecutionMetadata`, `checkEpisode`) and the canonical
JSON implementation live in `@aeos/contracts` (`packages/contracts/src/`), which
depends on nothing else in the repo; `@aeos/standards` imports them (no package
cycle). core-api has a Ruby port (`Aeos::ExperienceInvariants`) held to the same
violation fixtures. The lesson gates exist twice, in Ruby (`Aeos::LessonGates`) and
TypeScript (`@aeos/intelligence`), held to the shared vectors in
`packages/contracts/test-vectors/lesson-gates.json`; the worker's lesson requests are
replayed against core-api from `workflow-worker-lesson-requests.json`. Consequence chains
(ADR-0031: link validation by epistemic status, claim conflicts, applicability evaluation,
outcome association, lesson review decision) live in `@aeos/contracts`
(`src/consequence.ts`) with the Ruby port `Aeos::ConsequenceChains`, held to
`test-vectors/consequence-chains.json`; `@aeos/execution` produces chains
(`consequence.ts`: static dependency scan, single-file patch reversal through the command
sandbox) and never writes core-api tables.

`services/workflow-worker` (`@aeos/workflow-worker`, ADR-0016) owns no tables. It
runs Temporal workflows and activities that drive execution through
`@aeos/execution` and `@aeos/context-intelligence`, and changes control-plane state
only through the core-api HTTP API with a `service` principal token
(company_manager grants). Workflow history is execution evidence; core-api remains
the system of record for Work Orders, runs and episodes. It also runs the
schedule claimer (`scheduler.ts`), Technology Radar scans (`radar/`), the execution
request dispatcher and per-run heartbeats; none of these write core-api tables
directly.

`packages/research` (`@aeos/research`, ADR-0027) owns no tables. It runs the AEOS-CEB
harness through `@aeos/execution` against datasets in `packages/research/datasets`, and
its results are validated and stored by core-api (`Research::ResultRecorder`). Research
episodes and lessons are never written to production experience tables.
