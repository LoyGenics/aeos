# Requirement traceability matrix

Baseline: commit `320dfcb` (branch point of this worktree). Scope: every concrete requirement or acceptance criterion in `docs/PROJECT_CONSTITUTION.md` (v3.0), `docs/requirements/architecture-amendment-v1.3.md` and `docs/requirements/master-implementation-prompt.md` (v1.0). Requirements are paraphrased, never quoted; the requirement texts themselves are verbatim and must not be edited. Companion file: [GAP_REGISTER.md](GAP_REGISTER.md).

## How this was produced

- Status is derived from reading the code and tests, not from documentation. `docs/IMPLEMENTATION_STATUS.md` is cited only where code confirms it.
- **No test suite was re-run** for this document: the worktree has no `node_modules` and no database. "Evidence" means the code path and the test that exercises it exist; pass/fail results quoted in `docs/IMPLEMENTATION_STATUS.md` are unverified here.
- Line numbers refer to the 320dfcb tree and will drift. Paths are relative to the repository root.
- Where a requirement is only partly met, the row is split or the weakest part decides the status; the Notes column says what is missing.

## Status definitions

| Status | Meaning |
|---|---|
| `NOT_STARTED` | No code, schema or document implements it. |
| `CONTRACT_ONLY` | A schema, column, endpoint or type exists without working behaviour behind it. |
| `IMPLEMENTED` | Code plus unit tests exist but it is not wired into the operational workflow (nothing at runtime calls it, or the runtime path bypasses it). |
| `INTEGRATED` | Wired into the real workflow (worker, API, UI or CI) and exercised by that path. |
| `END_TO_END_VERIFIED` | An automated test crosses the real integration boundaries the requirement involves. For core-api-only requirements this means an HTTP-level integration test through policy, database and outbox; for cross-service requirements it means a test across the real services (the Temporal workflow test uses a real Temporal server but a fake core-api and fake CLI, so it does not qualify on its own). |
| `LIVE_VERIFIED` | A recorded real run exists (`docs/IMPLEMENTATION_STATUS.md` WO-0001/WO-0002 and the medium-risk smoke test) and the code path it relies on is confirmed here. The run records themselves are not in this repository. |
| `BLOCKED_EXTERNAL` | Cannot proceed without something outside the repository (an artifact, credential or decision from the owner or a provider). |
| `DEFERRED_BY_CONSTITUTION` | The Constitution or `docs/ROADMAP.md` explicitly gates it on later evidence (Milestone 12 items, "when justified" technology). |

Documentation and process requirements use the same scale: `INTEGRATED` means the artifact exists and is referenced from `AGENTS.md`, CI or the status file.

ID scheme: `C-<constitution section>-<n>`, `A-<amendment section>-<n>`, `M-<master prompt part.section>-<n>`. Amendment and master-prompt rows appear only where the requirement is not already covered by a Constitution row.

## Summary

| Status | Rows |
|---|---|
| `NOT_STARTED` | 64 |
| `CONTRACT_ONLY` | 18 |
| `IMPLEMENTED` | 50 |
| `INTEGRATED` | 69 |
| `END_TO_END_VERIFIED` | 41 |
| `LIVE_VERIFIED` | 12 |
| `BLOCKED_EXTERNAL` | 1 |
| `DEFERRED_BY_CONSTITUTION` | 9 |
| **Total** | **264** |

Rows below `INTEGRATED` (all listed in GAP_REGISTER.md): 142.

## Constitution 1 - Repository, constitution and documentation

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-1.2-01 | Constitution stored verbatim as a versioned project document | `INTEGRATED` | docs/PROJECT_CONSTITUTION.md:1-10; AGENTS.md:6-9 | Header records source and no-edit rule. |
| C-1.2-02 | Concise root agent instructions with invariants, commands, navigation | `INTEGRATED` | AGENTS.md (56 lines); CLAUDE.md:1; .github/workflows/ci.yml:79 (compiled instructions up to date) |  |
| C-1.2-03 | Living documentation synchronized with implementation (status, architecture, event catalog, threat model, asset pipeline, org evolution) | `IMPLEMENTED` | docs/IMPLEMENTATION_STATUS.md (current); stale: README.md:7-12, docs/architecture/EVENT_CATALOG.md:12-27, DOMAIN_MODEL.md:56, EXECUTION_CONTRACTS.md:54, OVERVIEW.md:44-48, MODULE_BOUNDARIES.md:51, CONSTITUTION_V3_GAP_ANALYSIS.md:18,105-109, docs/security/THREAT_MODEL.md | No asset-pipeline or organizational-evolution design doc exists. See GAP_REGISTER section on inaccurate claims. |
| C-1.3-01 | Significant exceptions and interpretations recorded in ADRs | `INTEGRATED` | docs/DECISIONS.md; docs/adr/0001-0018 | ADR-0010 still `Proposed` although its adapters are built (docs/DECISIONS.md:14). |

## Constitution 2 - Principles

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-2.1-01 | Agents may grow capabilities beyond their initial stack via discovery, practice, evaluation, versioned promotion, monitoring | `NOT_STARTED` | No agent-skill or capability-evidence table in services/core-api/db/schema.rb; skills exist only as registry items | Registry skills (3 candidates) are organization-wide, not per-agent evidence. |
| C-2.4-01 | Never invent usage, cost, results; distinguish actual, estimated, allocated, unknown | `INTEGRATED` | services/core-api/db/schema.rb:652-653 (usage_events check constraints); packages/execution/src/claudeCode.ts:214-262; services/core-api/test/models/execution/run_orchestrator_and_experience_test.rb:74 | CLI token counts recorded `actual`, CLI dollar cost `estimated`. |

## Constitution 3 - Enterprise organization

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-3.1-01 | Hierarchy: holding, subsidiaries, CEOs, departments, AI employees, agent execution instances | `END_TO_END_VERIFIED` | services/core-api/test/models/organizations/blueprint_importer_test.rb:149-150; services/core-api/test/integration/api/organization_test.rb:11-60 | Execution instances are agent_runs. |
| C-3.1-02 | Each subsidiary has its own CEO | `END_TO_END_VERIFIED` | services/core-api/test/integration/api/organization_test.rb:32 |  |
| C-3.2-01 | 12 initial subsidiaries, 7 executive domains, 23 offices, 109 departments imported, not hardcoded in UI | `END_TO_END_VERIFIED` | services/core-api/test/models/organizations/blueprint_importer_test.rb:149-150; organization/blueprints/aeos-org-blueprint.v0.3.0.yaml | Blueprint status is `derived` (ADR-0006). |
| C-3.2-02 | Import the canonical ai_enterprise_org_blueprint_v0_3.json if available; never invent departments | `BLOCKED_EXTERNAL` | docs/adr/0006-organization-blueprint-import.md:8-20 | Canonical file never supplied; blueprint derived from demo bundle structure only. |
| C-3.3-01 | Reporting lines, position assignment, capability ownership modelled separately | `END_TO_END_VERIFIED` | services/core-api/db/schema.rb:194,457,559; services/core-api/test/integration/api/organization_test.rb:65-124 |  |
| C-3.3-02 | Project assignments, temporary teams, partnerships, resource ownership, approval-authority relations | `NOT_STARTED` | No tables in services/core-api/db/schema.rb; approval authority exists only as 4 access_grants roles (identity/access_grant.rb:11) |  |
| C-3.3-03 | Reporting relationships never grant unrestricted data access | `END_TO_END_VERIFIED` | services/core-api/test/integration/api/authorization_test.rb:11,56; services/core-api/app/policies/visibility.rb |  |
| C-3.4-01 | Professional role catalogue, critical roles, coverage gaps reported | `END_TO_END_VERIFIED` | organization/roles/role-catalog.v1.yaml; services/core-api/test/models/workforce/staffing_and_roles_test.rb:59-63; test/integration/api/organization_test.rb:111 | Catalogue has 19 roles; `technical-lead` and `agent-learning-specialist` have no staffed agent. No Project Manager, System Architect, Software Engineer, Mobile Engineer, UX/UI Designer or Workforce Planner role keys. |
| C-3.4-02 | BA clarifies and defines acceptance criteria; Architect designs; Engineer implements; QA verifies independently | `LIVE_VERIFIED` | packages/execution/src/claudeAgents.ts:288,413; packages/execution/test/pipeline.test.ts:282,387; docs/IMPLEMENTATION_STATUS.md (WO-0001/WO-0002) | BA and Architect are single read-only structured calls; QA is a deterministic runner, not an agent reviewer. |

## Constitution 4 - AI employee lifecycle

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-4.1-01 | Persistent agent identity separate from runtime Agent Run | `END_TO_END_VERIFIED` | services/core-api/db/schema.rb:49,82; services/core-api/test/models/workforce/staffing_and_roles_test.rb:9; test/integration/api/organization_test.rb:97 |  |
| C-4.1-02 | Identity carries skills, verified experience, performance history, career history | `NOT_STARTED` | services/core-api/app/models/workforce/agent.rb has no such associations; agent activity is a latest-run snapshot (app/serializers/api/v1/workforce_serializer.rb:33-54) |  |
| C-4.1-03 | Idle employees do not consume tokens | `INTEGRATED` | services/core-api/app/models/execution/run_orchestrator.rb:41-63 (runs created only per execution); README.md:21-22 |  |
| C-4.2-01 | Training requests, mentorship, specialization, promotion on verified performance, retirement | `NOT_STARTED` | Only temporal position reassignment: services/core-api/test/models/workforce/staffing_and_roles_test.rb:23 |  |
| C-4.3-01 | Track accepted-task rate, quality, rework, regression, reliability, cost efficiency, learning transfer per agent | `NOT_STARTED` | services/core-api/app/serializers/api/v1/workforce_serializer.rb:33-54 (latest run only); packages/intelligence/src/researchLab.ts:453 (not per agent) |  |
| C-4.3-02 | Recognition without perverse incentives; no cross-profession single score | `NOT_STARTED` | No awards or ranking code | Nothing to violate yet. |

