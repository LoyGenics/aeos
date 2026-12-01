# AEOS v1.0 release-critical requirement matrix

Generated on 2026-12-01 from [TRACEABILITY.md](../TRACEABILITY.md) for the v1.0 release candidate (branch `codex/aeos-v5`, draft PR #2). Scope is frozen to the Constitution, the v5 directive and the v5.1 completion directive; this matrix adds no requirement. Status vocabulary and evidence are those of the traceability matrix; this file only assigns each row a release class.

| Release class | Rows | Of which `INTEGRATED` or stronger |
|---|---|---|
| Required for v1.0 | 205 | 205 |
| Operational acceptance requiring the owner | 12 | 7 |
| Scientific validation | 22 | 14 |
| Post-release improvements | 37 | 0 |
| Explicitly deferred by the Constitution | 8 | 0 |

Total rows: 284. Engineering completion for v1.0 is the share of "Required for v1.0" rows that are `INTEGRATED` or stronger. Operational acceptance and scientific validation are reported separately and are not complete.

## Required for v1.0

Engineering must be complete for the release. Every row here is `INTEGRATED` or stronger.

| ID | Requirement | Status |
|---|---|---|
| C-1.2-01 | Constitution stored verbatim as a versioned project document | `INTEGRATED` |
| C-1.2-02 | Concise root agent instructions with invariants, commands, navigation | `INTEGRATED` |
| C-1.2-03 | Living documentation synchronized with implementation (status, architecture, event catalog, threat model, asset pipeline, org evolution) | `INTEGRATED` |
| C-1.3-01 | Significant exceptions and interpretations recorded in ADRs | `INTEGRATED` |
| C-2.4-01 | Never invent usage, cost, results; distinguish actual, estimated, allocated, unknown | `INTEGRATED` |
| C-3.1-01 | Hierarchy: holding, subsidiaries, CEOs, departments, AI employees, agent execution instances | `END_TO_END_VERIFIED` |
| C-3.1-02 | Each subsidiary has its own CEO | `END_TO_END_VERIFIED` |
| C-3.2-01 | 12 initial subsidiaries, 7 executive domains, 23 offices, 109 departments imported, not hardcoded in UI | `END_TO_END_VERIFIED` |
| C-3.3-01 | Reporting lines, position assignment, capability ownership modelled separately | `END_TO_END_VERIFIED` |
| C-3.3-04 | Temporary teams as an organizational relationship | `END_TO_END_VERIFIED` |
| C-3.3-03 | Reporting relationships never grant unrestricted data access | `END_TO_END_VERIFIED` |
| C-3.4-01 | Professional role catalogue, critical roles, coverage gaps reported | `END_TO_END_VERIFIED` |
| C-3.4-02 | BA clarifies and defines acceptance criteria; Architect designs; Engineer implements; QA verifies independently | `LIVE_VERIFIED` |
| C-4.1-01 | Persistent agent identity separate from runtime Agent Run | `END_TO_END_VERIFIED` |
| C-4.1-03 | Idle employees do not consume tokens | `INTEGRATED` |
| C-4.2-01 | Training requests and promotion on verified performance | `INTEGRATED` |
| C-4.3-01 | Track accepted-task rate, quality, rework, regression, reliability, cost efficiency, learning transfer per agent | `INTEGRATED` |
| C-4.3-02 | Recognition without perverse incentives; no cross-profession single score | `INTEGRATED` |
| C-5.1-01 | Modular control plane, separate execution plane, no backend per subsidiary or per agent | `INTEGRATED` |
| C-5.2-01 | Human Manager UI in React + TypeScript | `INTEGRATED` |
| C-5.2-02 | Operations Network on React Flow + ELK.js | `INTEGRATED` |
| C-5.2-03 | Evaluate PixiJS for the Living World | `INTEGRATED` |
| C-5.2-05 | Rails control plane on PostgreSQL | `END_TO_END_VERIFIED` |
| C-5.2-07 | Temporal for durable workflows | `INTEGRATED` |
| C-5.2-08 | TypeScript agent runtime | `INTEGRATED` |
| C-5.2-11 | OpenTelemetry telemetry | `INTEGRATED` |
| C-5.2-12 | OpenAPI and versioned JSON Schema contracts with enforced conformance | `END_TO_END_VERIFIED` |
| C-5.2-13 | Docker Compose local development | `INTEGRATED` |
| C-5.3-01 | Bounded contexts: Identity, Organizations, Workforce, Capabilities, Work Management, Governance, Finance, Standards, Experience, Evolution | `INTEGRATED` |
| C-5.3-02 | Contexts Customer Intake, Knowledge Registry, Federation, Delivery and Acceptance | `END_TO_END_VERIFIED` |
| C-5.3-03 | Control plane owns state; no long model runs inside HTTP handlers | `INTEGRATED` |
| C-5.4-01 | Dependency management between Work Orders/tasks | `END_TO_END_VERIFIED` |
| C-5.4-02 | Runner registration and capability advertisement | `INTEGRATED` |
| C-5.4-03 | Tool authorization enforced outside the model | `LIVE_VERIFIED` |
| C-5.4-04 | Workspace isolation: per-run worktree, one writer | `LIVE_VERIFIED` |
| C-5.4-05 | Artifact capture (patch, digest, commit, pinned revision ref) | `INTEGRATED` |
| C-5.4-06 | Cancellation | `INTEGRATED` |
| C-5.4-07 | Recovery of interrupted dispatch; no automatic retry of agent sessions | `INTEGRATED` |
| C-5.4-08 | Budget enforcement: wall-clock timeout | `INTEGRATED` |
| C-5.4-09 | Budget enforcement: cost, token and tool-call limits; Work Order budget reaching the run | `INTEGRATED` |
| C-5.4-10 | Execution telemetry attributed to runs | `INTEGRATED` |
| C-5.7-01 | Avoid Kubernetes, Kafka, graph DB, vector DB, service mesh initially | `INTEGRATED` |
| C-5.7-02 | Transactional outbox for operational events | `INTEGRATED` |
| C-5.7-03 | Event consumers idempotent | `INTEGRATED` |
| C-6.1-01 | AgentSessionAdapter contract and implementation | `LIVE_VERIFIED` |
| C-6.1-02 | ModelExecutionAdapter contract and implementation | `INTEGRATED` |
| C-6.2-01 | Backends described by capabilities (auth, models, modes, streaming, telemetry, rate limits, quota, security) | `END_TO_END_VERIFIED` |
| C-6.2-02 | Do not pretend providers are equivalent; honest probing | `LIVE_VERIFIED` |
| C-6.4-01 | BYOR: registration, authentication, discovery, capability advertisement | `INTEGRATED` |
| C-6.4-02 | BYOR: Work Order reception | `INTEGRATED` |
| C-6.4-03 | BYOR: isolated workspace, authorized execution, event stream, artifacts, verification, cleanup | `LIVE_VERIFIED` |
| C-6.4-04 | BYOR: disconnection handling and liveness | `INTEGRATED` |
| C-6.4-05 | Provider credentials stay in the local authenticated environment | `INTEGRATED` |
| C-6.4-06 | Security boundary beyond a git worktree for untrusted code (container/microVM/remote) | `LIVE_VERIFIED` |
| C-6.5-01 | Portable task state independent of provider session history | `INTEGRATED` |
| C-6.6-01 | Deterministic backend routing by capability, sensitivity, availability | `INTEGRATED` |
| C-6.6-02 | Learned routing and routing on quota, cost, latency, historical performance | `INTEGRATED` |
| C-7.1-01 | Work Order entity: requester, company, owner, requirements, acceptance criteria, capabilities, budget, risk, approvals, execution refs | `END_TO_END_VERIFIED` |
| C-7.1-02 | Dependencies, deadline and deliverables enforced or linked to evidence | `INTEGRATED` |
| C-7.1-03 | Parent-child Work Orders with delegation-depth cap | `INTEGRATED` |
| C-7.1-04 | Inter-company requests (requesting company as a formal contract) | `END_TO_END_VERIFIED` |
| C-7.2-01 | Validated state machine incl. blocked, failed, cancelled, rejected, rework_required | `END_TO_END_VERIFIED` |
| C-7.2-02 | Transitions authorized and auditable | `END_TO_END_VERIFIED` |
| C-7.2-03 | Transitions idempotent where applicable | `INTEGRATED` |
| C-7.3-02 | BA clarification loop with the requester | `INTEGRATED` |
| C-7.4-01 | Pipeline BA -> Architect -> Engineer -> Independent QA with real repository operations | `LIVE_VERIFIED` |
| C-7.4-03 | Delivery stage: hand accepted work to the requester | `END_TO_END_VERIFIED` |
| C-7.4-04 | QA verifies real outputs and tests; an LLM completion claim is never sufficient | `LIVE_VERIFIED` |
| C-7.4-05 | Acceptance only by an independent reviewer | `END_TO_END_VERIFIED` |
| C-7.5-01 | Cross-company capability discovery | `END_TO_END_VERIFIED` |
| C-7.6-01 | Scheduled and event-triggered Work Orders | `INTEGRATED` |
| C-7.6-02 | Duplicate-run prevention and spend caps for recurring work | `END_TO_END_VERIFIED` |
| C-8.2-01 | Policies, rules, skills, golden paths held as distinct registry concepts | `END_TO_END_VERIFIED` |
| C-8.3-01 | Source provenance recorded for standards | `INTEGRATED` |
| C-8.4-01 | Canonical Standards Registry: versions, deprecation, rollback, ownership, verification status | `END_TO_END_VERIFIED` |
| C-8.5-01 | Standards Compiler emits AGENTS.md, CLAUDE.md, skills, lock | `INTEGRATED` |
| C-8.5-02 | Resolved standards and skills compiled into each agent worktree with the lock pinned | `INTEGRATED` |
| C-8.6-01 | Rails and React/TypeScript standards with enforced quality gates | `INTEGRATED` |
| C-8.6-03 | Golden path produces a usable project with real quality checks | `END_TO_END_VERIFIED` |
| C-8.8-02 | Restrictions enforced by software and permissions, not only prompts | `INTEGRATED` |
| C-8.8-03 | Skill evaluators on live outputs | `INTEGRATED` |
| C-9.2-01 | Context packet assembled per run and pinned (digest in run record and metadata) | `INTEGRATED` |
| C-9.2-02 | Agents receive the smallest sufficient authorized context (policies, requirements, criteria, rules, skills, code, ADRs, experience, state) | `LIVE_VERIFIED` |
| C-9.3-01 | Codebase-aware retrieval: exact, keyword, symbol, import, test discovery, git history | `INTEGRATED` |
| C-9.4-01 | Context Budget Planner with protected policy/work-order layers | `INTEGRATED` |
| C-9.5-01 | Track cache reads/writes from provider telemetry only | `INTEGRATED` |
| C-9.5-02 | Stable-prefix separation and cache hints | `INTEGRATED` |
| C-9.6-01 | Checkpoint compaction preserving evidence links | `INTEGRATED` |
| C-9.7-01 | Compact structured handoff between agents instead of transcripts | `INTEGRATED` |
| C-9.8-01 | Shared learning deduplication and contradiction detection | `INTEGRATED` |
| C-9.9-01 | Track input/output/cached tokens, tool, retrieval, learning, evaluation cost, latency | `INTEGRATED` |
| C-9.9-02 | Primary objective metric: total cost per accepted deliverable | `INTEGRATED` |
| C-10.2-01 | System-level learning first; never claim stored memory changes proprietary model weights | `INTEGRATED` |
| C-11.1-01 | CEE subsystem (graph, prediction scoring, retrieval) available to the runtime | `INTEGRATED` |
| C-11.2-01 | Capture real execution episodes (state, revision, prediction, action, result, tests, errors, regressions, verification, artifacts, usage) | `LIVE_VERIFIED` |
| C-11.2-02 | No secrets, customer data or hidden reasoning stored in experience | `INTEGRATED` |
| C-11.3-01 | Evidence classes; temporal order is not causation | `END_TO_END_VERIFIED` |
| C-11.4-01 | Causal validation by before/after comparison | `INTEGRATED` |
| C-11.4-02 | Controlled patch reversal of a regressing change | `INTEGRATED` |
| C-11.5-01 | Versioned, sealed, append-only ExperienceEpisode contract | `END_TO_END_VERIFIED` |
| C-11.6-01 | Experience Graph relation types and multi-step chains | `INTEGRATED` |
| C-11.7-01 | Pre-action impact prediction recorded and receipted before mutation, scaled to risk | `LIVE_VERIFIED` |
| C-11.7-02 | Prediction accuracy scored from stored predictions | `INTEGRATED` |
| C-12.2-01 | Distillation levels L0-L3 represented with version history | `END_TO_END_VERIFIED` |
| C-12.3-01 | Candidate lesson extraction from episodes | `INTEGRATED` |
| C-12.3-03 | Promotion only through a reviewed registry change, never runtime | `END_TO_END_VERIFIED` |
| C-12.4-01 | Preserve failed attempts as structured negative experience | `INTEGRATED` |
| C-12.5-01 | Generalizable principles and cross-technology transfer | `INTEGRATED` |
| C-12.7-01 | Knowledge portfolio: versions, provenance, usage, performance impact, deprecation | `INTEGRATED` |
| C-12.8-01 | Prevent self-reinforcing errors: separate generation, verification, promotion; held-out data; protect evaluators | `INTEGRATED` |
| C-13.1-01 | AI Academy: coordinated learning, training, shared learning, skill lifecycle | `INTEGRATED` |
| C-13.2-01 | Technology Radar over authorized sources with relevance/risk/cost evaluation | `LIVE_VERIFIED` |
| C-13.2-02 | Technology Radar security advisories and relevance, risk, expected value and upgrade-effort evaluation | `LIVE_VERIFIED` |
| C-13.4-01 | Detect negative transfer, obsolete and contradictory knowledge, capability regression | `INTEGRATED` |
| C-14.1-01 | Capability-gap detection through the 10 ordered alternatives | `END_TO_END_VERIFIED` |
| C-14.2-01 | Organization Change Proposal contract and persistence | `END_TO_END_VERIFIED` |
| C-14.3-01 | Independent cross-functional review before synthesis | `END_TO_END_VERIFIED` |
| C-14.4-01 | Lifecycle proposed -> review -> pilot -> active -> reassessment -> merged/retired with history | `END_TO_END_VERIFIED` |
| C-14.4-02 | Applying approved changes: create/merge/retire units, reassign agents, transfer responsibilities | `END_TO_END_VERIFIED` |
| C-14.5-01 | Anti-sprawl measurement (duplication, overlap, utilization, overhead, idle roles, expired teams) | `INTEGRATED` |
| C-14.6-01 | New subsidiary needs explicit human authorization and Holding-level approval | `END_TO_END_VERIFIED` |
| C-14.6-02 | Reversible low-risk changes within delegated budgets; temporary specialists and pilots | `END_TO_END_VERIFIED` |
| C-15.1-01 | Living World and Operations Network share one state and logic | `END_TO_END_VERIFIED` |
| C-15.1-02 | Visualization never conceals or fabricates operational state | `INTEGRATED` |
| C-16.1-01 | Three visual concepts explored; human selects before commitment | `INTEGRATED` |
| C-16.2-01 | Functional prototypes for the strongest directions, compared on listed criteria | `INTEGRATED` |
| C-16.3-01 | No fake charts, nonfunctional controls or empty pages | `INTEGRATED` |
| C-17.1-01 | Levels 1-2: enterprise world and company interior | `INTEGRATED` |
| C-17.1-02 | Level 3: department workspace scene | `INTEGRATED` |
| C-17.1-03 | Level 4: agent inspection of actual operational identity | `INTEGRATED` |
| C-17.2-01 | Persistent character identity bound to Agent ID | `END_TO_END_VERIFIED` |
| C-17.5-01 | Backend events mapped deterministically to visual states, no fabrication | `END_TO_END_VERIFIED` |
| C-17.5-02 | Collaboration visuals from actual agent interactions | `INTEGRATED` |
| C-17.6-01 | Pan, zoom, navigate, select, search, open Work Order, switch to Operations Network | `INTEGRATED` |
| C-17.6-02 | Historical event inspection and replay | `INTEGRATED` |
| C-17.7-01 | World evolves with authorized organizational changes, with historical replay | `INTEGRATED` |
| C-17.8-01 | Visual representation of learning (activities, capabilities, failed attempts, transfer, career) | `INTEGRATED` |
| C-17.9-01 | Separate authoritative state, projections, scene, assets, identity mapping, interaction, panels | `INTEGRATED` |
| C-17.10-01 | Reduced motion, keyboard navigation, accessible overlays, non-animated alternatives | `INTEGRATED` |
| C-17.11-01 | First vertical slice: clickable agents, inspection, real execution state, Work Order visualization, link to Operations Network | `INTEGRATED` |
| C-18.1-01 | Waterfall network Holding -> Company -> Department -> Agent with expand/collapse and search | `INTEGRATED` |
| C-18.1-02 | Network pan/zoom, focus mode, performance inspection, historical replay | `INTEGRATED` |
| C-18.2-01 | Distinct Organization, Work Dependency and Interaction graphs | `INTEGRATED` |
| C-18.2-02 | Experience Graph as a fourth graph | `INTEGRATED` |
| C-18.3-01 | Agent Inspector: identity, portrait, role, company, department, status, current Work Order, collaborators | `INTEGRATED` |
| C-18.3-02 | Agent Inspector: backend, model, tools, selected skills, experience, usage, cost, performance, learning, artifacts, evidence | `INTEGRATED` |
| C-18.4-01 | Navigation pages: overview, world, network, org explorer, work orders, workforce, connections, standards, experience, evolution, FinOps, research, approvals, audit | `INTEGRATED` |
| C-18.4-02 | Customer Management, Technology Radar and Settings pages | `INTEGRATED` |
| C-18.5-01 | Unified design system: tokens, typography, spacing, states, light/dark/system | `INTEGRATED` |
| C-18.6-01 | Truthful realtime state: authoritative events, liveness, stale/unknown shown honestly | `END_TO_END_VERIFIED` |
| C-19.1-02 | Least-privilege enterprise/company scoping with 404 hiding | `END_TO_END_VERIFIED` |
| C-19.1-03 | Authorization on customer, project, Work Order, data classification, tool, risk | `INTEGRATED` |
| C-19.2-01 | Sandbox controlling filesystem, network, secrets, resources for untrusted code | `LIVE_VERIFIED` |
| C-19.2-02 | Document the guarantees of each execution mode | `INTEGRATED` |
| C-19.3-01 | High-risk actions need human authorization or independent review | `END_TO_END_VERIFIED` |
| C-19.3-02 | No agent approves its own high-risk action | `END_TO_END_VERIFIED` |
| C-19.4-01 | Untrusted content treated as data; validated tool parameters; controlled exfiltration | `INTEGRATED` |
| C-19.5-01 | Runaway protection: retry, rework, delegation-depth limits | `END_TO_END_VERIFIED` |
| C-19.5-02 | Token/cost/tool-call/sub-agent/learning/organization-change budgets; emergency cancellation | `INTEGRATED` |
| C-19.5-03 | Sub-agent budgets and emergency cancellation | `INTEGRATED` |
| C-19.6-01 | Episode access scoped by company/visibility and classification | `INTEGRATED` |
| C-19.6-02 | Data-rights review (ownership, consent, licensing, retention) before reuse | `INTEGRATED` |
| C-20.1-01 | Versioned event contracts with ids, correlation and scope; no sensitive payloads | `END_TO_END_VERIFIED` |
| C-20.1-02 | Events for agent interactions and skill changes | `INTEGRATED` |
| C-20.2-01 | Traceability: Work Order -> Run -> Episode (timeline, evidence) -> Lesson | `END_TO_END_VERIFIED` |
| C-20.3-01 | Usage ledger attributable to enterprise, company, org unit, agent, Work Order, run; measurement classes separated | `END_TO_END_VERIFIED` |
| C-20.3-02 | Summaries by department and agent; local compute, GPU, storage, learning, evaluation, rework cost kinds | `INTEGRATED` |
| C-20.4-01 | Event timelines and execution inspection | `INTEGRATED` |
| C-20.4-02 | Metrics, traces, runner health, budget alerts | `INTEGRATED` |
| C-27.0-01 | Phase 0: a developer can start the project and run foundational checks from documented commands | `INTEGRATED` |
| C-27.1-01 | Phase 1: real blueprint imported and inspected without a hardcoded frontend hierarchy | `END_TO_END_VERIFIED` |
| C-27.2-01 | Phase 2: a Golden Path yields a usable project with real quality checks | `END_TO_END_VERIFIED` |
| C-27.3-01 | Phase 3: Work Order follows a validated, auditable lifecycle with failure and cancellation handling | `END_TO_END_VERIFIED` |
| C-27.4-01 | Phase 4: a real agent performs a bounded task and produces an independently verified artifact | `LIVE_VERIFIED` |
| C-27.5-01 | Phase 5: a request results in an accepted software deliverable with traceable evidence and costs | `LIVE_VERIFIED` |
| C-27.6-01 | Phase 6: at least two companies collaborate on a real deliverable | `END_TO_END_VERIFIED` |
| C-27.7-01 | Phase 7: a real workflow is visible through both the Living World and the Operations Network | `INTEGRATED` |
| C-27.8-01 | Phase 8: an observed episode yields an evidence-linked consequence record that informs a later controlled task | `INTEGRATED` |
| C-27.9-01 | Phase 9: a candidate experience is evaluated, promoted or rejected, and tested on held-out work | `END_TO_END_VERIFIED` |
| C-27.10-01 | Phase 10: identify a capability gap, compare alternatives, execute an authorized reversible intervention | `END_TO_END_VERIFIED` |
| C-28-01 | Engineering gates: build, lint, format, types, unit, integration, e2e, migration, dependency security, secret scan | `INTEGRATED` |
| C-28-02 | Architecture gates: ownership, no cross-tenant access, justified changes | `INTEGRATED` |
| C-28-03 | UX gates: accessibility, responsive behavior, accurate realtime state, no fake operational data | `INTEGRATED` |
| C-30-01 | Persistent implementation status maintained in the repository | `INTEGRATED` |
| C-31-01 | Enterprise success: AI companies perform useful work | `LIVE_VERIFIED` |
| C-31-02 | Intelligence success: agents learn from verified experience; repeated failures decrease; efficiency improves | `INTEGRATED` |
| C-31-03 | Organizational success: gaps detected, adaptation evidence-guided, complexity reduced | `INTEGRATED` |
| C-31-04 | Research success: reproducible experiments, measured transfer, defensible results | `INTEGRATED` |
| A-4-01 | Explicit evidence levels; stronger claims need suitable evidence | `END_TO_END_VERIFIED` |
| A-5-01 | Experience preserves references to original evidence, not only summaries | `INTEGRATED` |
| A-6-01 | No unsupported causal edges from LLM speculation | `END_TO_END_VERIFIED` |
| A-8-01 | Lesson lifecycle candidate -> evaluated -> verified -> promoted -> monitored -> deprecated/retired through the API | `END_TO_END_VERIFIED` |
| A-8-02 | Lesson version history and rollback | `END_TO_END_VERIFIED` |
| A-9-01 | Retrieve few experiences by similarity, dependency, mechanism, environment, evidence quality, usefulness, negative-transfer risk, token cost, scope; progressive disclosure | `INTEGRATED` |
| A-9-02 | Measure whether a retrieved experience actually improved the outcome | `INTEGRATED` |
| A-11-01 | Model Capability and Adaptive Agent tracks never conflated; no product-vs-product model ranking | `INTEGRATED` |
| A-13-01 | Org evolution may use verified experience as input but must never authorize changes alone | `END_TO_END_VERIFIED` |
| A-14-01 | NOW set: ADR, versioned episode schema, rules/skills/knowledge/experience separation, provenance, metadata, minimal capture | `INTEGRATED` |
| A-14-02 | No empty services, unnecessary tables or placeholder UI | `INTEGRATED` |
| A-15-01 | Quality gates: schema validity, event compatibility, referential integrity, tenant isolation, authorization, provenance, observed-vs-verified, cost attribution, history preservation | `END_TO_END_VERIFIED` |
| A-15-02 | No unbounded AI loops or automatic memory promotion | `INTEGRATED` |
| M-9.4-01 | Event history stored so activity views can be replayed after a browser reconnects | `INTEGRATED` |
| M-9.4-02 | Demo simulation isolated from operational state and explicitly labelled | `INTEGRATED` |
| M-10.4-01 | Per-agent and per-company budgets | `INTEGRATED` |
| M-11.6-01 | Machine-readable experiment records exportable for publication | `INTEGRATED` |

## Operational acceptance requiring the owner

Engineering is done or blocked only by something the owner supplies; the real-world check is in [OWNER_ACCEPTANCE.md](OWNER_ACCEPTANCE.md).

| ID | Requirement | Status | Owner step |
|---|---|---|---|
| C-2.1-01 | Agents may grow capabilities beyond their initial stack via discovery, practice, evaluation, versioned promotion, monitoring | `INTEGRATED` | A skill grows through practice and an independent held-out assessment (checklist B) |
| C-3.2-02 | Import the canonical ai_enterprise_org_blueprint_v0_3.json if available; never invent departments | `BLOCKED_EXTERNAL` | Owner supplies the canonical blueprint v0.3 JSON |
| C-4.1-02 | Identity carries evidence-backed skills and a versioned capability profile | `INTEGRATED` | Same as C-2.1-01 (checklist B) |
| C-6.1-03 | Direct-model backends: OpenAI, Anthropic API, Gemini/Vertex, local inference | `INTEGRATED` | HTTP providers need owner keys and spend limits for a live check (checklist C) |
| C-6.1-04 | Agent backends beyond Claude Code (Codex, Antigravity, AEOS-native runtime) | `BLOCKED_EXTERNAL` | Codex/Gemini need an official install or login by the owner (checklist C) |
| C-6.3-01 | Subscription CLI via the official client; no credential extraction; terms verified | `LIVE_VERIFIED` | Owner decision on unattended-use terms (checklist D) |
| C-6.5-02 | Provider-to-provider handoff packages | `CONTRACT_ONLY` | Needs a second live backend first (checklist C) |
| C-7.5-02 | Formal inter-company handoff of artifacts, ownership, cost and dependencies | `CONTRACT_ONLY` | Run one real cross-company Work Order (checklist E) |
| C-12.3-02 | Independent held-out verification before a lesson is verified | `END_TO_END_VERIFIED` | An independent person verifies a lesson from a real Work Order (checklist A3) |
| C-12.6-01 | Selective experience retrieval with explicit skip_experience | `LIVE_VERIFIED` | A later related Work Order retrieves the verified lesson (checklist A4) |
| C-20.3-03 | Internal chargebacks excluded from external totals | `IMPLEMENTED` | Same as C-7.5-02 |
| M-8.3-01 | Agent learning pipeline: opportunity, research, practice, evaluation, candidate skill, regression test, promotion, monitoring | `INTEGRATED` | Same as C-2.1-01 (checklist B) |

## Scientific validation

Not a v1.0 prerequisite. No research claim is made until the locked protocol runs with an approved budget and a pinned model.

| ID | Requirement | Status |
|---|---|---|
| C-13.3-01 | Learning ROI tracked from future performance | `IMPLEMENTED` |
| C-21-01 | Systematic literature review before novelty claims | `INTEGRATED` |
| C-22.2-01 | Model Capability Track: fixed harness, tools, memory, budgets, pinned models | `BLOCKED_EXTERNAL` |
| C-22.3-01 | Adaptive Agent Track (system-level comparison) | `LIVE_VERIFIED` |
| C-22.4-01 | Organizational Track (static vs dynamic vs evidence-guided) | `IMPLEMENTED` |
| C-22.5-01 | Sequential task streams (A affects B, repair B affects C, retention, transfer) | `LIVE_VERIFIED` |
| C-22.6-01 | Report end-to-end evolution and controlled experience evaluation separately | `INTEGRATED` |
| C-22.7-01 | Metrics incl. Experience Gain, Transfer Gain, regression, paired bootstrap CI | `LIVE_VERIFIED` |
| C-22.9-01 | Benchmark curation from real work (rights review, environment, oracle, splits) | `NOT_STARTED` |
| C-22.10-01 | Benchmark governance: separate authors, developers, evaluators, hidden tasks | `IMPLEMENTED` |
| C-23.2-01 | Lock the evaluation protocol: sealed, immutable manifest | `END_TO_END_VERIFIED` |
| C-23.3-01 | Runnable baselines (no memory, fixed rules, episodic, trajectory, graph, proposed) | `INTEGRATED` |
| C-23.4-01 | Ablation studies | `NOT_STARTED` |
| C-23.5-01 | Reproducibility record incl. results | `END_TO_END_VERIFIED` |
| C-23.6-01 | Statistical integrity: independent units, CIs, report negative results | `LIVE_VERIFIED` |
| C-23.7-01 | Research independence: agents cannot alter oracles or evaluator policy; separate environments | `INTEGRATED` |
| C-24-01 | Observatory: list and inspect manifests and recorded results | `INTEGRATED` |
| C-24-02 | Observatory: create experiments, choose datasets/baselines, traces, sequential performance, predictions vs outcomes, CIs, export | `NOT_STARTED` |
| C-24-03 | Simulated or demonstration values labelled; no fabricated improvement curves | `INTEGRATED` |
| C-24-05 | Observatory shows arms, comparisons with confidence intervals, raw runs and limitations | `INTEGRATED` |
| C-27.11-01 | Phase 11: same protocol run across controlled conditions with reproducible results | `INTEGRATED` |
| A-12-01 | Experiments A (experience helps), B (consequence awareness helps), C (longitudinal efficiency) defined with controls | `IMPLEMENTED` |

## Post-release improvements

Non-blocking; the reason and the smallest next step for each row are in [GAP_REGISTER.md](../GAP_REGISTER.md).

| ID | Requirement | Status |
|---|---|---|
| C-3.3-02 | Project assignments, temporary teams, partnerships, resource ownership, approval-authority relations | `NOT_STARTED` |
| C-4.1-04 | Identity carries career history | `NOT_STARTED` |
| C-4.2-02 | Mentorship, specialization and retirement on verified performance | `NOT_STARTED` |
| C-5.2-04 | Evaluate sprite systems and Rive for character animation | `NOT_STARTED` |
| C-5.2-09 | Python (research/ML) and Rust (specialized) workers | `NOT_STARTED` |
| C-5.2-10 | S3-compatible artifact storage | `NOT_STARTED` |
| C-5.3-04 | Contexts Knowledge Registry and Federation | `NOT_STARTED` |
| C-5.6-01 | Rust and Python as first-class supported technologies | `IMPLEMENTED` |
| C-6.1-05 | Local inference backend | `NOT_STARTED` |
| C-7.1-05 | Deliverables linked to evidence | `NOT_STARTED` |
| C-7.3-01 | Customer Portal: submit, review scope/estimate, approve, track, inspect, request revisions, accept | `NOT_STARTED` |
| C-7.3-04 | Pre-approval BA-only analysis of a draft Work Order | `NOT_STARTED` |
| C-7.3-03 | Customer-specific data isolation | `NOT_STARTED` |
| C-7.4-02 | Planner stage in the pipeline | `NOT_STARTED` |
| C-8.2-02 | Knowledge: source-grounded reference registry | `NOT_STARTED` |
| C-8.6-02 | Python, Rust and infrastructure standards | `CONTRACT_ONLY` |
| C-8.8-01 | Standards evolution; untrusted external skills never become executable instructions without review | `IMPLEMENTED` |
| C-11.4-03 | Reproduction, controlled replay and counterfactual experiments | `NOT_STARTED` |
| C-11.6-02 | Experience Graph on PostgreSQL structures | `NOT_STARTED` |
| C-11.8-01 | Counterfactual problem solving | `NOT_STARTED` |
| C-12.2-02 | L3 executable capability conversion (scripts/tools replacing LLM reasoning) | `NOT_STARTED` |
| C-12.5-02 | Generalize a principle across technologies | `NOT_STARTED` |
| C-14.6-03 | Organization changes within delegated budgets | `NOT_STARTED` |
| C-17.3-01 | Character asset system: sprites, directional views, idle/walk/work animation, state indicators | `NOT_STARTED` |
| C-17.4-01 | Environment asset system with provenance, versions, licensing | `IMPLEMENTED` |
| C-17.10-02 | Benchmark rendering at representative agent counts | `NOT_STARTED` |
| C-18.4-03 | Settings page | `NOT_STARTED` |
| C-19.1-01 | Principal kinds: human, AI, service, external partner | `CONTRACT_ONLY` |
| C-19.1-04 | Authorization by customer, project and tool | `NOT_STARTED` |
| C-19.5-04 | Learning and organization-change budgets | `NOT_STARTED` |
| C-20.1-03 | Events tool.invoked, experience.observed/verified | `NOT_STARTED` |
| C-20.2-02 | Task and Artifact entities for actions, tool results, artifacts, tests | `NOT_STARTED` |
| C-20.3-04 | Producers for local compute, GPU, storage, learning, evaluation and rework cost kinds | `NOT_STARTED` |
| C-20.4-03 | core-api metrics and a runner health endpoint | `NOT_STARTED` |
| M-8.2-01 | Scoped memory (agent, project, department, company, holding) with episodic, semantic, procedural, verified-skill, policy-lesson types | `NOT_STARTED` |
| M-10.4-02 | Per-agent budgets | `NOT_STARTED` |
| M-12.1-01 | Core entities AgentVersion, AgentSkill, Task, TaskDependency, Runner, Artifact, Evaluation, LearningExperiment | `NOT_STARTED` |

## Explicitly deferred by the Constitution

Gated on later evidence by the Constitution or the roadmap.

| ID | Requirement | Status |
|---|---|---|
| C-5.2-06 | pgvector when justified | `DEFERRED_BY_CONSTITUTION` |
| C-7.7-01 | Evaluate A2A and MCP for federation | `DEFERRED_BY_CONSTITUTION` |
| C-8.7-01 | Domain standards per non-software subsidiary (Health, Finance, Media, Legal, Science) | `DEFERRED_BY_CONSTITUTION` |
| C-9.3-02 | Semantic retrieval and reranking only when measured benefit justifies | `DEFERRED_BY_CONSTITUTION` |
| C-10.2-02 | Model-level learning experiments (SFT, LoRA, distillation) | `DEFERRED_BY_CONSTITUTION` |
| C-12.2-03 | L4 model adaptation | `DEFERRED_BY_CONSTITUTION` |
| C-21.4-01 | Direction D: model adaptation research | `DEFERRED_BY_CONSTITUTION` |
| C-27.12-01 | Phase 12: scaling decisions backed by measurements | `DEFERRED_BY_CONSTITUTION` |