## Constitution 5 - Software architecture

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-5.1-01 | Modular control plane, separate execution plane, no backend per subsidiary or per agent | `INTEGRATED` | services/core-api; services/workflow-worker; docs/adr/0002-modular-monolith-control-plane.md |  |
| C-5.2-01 | Human Manager UI in React + TypeScript | `INTEGRATED` | apps/manager-web/package.json; apps/manager-web/src/__tests__/*.test.tsx (jsdom component tests only, no browser tests) |  |
| C-5.2-02 | Operations Network on React Flow + ELK.js | `NOT_STARTED` | apps/manager-web/package.json has neither; custom DOM lanes at apps/manager-web/src/features/world/OperationsNetworkView.tsx:65 | Preferred stack, not mandatory; ADR-0008 still says planned. |
| C-5.2-03 | Evaluate PixiJS for the Living World | `INTEGRATED` | docs/adr/0015-living-world-sse-stream-and-route-splitting.md:74-98 | Decision: DOM/SVG, PixiJS not adopted; measurements not reproducible from repo. |
| C-5.2-04 | Evaluate sprite systems and Rive for character animation | `NOT_STARTED` | No Rive/sprite evaluation in ADR-0014/0015; characters are static JPG portraits (design/assets/concept-a) |  |
| C-5.2-05 | Rails control plane on PostgreSQL | `END_TO_END_VERIFIED` | services/core-api/db/schema.rb; services/core-api/test (166 runs per IMPLEMENTATION_STATUS, not re-run here) |  |
| C-5.2-06 | pgvector when justified | `DEFERRED_BY_CONSTITUTION` | docs/PROJECT_CONSTITUTION.md section 5.7 | Nothing introduced; no measured need. |
| C-5.2-07 | Temporal for durable workflows | `INTEGRATED` | services/workflow-worker/src/workflows.ts:27-40; services/workflow-worker/test/workflow.e2e.test.ts:57,79; .github/workflows/ci.yml:135 | e2e uses a real Temporal dev server but a fake core-api and fake CLI. |
| C-5.2-08 | TypeScript agent runtime | `INTEGRATED` | packages/execution/src/runner.ts:362 |  |
| C-5.2-09 | Python (research/ML) and Rust (specialized) workers | `NOT_STARTED` | No workers/ directory; Python/Rust appear only as detection and proposed standards (packages/standards/test/detect.test.ts) |  |
| C-5.2-10 | S3-compatible artifact storage | `NOT_STARTED` | No object-store code; artifacts are jsonb plus git refs refs/aeos/runs/<run id> (packages/execution/test/workspace.test.ts:106) |  |
| C-5.2-11 | OpenTelemetry telemetry | `NOT_STARTED` | No OpenTelemetry dependency in any package manifest or Gemfile |  |
| C-5.2-12 | OpenAPI and versioned JSON Schema contracts with enforced conformance | `END_TO_END_VERIFIED` | packages/contracts/openapi/core-api.v1.yaml; services/core-api/test/integration/api/contract_coverage_test.rb:22-35; .github/workflows/ci.yml:93 |  |
| C-5.2-13 | Docker Compose local development | `INTEGRATED` | docker-compose.yml (postgres; temporal profile at :32) | Native PostgreSQL used locally. |
| C-5.3-01 | Bounded contexts: Identity, Organizations, Workforce, Capabilities, Work Management, Governance, Finance, Standards, Experience, Evolution | `INTEGRATED` | services/core-api/app/models/{identity,organizations,workforce,capabilities,work_management,governance,finance,standards,experience,evolution} |  |
| C-5.3-02 | Contexts Customer Intake, Knowledge Registry, Federation, Delivery and Acceptance | `NOT_STARTED` | No namespaces under services/core-api/app/models; acceptance is a lifecycle transition only (work_management/lifecycle.rb:265) |  |
| C-5.3-03 | Control plane owns state; no long model runs inside HTTP handlers | `INTEGRATED` | services/workflow-worker/src/workflows.ts:27-40; services/core-api/app/models/execution/run_orchestrator.rb (records only) |  |
| C-5.4-01 | Dependency management between Work Orders/tasks | `CONTRACT_ONLY` | services/core-api/db/schema.rb:695 (work_orders.dependencies jsonb); no reader in work_management/lifecycle.rb; no task tables |  |
| C-5.4-02 | Runner registration and capability advertisement | `INTEGRATED` | services/core-api/app/models/execution/backend_registrar.rb:5; services/core-api/test/models/execution/backend_registrar_test.rb:9-37; services/workflow-worker/src/cli.ts (probe-backends) | Registration is operator-driven (probe file plus rake task); there is no Runner entity or runner heartbeat. |
| C-5.4-03 | Tool authorization enforced outside the model | `INTEGRATED` | packages/execution/src/claudeCode.ts:104-150; packages/execution/test/claudeCode.test.ts:96 | `shell` maps to unrestricted `Bash` (claudeCode.ts:41); `network_egress: 'denied'` (pipeline.ts:470) only removes WebFetch/WebSearch (claudeCode.ts:45), not network from Bash. |
| C-5.4-04 | Workspace isolation: per-run worktree, one writer | `LIVE_VERIFIED` | packages/execution/src/workspace.ts:321; packages/execution/test/workspace.test.ts:21 | Host git worktree; not a security boundary (see C-6.4-06). |
| C-5.4-05 | Artifact capture (patch, digest, commit, pinned revision ref) | `INTEGRATED` | packages/execution/test/workspace.test.ts:21,106; packages/execution/src/pipeline.ts:451-500 |  |
| C-5.4-06 | Cancellation | `INTEGRATED` | packages/execution/test/runner.test.ts:256; services/workflow-worker/src/workflows.ts:30-33; services/workflow-worker/test/activities.test.ts:138 | Temporal cancellation reaches the runner's AbortSignal. Nothing in core-api or the UI cancels a workflow; Work Order cancel is a state change only. |
| C-5.4-07 | Recovery of interrupted dispatch; no automatic retry of agent sessions | `INTEGRATED` | services/workflow-worker/test/dispatcher.test.ts:84; services/workflow-worker/src/workflows.ts:21-24 |  |
| C-5.4-08 | Budget enforcement: wall-clock timeout | `INTEGRATED` | packages/execution/src/runner.ts:414; packages/execution/test/runner.test.ts:306 |  |
| C-5.4-09 | Budget enforcement: cost, token and tool-call limits; Work Order budget reaching the run | `CONTRACT_ONLY` | Recorded only: packages/execution/src/runner.ts:550-555; hard-coded in packages/execution/src/pipeline.ts:473-480 (cost_limit '5', 30 min, max_tool_calls 100) and claudeAgents.ts:267; Work Order budget (work_order.rb:17-25) never read by the worker | Only --max-turns and wall-clock are enforced. |
| C-5.4-10 | Execution telemetry attributed to runs | `INTEGRATED` | services/core-api/app/models/execution/run_orchestrator.rb:322-355; services/core-api/test/models/execution/run_orchestrator_and_experience_test.rb:74 |  |
| C-5.6-01 | Rust and Python as first-class supported technologies | `IMPLEMENTED` | packages/standards/src/detect.ts; governance/standards/registry.v1.yaml:422-494 (STD-PY/RUST proposed); packages/standards/test/detect.test.ts | No golden path, worker or CI for either. |
| C-5.7-01 | Avoid Kubernetes, Kafka, graph DB, vector DB, service mesh initially | `INTEGRATED` | Dependency manifests contain none of them |  |
| C-5.7-02 | Transactional outbox for operational events | `INTEGRATED` | services/core-api/app/models/governance/events.rb:9-32; services/core-api/test/models/governance/integrity_test.rb:22-36 |  |
| C-5.7-03 | Event consumers idempotent | `IMPLEMENTED` | services/core-api/app/models/governance/outbox_relay.rb:6; services/core-api/test/models/governance/approvals_and_outbox_test.rb:49 | OutboxRelay has no caller outside tests (no job, rake task or dispatcher); the SSE stream (world_streams_controller.rb) is the only consumer and reads the table directly. |

## Constitution 6 - Multi-provider AI execution

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-6.1-01 | AgentSessionAdapter contract and implementation | `LIVE_VERIFIED` | packages/execution/src/adapters.ts:117; packages/execution/src/claudeCode.ts:263; packages/execution/test/claudeCode.test.ts:134,169 | Only Claude Code; supervised runs only. |
| C-6.1-02 | ModelExecutionAdapter contract and implementation | `CONTRACT_ONLY` | packages/execution/src/adapters.ts:66; packages/execution/test/adapters.test.ts:129 | Interface only. BA/Architect use `claude -p` structured calls (claudeAgents.ts:288), not a ModelExecutionAdapter. |
| C-6.1-03 | Direct-model backends: OpenAI, Anthropic API, Gemini/Vertex, local inference | `NOT_STARTED` | No provider SDK dependency in any manifest |  |
| C-6.1-04 | Agent backends beyond Claude Code (Codex, Antigravity, AEOS-native runtime) | `NOT_STARTED` | packages/execution/src/adapters.ts:448 (probe only); docs/IMPLEMENTATION_STATUS.md (Codex reported unavailable) | No adapter code for any of them. |
| C-6.2-01 | Backends described by capabilities (auth, models, modes, streaming, telemetry, rate limits, quota, security) | `END_TO_END_VERIFIED` | packages/contracts/schemas/execution/execution-backend.v1.schema.json; services/core-api/test/integration/api/operations_api_test.rb:39-60; packages/execution/test/adapters.test.ts:22; backend_registrar_test.rb:9 |  |
| C-6.2-02 | Do not pretend providers are equivalent; honest probing | `INTEGRATED` | packages/execution/src/adapters.ts:448; packages/execution/test/adapters.test.ts:211; services/workflow-worker/src/activities.ts:159-165 |  |
| C-6.3-01 | Subscription CLI via the official client; no credential extraction; terms verified | `LIVE_VERIFIED` | packages/execution/src/claudeCode.ts:1-33; packages/execution/test/claudeCode.test.ts:134; services/workflow-worker/test/activities.test.ts:28; docs/IMPLEMENTATION_STATUS.md (WO-0001/WO-0002) | Terms stay `unverified`, so every run is supervised. |
| C-6.4-01 | BYOR: registration, authentication, discovery, capability advertisement | `INTEGRATED` | services/core-api/test/models/identity/service_provisioner_test.rb:15-48; backend_registrar_test.rb:9; services/workflow-worker/src/cli.ts |  |
| C-6.4-02 | BYOR: Work Order reception | `INTEGRATED` | services/workflow-worker/src/dispatcher.ts; services/core-api/test/integration/api/execution_requests_api_test.rb:42-76; services/workflow-worker/test/dispatcher.test.ts:69 |  |
| C-6.4-03 | BYOR: isolated workspace, authorized execution, event stream, artifacts, verification, cleanup | `LIVE_VERIFIED` | packages/execution/src/runner.ts:362; packages/execution/test/claudeCode.test.ts:134,169; packages/execution/test/workspace.test.ts:21 |  |
| C-6.4-04 | BYOR: disconnection handling and liveness | `CONTRACT_ONLY` | agent_runs.heartbeat_at is written only at start, prediction receipt, completion, cancel (services/core-api/app/models/execution/run_orchestrator.rb:58,163,262,290); services/workflow-worker/src/coreApi.ts has no heartbeat call; Temporal heartbeatTimeout (workflows.ts:21) covers worker death only | Consequence: World::ProjectionBuilder marks an active run `stale` after 120 s without evidence (projection_builder.rb:195,347-352), so a normal multi-minute Claude session shows stale. |
| C-6.4-05 | Provider credentials stay in the local authenticated environment | `INTEGRATED` | services/workflow-worker/src/worker.ts:15-16; services/workflow-worker/src/config.ts:49; packages/execution/test/claudeCode.test.ts:134 (minimal env) |  |
| C-6.4-06 | Security boundary beyond a git worktree for untrusted code (container/microVM/remote) | `NOT_STARTED` | docs/security/THREAT_MODEL.md E2/E5; no container or sandbox code in packages/execution |  |
| C-6.5-01 | Portable task state independent of provider session history | `INTEGRATED` | packages/contracts/schemas/execution/agent-run-request.v1.schema.json; packages/execution/src/pipeline.ts:451-500; workspace.test.ts:106 |  |
| C-6.5-02 | Provider-to-provider handoff packages | `CONTRACT_ONLY` | agent-run-request.v1 `handoff_from` field; set to null in packages/execution/src/pipeline.ts:482 | Only one agent provider exists. |
| C-6.6-01 | Deterministic backend routing by capability, sensitivity, availability | `IMPLEMENTED` | packages/execution/src/adapters.ts:282 (selectBackend); packages/execution/test/adapters.test.ts:46,129 | Worker hard-codes CLAUDE_CODE_BACKEND_KEY (services/workflow-worker/src/activities.ts:146); selectBackend and ExecutionBackendRegistry have no caller outside tests. |
| C-6.6-02 | Learned routing and routing on quota, cost, latency, historical performance | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12: learned backend routing) |  |

## Constitution 7 - Work Orders and business operations

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-7.1-01 | Work Order entity: requester, company, owner, requirements, acceptance criteria, capabilities, budget, risk, approvals, execution refs | `END_TO_END_VERIFIED` | services/core-api/app/models/work_management/work_order.rb; services/core-api/db/schema.rb:679-710; services/core-api/test/integration/api/operations_api_test.rb:39 |  |
| C-7.1-02 | Dependencies, deadline and deliverables enforced or linked to evidence | `CONTRACT_ONLY` | services/core-api/db/schema.rb:694-695,702 (stored); no reader in lifecycle.rb; no Artifact entity |  |
| C-7.1-03 | Parent-child Work Orders with delegation-depth cap | `IMPLEMENTED` | services/core-api/test/models/work_management/lifecycle_test.rb:71-100; work_order.rb:42-43,95 | Tested at model level only, not through the API. |
| C-7.1-04 | Inter-company requests (requesting company as a formal contract) | `CONTRACT_ONLY` | services/core-api/db/schema.rb:683 (requesting_company_id); app/controllers/api/v1/work_orders_controller.rb:53-56; no test references requesting_company |  |
| C-7.2-01 | Validated state machine incl. blocked, failed, cancelled, rejected, rework_required | `END_TO_END_VERIFIED` | packages/contracts/schemas/work/work-order-lifecycle.v1.json; services/core-api/test/models/work_management/lifecycle_test.rb:14; operations_api_test.rb:39 |  |
| C-7.2-02 | Transitions authorized and auditable | `END_TO_END_VERIFIED` | services/core-api/app/models/work_management/lifecycle.rb:114-171; services/core-api/test/models/governance/append_only_guard_test.rb:10 |  |
| C-7.2-03 | Transitions idempotent where applicable | `IMPLEMENTED` | services/core-api/app/models/work_management/lifecycle.rb:25-30 (create by idempotency_key); transition replay raises TransitionError (lifecycle.rb:220-235) | Only creation is idempotent. |
| C-7.3-01 | Customer Portal: submit, review scope/estimate, approve, track, inspect, request revisions, accept | `NOT_STARTED` | apps/ contains only manager-web; no customer entity | Operators use the manager UI. |
| C-7.3-02 | BA clarification loop with the requester | `NOT_STARTED` | `clarifying` state exists in the lifecycle JSON and people can set it by hand, but no worker step drives it; the BA is one structured call (packages/execution/src/claudeAgents.ts:288) |  |
| C-7.3-03 | Customer-specific data isolation | `NOT_STARTED` | Only enterprise/company tenancy (services/core-api/app/policies/visibility.rb) |  |
| C-7.4-01 | Pipeline BA -> Architect -> Engineer -> Independent QA with real repository operations | `LIVE_VERIFIED` | services/workflow-worker/src/activities.ts:282-394; packages/execution/test/pipeline.test.ts:282; services/workflow-worker/test/activities.test.ts:65; workflow.e2e.test.ts:57; docs/IMPLEMENTATION_STATUS.md (WO-0001, WO-0002) | Run records exist only in docs (sandbox repo is outside this tree); the code path is confirmed. Automated e2e never crosses a real core-api or real CLI. |
| C-7.4-02 | Planner stage in the pipeline | `NOT_STARTED` | No Planner agent in packages/execution/src/pipeline.ts or the role catalogue |  |
| C-7.4-03 | Delivery stage: hand accepted work to the requester | `CONTRACT_ONLY` | `delivered` state exists in lifecycle JSON; no delivery action; accepted revisions are pinned at refs/aeos/runs/<id> and merged by hand (docs/IMPLEMENTATION_STATUS.md Known limitations) |  |
| C-7.4-04 | QA verifies real outputs and tests; an LLM completion claim is never sufficient | `LIVE_VERIFIED` | packages/execution/src/pipeline.ts:918; packages/execution/test/pipeline.test.ts:387; services/workflow-worker/test/activities.test.ts:58 | QA replays architect-approved commands deterministically; it is not an LLM reviewer. |
| C-7.4-05 | Acceptance only by an independent reviewer | `END_TO_END_VERIFIED` | services/core-api/app/models/work_management/lifecycle.rb:265; lifecycle_test.rb:14; approvals_and_outbox_test.rb:12; apps/manager-web/src/features/approvals/ReviewQueuePanel.tsx |  |
| C-7.5-01 | Cross-company capability discovery | `END_TO_END_VERIFIED` | services/core-api/test/integration/api/operations_api_test.rb:22; services/core-api/app/models/execution/capability_matcher.rb:5; apps/manager-web/src/features/connections/ConnectionsPage.tsx |  |
| C-7.5-02 | Formal inter-company handoff of artifacts, ownership, cost and dependencies | `CONTRACT_ONLY` | usage_events.internal_chargeback is always false (services/core-api/app/models/execution/run_orchestrator.rb:347); see C-7.1-04 |  |
| C-7.6-01 | Scheduled and event-triggered Work Orders | `NOT_STARTED` | No scheduler, cron or job code (services/core-api/app/jobs holds only application_job.rb; no Temporal schedules) |  |
| C-7.6-02 | Duplicate-run prevention and spend caps for recurring work | `NOT_STARTED` | Only manual execution-request claim-once semantics: services/core-api/test/integration/api/execution_requests_api_test.rb:76; dispatcher.test.ts:84 |  |
| C-7.7-01 | Evaluate A2A and MCP for federation | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12); Claude sessions run with --strict-mcp-config (packages/execution/src/claudeCode.ts) |  |

## Constitution 8 - Standards, rules, skills, golden paths

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-8.2-01 | Policies, rules, skills, golden paths held as distinct registry concepts | `END_TO_END_VERIFIED` | governance/standards/registry.v1.yaml (27 standards); services/core-api/test/models/standards/registry_importer_test.rb (13 tests); test/integration/api/registry_test.rb |  |
| C-8.2-02 | Knowledge: source-grounded reference registry | `NOT_STARTED` | No Knowledge registry (no model, table or API) |  |
| C-8.3-01 | Source provenance recorded for standards | `INTEGRATED` | packages/contracts/schemas/governance/standards-registry.v1.schema.json (`sources`); registry_importer_test.rb |  |
| C-8.4-01 | Canonical Standards Registry: versions, deprecation, rollback, ownership, verification status | `END_TO_END_VERIFIED` | services/core-api/test/models/standards/registry_importer_test.rb; packages/contracts/schemas/governance/standards-registry.v1.schema.json |  |
| C-8.5-01 | Standards Compiler emits AGENTS.md, CLAUDE.md, skills, lock | `INTEGRATED` | packages/standards/src/compile.ts:50; packages/standards/test/compile.test.ts; .github/workflows/ci.yml:79 (check:repo) | Wired for this repository's own apps, not for agent worktrees (C-8.5-02). |
| C-8.5-02 | Resolved standards and skills compiled into each agent worktree with the lock pinned | `IMPLEMENTED` | packages/execution/src/workspace.ts:365-391 (pinStandards); services/workflow-worker/src/activities.ts:361 passes only worktreeParentDir; pinStandards set only in packages/execution/test/workspace.test.ts:125 | The lock digest recorded in metadata is the core-api registry digest (activities.ts:199), not a lock written into the worktree. The engineer prompt carries only the architect summary and requirement/criterion IDs (claudeCode.ts:156-186). |
| C-8.6-01 | Rails and React/TypeScript standards with enforced quality gates | `INTEGRATED` | governance/standards/registry.v1.yaml (STD-RAILS-*, STD-REACT-*, STD-TS-* enforced); .github/workflows/ci.yml:41-48,89-98 |  |
| C-8.6-02 | Python, Rust and infrastructure standards | `CONTRACT_ONLY` | governance/standards/registry.v1.yaml:422-514 (STD-PY-*, STD-RUST-* proposed; STD-OPS-001 documented only) |  |
| C-8.6-03 | Golden path produces a usable project with real quality checks | `END_TO_END_VERIFIED` | packages/standards/test/goldenPath.e2e.test.ts; .github/workflows/ci.yml:101-132 (real `rails new`) |  |
| C-8.7-01 | Domain standards per non-software subsidiary (Health, Finance, Media, Legal, Science) | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12: non-software domain standards) |  |
| C-8.8-01 | Standards evolution; untrusted external skills never become executable instructions without review | `IMPLEMENTED` | services/core-api/test/models/standards/registry_importer_test.rb (external_untrusted stays candidate); AGENTS.md (version bump plus snapshot) | No review/experiment workflow beyond a registry version bump. |
| C-8.8-02 | Restrictions enforced by software and permissions, not only prompts | `INTEGRATED` | packages/execution/src/claudeCode.ts:104-150; services/core-api/app/models/work_management/lifecycle.rb:236-300; DB check constraints in services/core-api/db/schema.rb | Exceptions: network via Bash (C-5.4-03). |
| C-8.8-03 | Skill evaluators on live outputs | `IMPLEMENTED` | packages/standards/src/skillEval.ts:124,135; .github/workflows/ci.yml:77-78 (fixture cases only); no import in packages/execution or services/workflow-worker | Live BA/QA outputs are validated against JSON Schemas (packages/execution/src/schemas.ts:31-32), not the skill evaluators. |

## Constitution 9 - Context intelligence and token economics

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-9.2-01 | Context packet assembled per run and pinned (digest in run record and metadata) | `INTEGRATED` | services/workflow-worker/src/activities.ts:189-262; services/core-api/db/schema.rb:58-59 (agent_runs.context_packet) | Assembled once for the engineer run; BA/Architect/QA runs reuse it. |
| C-9.2-02 | Agents receive the smallest sufficient authorized context (policies, requirements, criteria, rules, skills, code, ADRs, experience, state) | `IMPLEMENTED` | packages/context-intelligence/src/assemble.ts:171; packages/context-intelligence/test/assemble.test.ts:75; prompt built from the run request only: packages/execution/src/claudeCode.ts:156-186 | The packet is stored and digested but its content is never placed in any agent prompt; the engineer sees the architect summary plus requirement/criterion IDs. |
| C-9.3-01 | Codebase-aware retrieval: exact, keyword, symbol, import, test discovery, git history | `IMPLEMENTED` | packages/context-intelligence/src/search.ts:163,415; packages/context-intelligence/test/search.test.ts:29-217 | Runs inside assembleContextPacket(repoDir); results unused by agents (C-9.2-02). Definition/reference search and full-text are partial. |
| C-9.3-02 | Semantic retrieval and reranking only when measured benefit justifies | `DEFERRED_BY_CONSTITUTION` | docs/PROJECT_CONSTITUTION.md section 9.3 | No vector or model-assisted retrieval exists. |
| C-9.4-01 | Context Budget Planner with protected policy/work-order layers | `IMPLEMENTED` | packages/context-intelligence/src/budget.ts:147; packages/context-intelligence/test/budget.test.ts:28-204; services/workflow-worker/src/activities.ts:211 (fixed 200k window, 16k reserve) | Planner runs but its output is not what the agent sees (C-9.2-02); window and reserve are constants, not per-model. |
| C-9.5-01 | Track cache reads/writes from provider telemetry only | `INTEGRATED` | packages/execution/src/claudeCode.ts:214-262; packages/execution/test/claudeCode.test.ts:120 | cache_creation tokens are folded into input_tokens (claudeCode.ts:221-224). |
| C-9.5-02 | Stable-prefix separation and cache hints | `IMPLEMENTED` | packages/context-intelligence/src/assemble.ts:389; packages/context-intelligence/test/assemble.test.ts:178 | CLI sessions give AEOS no control over prefix ordering. |
| C-9.6-01 | Checkpoint compaction preserving evidence links | `IMPLEMENTED` | packages/context-intelligence/src/assemble.ts:272; packages/context-intelligence/test/assemble.test.ts:325 | No caller of compactContextPacket outside tests. |
| C-9.7-01 | Compact structured handoff between agents instead of transcripts | `INTEGRATED` | packages/execution/src/pipeline.ts (requirements-analysis and architectural plan passed as structured objects); packages/contracts/schemas/work/requirements-analysis.v1.schema.json |  |
| C-9.8-01 | Shared learning deduplication and contradiction detection | `NOT_STARTED` | No code (no AI Academy) |  |
| C-9.9-01 | Track input/output/cached tokens, tool, retrieval, learning, evaluation cost, latency | `INTEGRATED` | services/core-api/app/models/finance/cost_summary.rb:20-43; services/core-api/test/integration/api/operations_api_test.rb:39 (finops); services/core-api/db/schema.rb:636-657 | Retrieval, learning and evaluation costs have no producers. |
| C-9.9-02 | Primary objective metric: total cost per accepted deliverable | `NOT_STARTED` | No computation in cost_summary.rb; packages/intelligence/src/ved.ts:1151 computes learning ROI only on supplied inputs |  |

## Constitution 10-12 - Experiential intelligence, CEE, VED

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-10.2-01 | System-level learning first; never claim stored memory changes proprietary model weights | `INTEGRATED` | docs/adr/0012-continual-experiential-intelligence.md; AGENTS.md (experience is evidence) |  |
| C-10.2-02 | Model-level learning experiments (SFT, LoRA, distillation) | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12, L4) |  |
| C-11.1-01 | CEE subsystem (graph, prediction scoring, retrieval) available to the runtime | `IMPLEMENTED` | packages/intelligence/src/cee.ts:528,1305,1812; packages/intelligence/test/cee.test.ts (9 tests) | @aeos/intelligence is referenced only by .github/workflows/ci.yml, bin/check and its own manifest; no import from services/core-api, services/workflow-worker or apps/manager-web. |
| C-11.2-01 | Capture real execution episodes (state, revision, prediction, action, result, tests, errors, regressions, verification, artifacts, usage) | `LIVE_VERIFIED` | packages/execution/src/pipeline.ts:1040-1110; services/workflow-worker/src/activities.ts:440-451; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:24; docs/IMPLEMENTATION_STATUS.md (WO-0001 episode) | One episode per successful vertical slice; when the engineer run is unsuccessful no episode is recorded (activities.ts:452-457), so failed attempts are lost (C-12.4-01). |
| C-11.2-02 | No secrets, customer data or hidden reasoning stored in experience | `INTEGRATED` | packages/execution/src/redactor.ts:185; packages/execution/test/redactor.test.ts:26-94; services/core-api/test/models/governance/experience_invariants_test.rb:68 | Detection covers known secret formats only (docs/security/THREAT_MODEL.md X4). |
| C-11.3-01 | Evidence classes; temporal order is not causation | `END_TO_END_VERIFIED` | packages/contracts/src/experience.ts:174; services/core-api/lib/aeos/experience_invariants.rb:123; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:24; packages/execution/test/pipeline.test.ts:332 |  |
| C-11.4-01 | Causal validation by before/after comparison | `INTEGRATED` | packages/execution/src/pipeline.ts:847-864; packages/execution/test/pipeline.test.ts:332 | Paired base/head test runs recorded as observed_after. |
| C-11.4-02 | Patch reversal, reproduction, controlled replay, counterfactual experiments | `NOT_STARTED` | packages/execution/src/pipeline.ts:1079-1082 (known limitation text); no replay code |  |
| C-11.5-01 | Versioned, sealed, append-only ExperienceEpisode contract | `END_TO_END_VERIFIED` | packages/contracts/schemas/experience/experience-episode.v1.schema.json; services/core-api/app/models/experience/episode_recorder.rb:20-100; services/core-api/test/models/governance/append_only_guard_test.rb:10 |  |
| C-11.6-01 | Experience Graph relation types and multi-step chains | `IMPLEMENTED` | packages/intelligence/src/cee.ts:32-45,528; packages/intelligence/test/cee.test.ts:231 | In-memory TypeScript class; relations persist only inside episode jsonb; no endpoint or UI for the graph. |
| C-11.6-02 | Experience Graph on PostgreSQL structures | `NOT_STARTED` | services/core-api/db/schema.rb has no edge/relation tables |  |
| C-11.7-01 | Pre-action impact prediction recorded and receipted before mutation, scaled to risk | `LIVE_VERIFIED` | packages/execution/test/runner.test.ts:57,94; services/core-api/test/models/execution/run_orchestrator_and_experience_test.rb:22; packages/execution/test/claudeCode.test.ts:331-355; services/workflow-worker/test/activities.test.ts:43; docs/IMPLEMENTATION_STATUS.md (medium-risk smoke) | Required for non-low risk only (pipeline.ts:482). |
| C-11.7-02 | Prediction accuracy scored from stored predictions | `IMPLEMENTED` | packages/intelligence/src/cee.ts:1305; packages/intelligence/test/cee.test.ts:370-428; pipeline.ts:896,957 (per-run assessments computed in the episode) | Scoring over many episodes is not wired. |
| C-11.8-01 | Counterfactual problem solving | `NOT_STARTED` | No code |  |
| C-12.2-01 | Distillation levels L0-L3 represented with version history | `IMPLEMENTED` | packages/intelligence/src/ved.ts:8,391; packages/intelligence/test/ved.test.ts:86; services/core-api/db/schema.rb:310 (experience_lessons.distillation_level) | TS store is in-memory; Rails stores lessons separately (C-12.3-02). |
| C-12.2-02 | L3 executable capability conversion (scripts/tools replacing LLM reasoning) | `NOT_STARTED` | No conversion code |  |
| C-12.2-03 | L4 model adaptation | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12) |  |
| C-12.3-01 | Candidate lesson extraction from episodes | `NOT_STARTED` | packages/execution/src/pipeline.ts:1076 (candidate_lessons: []); no caller of createCandidate outside tests |  |
| C-12.3-02 | Independent held-out verification before a lesson is verified | `IMPLEMENTED` | packages/intelligence/src/ved.ts:643; packages/intelligence/test/ved.test.ts:123 (rejects self-verification and leakage); Rails path: services/core-api/app/models/experience/lesson_manager.rb:118-127 | The API path accepts caller-supplied evaluation_evidence (held_out_cases, passed, regressions, report_digest) and checks shape only: no evaluator identity, no stored report, no author-vs-verifier check; the same company manager can create and verify (app/controllers/api/v1/experience/lessons_controller.rb:30-72; app/policies/experience/lesson_policy.rb:5-16). |
| C-12.3-03 | Promotion only through a reviewed registry change, never runtime | `CONTRACT_ONLY` | services/core-api/app/models/experience/lesson_manager.rb:93-96 (any non-empty promoted_registry_item_key); packages/intelligence/src/ved.ts:706 (non-mutating proposal) |  |
| C-12.4-01 | Preserve failed attempts as structured negative experience | `IMPLEMENTED` | packages/intelligence/src/ved.ts:942; packages/intelligence/test/ved.test.ts:341; no caller of recordFailedApproach; activities.ts:452-457 records no episode for unsuccessful engineer runs |  |
| C-12.5-01 | Generalizable principles and cross-technology transfer | `NOT_STARTED` | Lesson applicability fields only (services/core-api/db/schema.rb:310); no transfer logic |  |
| C-12.6-01 | Selective experience retrieval with explicit skip_experience | `IMPLEMENTED` | packages/intelligence/src/cee.ts:1812; packages/intelligence/test/cee.test.ts:493,647,672; packages/context-intelligence/test/assemble.test.ts:213; worker uses memoryMode 'none' (services/workflow-worker/src/activities.ts:210); harness skip_experience true (packages/execution/src/runner.ts:536, pipeline.ts:615) | No run has ever retrieved experience. |
| C-12.7-01 | Knowledge portfolio: versions, provenance, usage, performance impact, deprecation | `IMPLEMENTED` | services/core-api/db/schema.rb:310-330; packages/intelligence/src/ved.ts:818-890; packages/intelligence/test/ved.test.ts:211 | No usage or performance tracking is fed. |
| C-12.8-01 | Prevent self-reinforcing errors: separate generation, verification, promotion; held-out data; protect evaluators | `IMPLEMENTED` | packages/intelligence/test/ved.test.ts:123; packages/intelligence/src/researchLab.ts:103; weaker Rails path per C-12.3-02 | No protection of evaluator configuration exists. |

## Constitution 13-14 - Learning economics and organizational evolution

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-13.1-01 | AI Academy: coordinated learning, training, shared learning, skill lifecycle | `NOT_STARTED` | No code; no nav entry (apps/manager-web/src/layout/nav.ts) |  |
| C-13.2-01 | Technology Radar over authorized sources with relevance/risk/cost evaluation | `NOT_STARTED` | No code, table or UI page |  |
| C-13.3-01 | Learning ROI tracked from future performance | `IMPLEMENTED` | packages/intelligence/src/ved.ts:1151; packages/intelligence/test/ved.test.ts:376,475 | Not wired; no inputs recorded. |
| C-13.4-01 | Detect negative transfer, obsolete and contradictory knowledge, capability regression | `IMPLEMENTED` | packages/intelligence/src/ved.ts:818-890; packages/intelligence/test/ved.test.ts:211 | Auto-deprecation logic exists in TS only. |
| C-14.1-01 | Capability-gap detection through the 10 ordered alternatives | `IMPLEMENTED` | packages/intelligence/src/orgEvolution.ts:133; packages/intelligence/test/orgEvolution.test.ts:90-217 | Not called by core-api or the UI. Role coverage gaps (RoleCoverage) are a separate, wired feature. |
| C-14.2-01 | Organization Change Proposal contract and persistence | `END_TO_END_VERIFIED` | packages/contracts/schemas/organization/organization-change-proposal.v1.schema.json; services/core-api/app/models/evolution/proposal_manager.rb:11-82; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:135 |  |
| C-14.3-01 | Independent cross-functional review before synthesis | `IMPLEMENTED` | packages/intelligence/src/orgEvolution.ts:837; packages/intelligence/test/orgEvolution.test.ts:407,615; Rails: proposal_manager.rb:107-109 (reviews are caller data), 95-102 (only an approved Approval required) | core-api does not require any review before pilot/active. |
| C-14.4-01 | Lifecycle proposed -> review -> pilot -> active -> reassessment -> merged/retired with history | `END_TO_END_VERIFIED` | services/core-api/app/models/evolution/organization_change_proposal.rb; proposal_manager.rb:84-157; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:135; apps/manager-web/src/features/evolution/EvolutionPage.tsx | State machine and ChangeEvent audit only. |
| C-14.4-02 | Applying approved changes: create/merge/retire units, reassign agents, transfer responsibilities | `NOT_STARTED` | proposal_manager.rb:113-137 writes Organizations::ChangeEvent and an event; no mutation of org_units, positions or assignments | Transitioning to pilot/active changes the proposal row only. |
| C-14.5-01 | Anti-sprawl measurement (duplication, overlap, utilization, overhead, idle roles, expired teams) | `IMPLEMENTED` | packages/intelligence/src/orgEvolution.ts:401; packages/intelligence/test/orgEvolution.test.ts:315 | No endpoint or UI. |
| C-14.6-01 | New subsidiary needs explicit human authorization and Holding-level approval | `END_TO_END_VERIFIED` | services/core-api/app/models/evolution/proposal_manager.rb:23-25,95-102; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:135 | Only for subsidiary_create; legal entity, funds and external obligations have no gate. |
| C-14.6-02 | Reversible low-risk changes within delegated budgets; temporary specialists and pilots | `NOT_STARTED` | No delegated-budget model; proposal types exist (organization-change-proposal.v1 proposal_type enum) but are never applied |  |

## Constitution 15-18 - Product, Living World, Operations Network

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-15.1-01 | Living World and Operations Network share one state and logic | `END_TO_END_VERIFIED` | services/core-api/app/models/world/projection_builder.rb; services/core-api/test/integration/api/world_stream_api_test.rb:39; apps/manager-web/src/features/world/WorldDualViewPage.tsx; apps/manager-web/src/__tests__/world.test.tsx |  |
| C-15.1-02 | Visualization never conceals or fabricates operational state | `INTEGRATED` | services/core-api/app/models/world/projection_builder.rb:195-411 (no_activity_recorded, stale); services/core-api/test/models/world/projection_builder_test.rb:35 |  |
| C-16.1-01 | Three visual concepts explored; human selects before commitment | `INTEGRATED` | docs/design/LIVING_WORLD_CONCEPTS.md; design/concepts; design/assets/concept-a/manifest.json; docs/adr/0014-living-world-and-dual-view-architecture.md | Concept A selected. |
| C-16.2-01 | Functional prototypes for the strongest directions, compared on listed criteria | `INTEGRATED` | apps/manager-web/src/features/world/LivingWorldCanvas.tsx; docs/design/LIVING_WORLD_CONCEPTS.md | Only Concept A is functional. |
| C-16.3-01 | No fake charts, nonfunctional controls or empty pages | `INTEGRATED` | apps/manager-web/src/layout/nav.ts (14 available links; the `planned` item type is defined but unused) |  |
| C-17.1-01 | Levels 1-2: enterprise world and company interior | `INTEGRATED` | apps/manager-web/src/features/world/WorldDualViewPage.tsx:58-122; apps/manager-web/src/features/world/LivingWorldCanvas.tsx:145; apps/manager-web/src/__tests__/world.test.tsx |  |
| C-17.1-02 | Level 3: department workspace scene | `CONTRACT_ONLY` | services/core-api/app/models/world/projection_builder.rb:8,107 (department_workspace scene built); UI never requests it (WorldDualViewPage.tsx:58-122) |  |
| C-17.1-03 | Level 4: agent inspection of actual operational identity | `INTEGRATED` | apps/manager-web/src/features/world/AgentInspectorDrawer.tsx; apps/manager-web/src/features/agents/AgentDetailPage.tsx |  |
| C-17.2-01 | Persistent character identity bound to Agent ID | `END_TO_END_VERIFIED` | services/core-api/app/models/world/projection_builder.rb:41-47; services/core-api/test/models/world/projection_builder_test.rb:16 | Portrait chosen by role-key regex with hash fallback among 8 portraits, so many agents share a face. |
| C-17.3-01 | Character asset system: sprites, directional views, idle/walk/work animation, state indicators | `NOT_STARTED` | design/assets/concept-a holds 8 portrait JPGs and 2 stage JPGs only |  |
| C-17.4-01 | Environment asset system with provenance, versions, licensing | `IMPLEMENTED` | design/assets/concept-a/manifest.json (provenance, license); scene templates keyed by level at projection_builder.rb:69 | Two stage images; no modular rooms or workstations. |
| C-17.5-01 | Backend events mapped deterministically to visual states, no fabrication | `END_TO_END_VERIFIED` | services/core-api/app/models/world/projection_builder.rb:30-35,195-411; services/core-api/test/models/world/projection_builder_test.rb:35; services/core-api/test/integration/api/world_stream_api_test.rb:57 | Mapping covers four event types; no approval-requested, experience-verified or company-created mapping. |
| C-17.5-02 | Collaboration visuals from actual agent interactions | `CONTRACT_ONLY` | agent_interactions table and projection support (projection_builder.rb:219); only test code creates rows (services/core-api/test/models/world/projection_builder_test.rb:67); no API, event or worker producer |  |
| C-17.6-01 | Pan, zoom, navigate, select, search, open Work Order, switch to Operations Network | `INTEGRATED` | apps/manager-web/src/features/world/WorldDualViewPage.tsx:54,312; apps/manager-web/src/__tests__/world.test.tsx | Zoom buttons only; no drag pan; no focus-on-Work-Order. |
| C-17.6-02 | Historical event inspection and replay | `NOT_STARTED` | world_streams_controller.rb sends current projection snapshots; no Last-Event-ID handling; no replay endpoint |  |
| C-17.7-01 | World evolves with authorized organizational changes, with historical replay | `NOT_STARTED` | Scenes rebuilt from current org tables per request; org proposals do not mutate the org (C-14.4-02) |  |
| C-17.8-01 | Visual representation of learning (activities, capabilities, failed attempts, transfer, career) | `NOT_STARTED` | apps/manager-web/src/features/experience lists episodes and lessons only; inspector has no learning section |  |
| C-17.9-01 | Separate authoritative state, projections, scene, assets, identity mapping, interaction, panels | `INTEGRATED` | services/core-api/app/models/world/projection_builder.rb; apps/manager-web/src/features/world; docs/adr/0014 | Animation state machines do not exist (no animation). |
| C-17.10-01 | Reduced motion, keyboard navigation, accessible overlays, non-animated alternatives | `INTEGRATED` | apps/manager-web/src/features/world/WorldDualView.module.css:1337; apps/manager-web/src/features/world/LivingWorldCanvas.tsx:722-723 | No browser accessibility tests. |
| C-17.10-02 | Benchmark rendering at representative agent counts | `NOT_STARTED` | docs/adr/0015-living-world-sse-stream-and-route-splitting.md:76-98 records a manual 347-agent measurement; no harness in the repo reproduces it | Not counted as verified. |
| C-17.11-01 | First vertical slice: clickable agents, inspection, real execution state, Work Order visualization, link to Operations Network | `INTEGRATED` | apps/manager-web/src/features/world/*; apps/manager-web/src/__tests__/world.test.tsx | Scope is the whole 347-agent enterprise, not a 5-10 character slice. |
| C-18.1-01 | Waterfall network Holding -> Company -> Department -> Agent with expand/collapse and search | `INTEGRATED` | apps/manager-web/src/features/world/OperationsNetworkView.tsx:65,242-330 | Custom DOM tree, not React Flow. |
| C-18.1-02 | Network pan/zoom, focus mode, performance inspection, historical replay | `NOT_STARTED` | None in OperationsNetworkView.tsx |  |
| C-18.2-01 | Distinct Organization, Work Dependency and Interaction graphs | `INTEGRATED` | apps/manager-web/src/features/world/OperationsNetworkView.tsx:65-80 | Work Dependency shows parent/child links only (no dependency edges, C-5.4-01); Interaction graph has no real data (C-17.5-02). |
| C-18.2-02 | Experience Graph as a fourth graph | `NOT_STARTED` | No graph UI or endpoint (see C-11.6-01) |  |
| C-18.3-01 | Agent Inspector: identity, portrait, role, company, department, status, current Work Order, collaborators | `INTEGRATED` | apps/manager-web/src/features/world/AgentInspectorDrawer.tsx:138-300 |  |
| C-18.3-02 | Agent Inspector: backend, model, tools, selected skills, experience, usage, cost, performance, learning, artifacts, evidence | `NOT_STARTED` | Absent from AgentInspectorDrawer.tsx and AgentDetailPage.tsx (sections: identity, live projection, active work order, interactions, reporting chain, capabilities) |  |
| C-18.4-01 | Navigation pages: overview, world, network, org explorer, work orders, workforce, connections, standards, experience, evolution, FinOps, research, approvals, audit | `INTEGRATED` | apps/manager-web/src/layout/nav.ts; apps/manager-web/src/__tests__/shell.test.tsx |  |
| C-18.4-02 | Customer Management, Technology Radar and Settings pages | `NOT_STARTED` | Not in nav.ts or app/routes.tsx |  |
| C-18.5-01 | Unified design system: tokens, typography, spacing, states, light/dark/system | `INTEGRATED` | apps/manager-web/src/styles/tokens.css; apps/manager-web/src/theme/theme.ts:1; apps/manager-web/src/__tests__/theme.test.tsx | Responsive rules exist in 10+ CSS modules; not browser-tested. |
| C-18.6-01 | Truthful realtime state: authoritative events, liveness, stale/unknown shown honestly | `END_TO_END_VERIFIED` | services/core-api/test/models/world/projection_builder_test.rb:35; services/core-api/test/integration/api/world_stream_api_test.rb:39-83 | Honest but pessimistic for real runs: see C-6.4-04. |

## Constitution 19 - Security and governance

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-19.1-01 | Principal kinds: human, AI, service, external partner | `CONTRACT_ONLY` | services/core-api/db/schema.rb:492-511 (kind check human/ai/service); no code creates an `ai` principal; no external_partner kind |  |
| C-19.1-02 | Least-privilege enterprise/company scoping with 404 hiding | `END_TO_END_VERIFIED` | services/core-api/test/integration/api/authorization_test.rb:11-66; contract_coverage_test.rb:27-35; app/controllers/api/v1/base_controller.rb:19 |  |
| C-19.1-03 | Authorization on customer, project, Work Order, data classification, tool, risk | `NOT_STARTED` | Policies use enterprise, company and four grant roles only (services/core-api/app/policies/application_policy.rb); classification stored on episodes but not used to authorize |  |
| C-19.2-01 | Sandbox controlling filesystem, network, secrets, resources for untrusted code | `NOT_STARTED` | See C-6.4-06; worker env scrubbing (worker.ts:15-16) and tool allow-list are the only controls |  |
| C-19.2-02 | Document the guarantees of each execution mode | `INTEGRATED` | docs/security/THREAT_MODEL.md (E2, E5); docs/IMPLEMENTATION_STATUS.md Known limitations |  |
| C-19.3-01 | High-risk actions need human authorization or independent review | `END_TO_END_VERIFIED` | services/core-api/test/models/governance/approvals_and_outbox_test.rb:12; services/core-api/test/integration/api/standing_approval_policies_api_test.rb:91; services/workflow-worker/test/activities.test.ts:37 | Critical-risk Work Orders refused by the worker. No domain-specific (financial, legal, health) gates. |
| C-19.3-02 | No agent approves its own high-risk action | `END_TO_END_VERIFIED` | services/core-api/test/models/governance/approvals_and_outbox_test.rb:12 (service and DB check constraint); lifecycle_test.rb:14 |  |
| C-19.4-01 | Untrusted content treated as data; validated tool parameters; controlled exfiltration | `IMPLEMENTED` | packages/context-intelligence/test/assemble.test.ts:75 (data_only framing); prompt rule packages/execution/src/claudeCode.ts:174 | Structured data_only framing is inside the undelivered packet; exfiltration via Bash network is uncontrolled. |
| C-19.5-01 | Runaway protection: retry, rework, delegation-depth limits | `END_TO_END_VERIFIED` | services/core-api/test/models/work_management/lifecycle_test.rb:71-100; lifecycle.rb:236-263 |  |
| C-19.5-02 | Token/cost/tool-call/sub-agent/learning/organization-change budgets; emergency cancellation | `CONTRACT_ONLY` | See C-5.4-09; no learning or org-change budget fields |  |
| C-19.6-01 | Episode access scoped by company/visibility and classification | `INTEGRATED` | services/core-api/app/policies/experience/episode_policy.rb; packages/intelligence/test/cee.test.ts:493 |  |
| C-19.6-02 | Data-rights review (ownership, consent, licensing, retention) before reuse | `NOT_STARTED` | `retention` is written into episodes (packages/execution/src/pipeline.ts:1099) but nothing in services/core-api reads or enforces it |  |

## Constitution 20 - Observability and FinOps

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-20.1-01 | Versioned event contracts with ids, correlation and scope; no sensitive payloads | `END_TO_END_VERIFIED` | packages/contracts/schemas/events (15 event schemas plus the envelope); services/core-api/app/models/governance/events.rb:9-32; services/core-api/test/models/governance/integrity_test.rb:22-36 |  |
| C-20.1-02 | Events agent.interaction_started/completed, tool.invoked, experience.observed/verified, skill.promoted, work_order.accepted | `NOT_STARTED` | No schemas in packages/contracts/schemas/events; work_order.accepted is covered by work_order.state_changed |  |
| C-20.2-01 | Traceability: Work Order -> Run -> Episode (timeline, evidence) -> Lesson | `INTEGRATED` | services/core-api/db/schema.rb (agent_runs.work_order_id; experience_lessons.source_episode_id); packages/execution/src/pipeline.ts:1040-1110 |  |
| C-20.2-02 | Task and Artifact entities for actions, tool results, artifacts, tests | `NOT_STARTED` | No Task or Artifact tables; evidence lives inside episode jsonb |  |
| C-20.3-01 | Usage ledger attributable to enterprise, company, org unit, agent, Work Order, run; measurement classes separated | `END_TO_END_VERIFIED` | services/core-api/db/schema.rb:636-660; services/core-api/test/integration/api/operations_api_test.rb:39; run_orchestrator_and_experience_test.rb:74 |  |
| C-20.3-02 | Summaries by department and agent; local compute, GPU, storage, learning, evaluation, rework cost kinds | `CONTRACT_ONLY` | services/core-api/app/models/finance/cost_summary.rb:23-43 (groups by measurement and phase only; filters company and Work Order) |  |
| C-20.3-03 | Internal chargebacks excluded from external totals | `IMPLEMENTED` | services/core-api/app/models/finance/cost_summary.rb:20; services/core-api/test/models/execution/run_orchestrator_and_experience_test.rb:107-112 | No producer ever sets internal_chargeback true (run_orchestrator.rb:347). |
| C-20.4-01 | Event timelines and execution inspection | `INTEGRATED` | apps/manager-web/src/features/audit/AuditPage.tsx; apps/manager-web/src/features/work/WorkOrderDetailPage.tsx; services/core-api/app/controllers/api/v1/agent_runs_controller.rb |  |
| C-20.4-02 | Metrics, traces, runner health, budget alerts | `NOT_STARTED` | No OpenTelemetry, metrics or alerting code |  |

## Constitution 21-24 - Research Lab, AEOS-CEB, methodology, Observatory

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-21-01 | Systematic literature review before novelty claims | `NOT_STARTED` | docs/research contains only EXPERIMENT_PROTOCOL.md (draft) |  |
| C-21.4-01 | Direction D: model adaptation research | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12) |  |
| C-22.2-01 | Model Capability Track: fixed harness, tools, memory, budgets, pinned models | `IMPLEMENTED` | packages/intelligence/src/researchLab.ts:143; packages/intelligence/test/researchLab.test.ts:98,194 | Manifests and metric computation over supplied run records; nothing executes a task stream. |
| C-22.3-01 | Adaptive Agent Track (system-level comparison) | `IMPLEMENTED` | packages/intelligence/src/researchLab.ts; research_experiments.track enum (services/core-api/db/schema.rb:578-596) | Same limitation as C-22.2-01. |
| C-22.4-01 | Organizational Track (static vs dynamic vs evidence-guided) | `IMPLEMENTED` | services/core-api/app/models/research/experiment.rb:11; researchLab.test.ts | No organizational condition can be run. |
| C-22.5-01 | Sequential task streams (A affects B, repair B affects C, retention, transfer) | `NOT_STARTED` | No task-stream datasets or generator in the repo |  |
| C-22.6-01 | Report end-to-end evolution and controlled experience evaluation separately | `IMPLEMENTED` | packages/intelligence/test/researchLab.test.ts:178,428; services/core-api/db/schema.rb:578-596 (evaluation_mode check) |  |
| C-22.7-01 | Metrics incl. Experience Gain, Transfer Gain, regression, paired bootstrap CI | `IMPLEMENTED` | packages/intelligence/src/researchLab.ts:227,453; packages/intelligence/test/researchLab.test.ts:269-455 | Verified on fixtures only. |
| C-22.9-01 | Benchmark curation from real work (rights review, environment, oracle, splits) | `NOT_STARTED` | No pipeline |  |
| C-22.10-01 | Benchmark governance: separate authors, developers, evaluators, hidden tasks | `IMPLEMENTED` | packages/intelligence/src/researchLab.ts:103 (leakage detection only) | No roles or hidden-test store. |
| C-23.2-01 | Lock the evaluation protocol: sealed, immutable manifest | `END_TO_END_VERIFIED` | services/core-api/app/models/research/experiment.rb:62-70; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:135; docs/research/EXPERIMENT_PROTOCOL.md (draft) | Protocol document itself is still a draft. |
| C-23.3-01 | Runnable baselines (no memory, fixed rules, episodic, trajectory, graph, proposed) | `NOT_STARTED` | Manifest names conditions; no condition implementations |  |
| C-23.4-01 | Ablation studies | `NOT_STARTED` | None |  |
| C-23.5-01 | Reproducibility record incl. results | `IMPLEMENTED` | packages/contracts/schemas/research/experiment-manifest.v1.schema.json; research/experiment.rb:41-60; results column free-form: services/core-api/db/schema.rb:589, app/controllers/api/v1/research/experiments_controller.rb:23-25 | No results or export schema exists (only the manifest schema). |
| C-23.6-01 | Statistical integrity: independent units, CIs, report negative results | `IMPLEMENTED` | packages/intelligence/src/researchLab.ts:227; packages/intelligence/test/researchLab.test.ts:372 | Fixtures only. |
| C-23.7-01 | Research independence: agents cannot alter oracles or evaluator policy; separate environments | `IMPLEMENTED` | packages/intelligence/test/researchLab.test.ts:194; docs/ROADMAP.md (isolated research tenant planned) | No isolated research tenant exists. |
| C-24-01 | Observatory: list and inspect manifests and recorded results | `INTEGRATED` | apps/manager-web/src/features/research/ResearchPage.tsx:242-301; apps/manager-web/src/__tests__/intelligence.test.tsx | Shows whatever the `results` hash contains. |
| C-24-02 | Observatory: create experiments, choose datasets/baselines, traces, sequential performance, predictions vs outcomes, CIs, export | `NOT_STARTED` | ResearchPage.tsx is read-only (no mutation hook in apps/manager-web/src/api/queries.ts:572); no export endpoint (packages/intelligence/src/researchLab.ts:807 exports JSON in-process only) |  |
| C-24-03 | Simulated or demonstration values labelled; no fabricated improvement curves | `IMPLEMENTED` | ResearchPage.tsx:297-301; services/core-api/app/controllers/api/v1/research/experiments_controller.rb:23-25 | No charts exist; but the API accepts arbitrary results with no origin label. |

## Constitution 27-31 - Roadmap acceptance, quality gates, success criteria

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| C-27.0-01 | Phase 0: a developer can start the project and run foundational checks from documented commands | `INTEGRATED` | bin/setup; bin/dev; bin/check; docs/runbooks/LOCAL_DEVELOPMENT.md; .github/workflows/ci.yml | Not re-run for this document. |
| C-27.1-01 | Phase 1: real blueprint imported and inspected without a hardcoded frontend hierarchy | `END_TO_END_VERIFIED` | services/core-api/test/models/organizations/blueprint_importer_test.rb; services/core-api/test/integration/api/organization_test.rb | Derived blueprint (C-3.2-02). |
| C-27.2-01 | Phase 2: a Golden Path yields a usable project with real quality checks | `END_TO_END_VERIFIED` | packages/standards/test/goldenPath.e2e.test.ts; .github/workflows/ci.yml:101-132 |  |
| C-27.3-01 | Phase 3: Work Order follows a validated, auditable lifecycle with failure and cancellation handling | `END_TO_END_VERIFIED` | services/core-api/test/models/work_management/lifecycle_test.rb:14,71; operations_api_test.rb:39 | Cancellation of running work is Temporal-side only (C-5.4-06). |
| C-27.4-01 | Phase 4: a real agent performs a bounded task and produces an independently verified artifact | `LIVE_VERIFIED` | services/workflow-worker/src/activities.ts:282-394; docs/IMPLEMENTATION_STATUS.md (WO-0001, WO-0002) | Supervised only. |
| C-27.5-01 | Phase 5: a request results in an accepted software deliverable with traceable evidence and costs | `LIVE_VERIFIED` | docs/IMPLEMENTATION_STATUS.md (WO-0001/WO-0002 accepted by an independent reviewer); services/workflow-worker/src/activities.ts:440-470 | Requests were entered by an operator, not a customer. |
| C-27.6-01 | Phase 6: at least two companies collaborate on a real deliverable | `NOT_STARTED` | No cross-company run recorded; no test references requesting_company; internal_chargeback never produced | docs/IMPLEMENTATION_STATUS.md marks cross-company Work Orders done. |
| C-27.7-01 | Phase 7: a real workflow is visible through both the Living World and the Operations Network | `INTEGRATED` | apps/manager-web/src/features/world/WorldDualViewPage.tsx; services/core-api/app/models/world/projection_builder.rb | Long runs show stale (C-6.4-04); interactions have no producer (C-17.5-02). |
| C-27.8-01 | Phase 8: an observed episode yields an evidence-linked consequence record that informs a later controlled task | `IMPLEMENTED` | Capture: packages/execution/test/pipeline.test.ts:332 (observed_after). Informing a later task: not wired (activities.ts:210 memoryMode none) |  |
| C-27.9-01 | Phase 9: a candidate experience is evaluated, promoted or rejected, and tested on held-out work | `IMPLEMENTED` | packages/intelligence/test/ved.test.ts:123,211; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:24 | Fixture data only. |
| C-27.10-01 | Phase 10: identify a capability gap, compare alternatives, execute an authorized reversible intervention | `IMPLEMENTED` | packages/intelligence/test/orgEvolution.test.ts:90-217; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:135 | No intervention is executed. |
| C-27.11-01 | Phase 11: same protocol run across controlled conditions with reproducible results | `IMPLEMENTED` | packages/intelligence/test/researchLab.test.ts | No run harness. |
| C-27.12-01 | Phase 12: scaling decisions backed by measurements | `DEFERRED_BY_CONSTITUTION` | docs/ROADMAP.md (Milestone 12) | SSE and code splitting done (ADR-0015); rest not started. |
| C-28-01 | Engineering gates: build, lint, format, types, unit, integration, e2e, migration, dependency security, secret scan | `INTEGRATED` | .github/workflows/ci.yml:17-157; bin/check | No JavaScript dependency audit, no formatter check, no browser e2e for manager-web. |
| C-28-02 | Architecture gates: ownership, no cross-tenant access, justified changes | `INTEGRATED` | docs/architecture/MODULE_BOUNDARIES.md; services/core-api/test/models/governance/integrity_test.rb:37 | No automated circular-dependency check. |
| C-28-03 | UX gates: accessibility, responsive behavior, accurate realtime state, no fake operational data | `INTEGRATED` | apps/manager-web/src/__tests__ (jsdom); services/core-api/test/models/world/projection_builder_test.rb:35 | No browser, accessibility or rendering-performance tests. |
| C-30-01 | Persistent implementation status maintained in the repository | `INTEGRATED` | docs/IMPLEMENTATION_STATUS.md | Several claims are inaccurate (see GAP_REGISTER). |
| C-31-01 | Enterprise success: AI companies perform useful work | `LIVE_VERIFIED` | docs/IMPLEMENTATION_STATUS.md (WO-0001, WO-0002) | One company, two small Work Orders in a sandbox repository. |
| C-31-02 | Intelligence success: agents learn from verified experience; repeated failures decrease; efficiency improves | `NOT_STARTED` | No retrieval in any run; no measurement |  |
| C-31-03 | Organizational success: gaps detected, adaptation evidence-guided, complexity reduced | `NOT_STARTED` | Org evolution never applied (C-14.4-02) |  |
| C-31-04 | Research success: reproducible experiments, measured transfer, defensible results | `NOT_STARTED` | No experiment has been executed |  |

## Amendment v1.3 - Continual experiential intelligence (items not already traced under Constitution 10-13)

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| A-4-01 | Explicit evidence levels; stronger claims need suitable evidence | `END_TO_END_VERIFIED` | packages/contracts/examples/invariant-violations/experience-episode.v1/agent-asserted-cause-without-tool-evidence.json; services/core-api/test/models/governance/experience_invariants_test.rb:110 |  |
| A-5-01 | Experience preserves references to original evidence, not only summaries | `INTEGRATED` | packages/contracts/schemas/experience/experience-episode.v1.schema.json (evidence array with digests); packages/execution/src/pipeline.ts:1040-1110 |  |
| A-6-01 | No unsupported causal edges from LLM speculation | `END_TO_END_VERIFIED` | packages/contracts/src/experience.ts:174; services/core-api/lib/aeos/experience_invariants.rb:123; packages/execution/test/pipeline.test.ts:332 |  |
| A-8-01 | Lesson lifecycle candidate -> evaluated -> verified -> promoted -> monitored -> deprecated/retired through the API | `END_TO_END_VERIFIED` | services/core-api/app/models/experience/lesson_manager.rb:8-16; services/core-api/test/integration/api/intelligence_and_world_api_test.rb:24 | Evidence check is shape-only (C-12.3-02). |
| A-8-02 | Lesson version history and rollback | `IMPLEMENTED` | packages/intelligence/src/ved.ts:923 (getVersionHistory); Rails keeps a version column only (services/core-api/db/schema.rb:310-330) |  |
| A-9-01 | Retrieve few experiences by similarity, dependency, mechanism, environment, evidence quality, usefulness, negative-transfer risk, token cost, scope; progressive disclosure | `IMPLEMENTED` | packages/intelligence/src/cee.ts:1812; packages/intelligence/test/cee.test.ts:493,647,672 | Not used by any run (C-12.6-01). |
| A-9-02 | Measure whether a retrieved experience actually improved the outcome | `NOT_STARTED` | No usefulness tracking: experience_refs is always empty (packages/execution/src/pipeline.ts:614) |  |
| A-11-01 | Model Capability and Adaptive Agent tracks never conflated; no product-vs-product model ranking | `IMPLEMENTED` | packages/intelligence/test/researchLab.test.ts:98,194; docs/research/EXPERIMENT_PROTOCOL.md:96-115 |  |
| A-12-01 | Experiments A (experience helps), B (consequence awareness helps), C (longitudinal efficiency) defined with controls | `CONTRACT_ONLY` | docs/research/EXPERIMENT_PROTOCOL.md:54-95 (draft, not locked); no experiment run |  |
| A-13-01 | Org evolution may use verified experience as input but must never authorize changes alone | `IMPLEMENTED` | services/core-api/app/models/evolution/proposal_manager.rb:95-102 (approval required); organization-change-proposal.v1 evidence_refs | No automated link from episodes to proposals. |
| A-14-01 | NOW set: ADR, versioned episode schema, rules/skills/knowledge/experience separation, provenance, metadata, minimal capture | `INTEGRATED` | docs/adr/0012-continual-experiential-intelligence.md; packages/contracts/schemas/experience; services/core-api/app/models/experience/episode_recorder.rb |  |
| A-14-02 | No empty services, unnecessary tables or placeholder UI | `INTEGRATED` | apps/manager-web/src/layout/nav.ts; AGENTS.md |  |
| A-15-01 | Quality gates: schema validity, event compatibility, referential integrity, tenant isolation, authorization, provenance, observed-vs-verified, cost attribution, history preservation | `END_TO_END_VERIFIED` | services/core-api/test/models/governance/integrity_test.rb:37; contract_compatibility_test.rb:23-48; append_only_guard_test.rb:10; services/core-api/test/integration/api/authorization_test.rb:66 |  |
| A-15-02 | No unbounded AI loops or automatic memory promotion | `INTEGRATED` | services/workflow-worker/src/workflows.ts:21-24 (no auto-retry of agent sessions); packages/execution/src/claudeCode.ts:151 (--max-turns); no code promotes lessons automatically |  |

## Master implementation prompt v1.0 - items not already traced above

| ID | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|
| M-8.2-01 | Scoped memory (agent, project, department, company, holding) with episodic, semantic, procedural, verified-skill, policy-lesson types | `NOT_STARTED` | Experience visibility is only work_order/company/enterprise (packages/intelligence/src/cee.ts:19) |  |
| M-8.3-01 | Agent learning pipeline: opportunity, research, practice, evaluation, candidate skill, regression test, promotion, monitoring | `NOT_STARTED` | No code (see C-2.1-01, C-13.1-01) |  |
| M-9.4-01 | Event history stored so activity views can be replayed after a browser reconnects | `CONTRACT_ONLY` | services/core-api/db/schema.rb:440 (outbox_events retained); no replay read path (see C-17.6-02) |  |
| M-9.4-02 | Demo simulation isolated from operational state and explicitly labelled | `INTEGRATED` | apps/manager-web/src/features/world/WorldDualViewPage.tsx:180-198; packages/contracts/schemas/world/visual-state-projection.v1.schema.json | No demo mode exists in production code paths. |
| M-10.4-01 | Per-agent and per-company budgets | `NOT_STARTED` | Only Work Order budgets exist (services/core-api/app/models/work_management/work_order.rb:17-25) |  |
| M-11.6-01 | Machine-readable experiment records exportable for publication | `IMPLEMENTED` | packages/intelligence/src/researchLab.ts:807 (exportBenchmarkReportJson) | No endpoint or UI action. |
| M-12.1-01 | Core entities AgentVersion, AgentSkill, Task, TaskDependency, Runner, Artifact, Evaluation, LearningExperiment | `NOT_STARTED` | Absent from services/core-api/db/schema.rb (present: Enterprise, Company, org units, Agent, Capability, WorkOrder, AgentRun, AgentInteraction, ExecutionBackend, proposals, Approval, UsageEvent, AuditEvent) |  |
