# AEOS architecture overview

AEOS is an AI Enterprise Operating System: a holding company of AI subsidiaries,
departments and persistent AI employees that execute real work under enforceable
human governance — and a research platform for studying adaptive multi-agent
organizations.

Long-term architectural intent is recorded verbatim in
[PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md) (v3.0); verified built
state lives in [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md) — never
confuse the two. Requirement-level status lives in [TRACEABILITY.md](../TRACEABILITY.md) and
[GAP_REGISTER.md](../GAP_REGISTER.md); the 2026-11-26 baseline gap analysis is kept
as history in [CONSTITUTION_V3_GAP_ANALYSIS.md](CONSTITUTION_V3_GAP_ANALYSIS.md).

## Planes

```
                 Human Ultimate Administrator
                            │  (browser, same-origin)
                 ┌──────────▼───────────┐
                 │ apps/manager-web     │  React 19 · TS 6 · Vite 8
                 │ 18 navigation pages  │  Living World + Operations Network on one projection;
                 │                      │  Work Orders · Customer Requests · Lessons · Schedules ·
                 └──────────┬───────────┘  Technology Radar · AI Academy · Evolution · Research
                            │ /api/v1 (OpenAPI 3.1, cookie session + CSRF)
┌───────────────────────────▼────────────────────────────────────────┐
│ CONTROL PLANE  services/core-api  (Rails 8.1 modular monolith)       │
│  Identity · Organizations · Workforce · Capabilities · Standards ·   │
│  Governance · Work Management · Customer Intake · Execution ·        │
│  Finance · Experience · Evolution · Scheduling · Technology Radar ·  │
│  Research · Academy · World (projection) · Operations Network (ro)   │
│  PostgreSQL 18 = source of truth · transactional outbox (25 events)  │
└───────────────┬──────────────────────────────┬─────────────────────┘
                │ SSE: world projection         │ HTTP + service principal token
     ┌──────────▼─────────┐          ┌──────────▼──────────────────────────────┐
     │ browser (Living    │          │ EXECUTION PLANE                          │
     │ World, Operations  │          │ services/workflow-worker (Temporal       │
     │ Network, trace)    │          │ workflows, dispatcher, scheduler,        │
     └────────────────────┘          │ radar scans, run heartbeat)              │
                                     │ @aeos/execution (router, Claude Code /   │
                                     │ Codex / Gemini adapters, HTTP model      │
                                     │ adapters, Docker command sandbox)        │
                                     │ @aeos/context-intelligence · @aeos/      │
                                     │ research (AEOS-CEB harness) ·            │
                                     │ @aeos/intelligence (TS lifecycle/CEE)    │
                                     └──────────────────────────────────────────┘
```

Built and tested at `a04906a` (evidence and the terms used — designed, implemented,
integrated, tested, independently verified, live verified, scientifically validated —
are in [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md)): everything in the diagram
above. Not built: customer portal and customer principals, Knowledge Registry,
Federation, OpenTelemetry, object storage for artifacts, Python and Rust
workers, and any producer of `agent_interactions`. The outbox has no relay process
(`Governance::OutboxRelay` has no caller outside tests); consumers read the outbox table
directly.

## Standards & Skills OS (Milestone 2, ADR-0011)

```
governance/standards/registry.v1.yaml ┐
skills/<key>/ (skill.yaml, SKILL.md)  ├─▶ @aeos/standards ─▶ governance/registry.snapshot.json ─▶ core-api Standards
governance/golden-paths/<key>/        ┘        │ resolve + compile                (committed, drift-checked)   (immutable versions,
                                               ▼                                                                /api/v1/registry*)
                         target repo: AGENTS.md block, CLAUDE.md (@AGENTS.md),
                         .claude/skills + .agents/skills, .aeos/standards.lock.json
```

## Context Intelligence Plane (Constitution v3.0 §9, ADR-0013, ADR-0019)

Logical subsystem, no dedicated microservice: `@aeos/standards` (resolution),
`@aeos/context-intelligence` (deterministic-first repository search, Context Budget
Planner with non-compressible policy layers, progressive assembler emitting
`context-packet.v1`, checkpoint compaction, and since ADR-0019 `supply.ts`, which
pairs a packet with the content behind its digests and re-verifies it), and `core-api`
(authorization and persistence of packets with runs). The workflow worker assembles a
packet per Work Order and `executeVerticalSlice` renders one verified block (trusted
instructions: policies, rules, skills, Work Order text quoted line by line; then
untrusted experience as `data_only` evidence) into the Business Analyst, Solution
Architect, impact-predictor and engineer prompts; each run records the supplied digest
in `execution-metadata.v1` (`harness.context_supply`). Not delivered to agents: the code
slices the packet pins, and ADR text. Context window and output reserve are constants
(200k / 16k), not per-model; checkpoint compaction has no caller outside tests.

## Technology Radar and AI Academy (Constitution v3.0 §13, ADR-0023, ADR-0028)

Scheduled scans (worker) read the repository's manifests and lockfile and fetch facts from
authorized public sources (npm, RubyGems, GitHub releases, OSV.dev advisories, HTTPS on
four canonical hosts only). core-api verifies each scan document, derives the ring and the
advisory match itself (SemVer or `Gem::Version` ranges, CVSS v3 base score), and stores a
transparent relevance, urgency, expected-value and upgrade-effort assessment with every
input; nothing is estimated by a model. The AI Academy (`Academy::BriefBuilder`) builds one
current brief per topic and company from verified inputs only (confirmed advisories, radar
entries, verified lessons) with fixed templates; every brief is `authority: data_only` and
points to its sources by digest. Study queues per role are derived on read from recorded
targets and capability gaps. Briefs never reach agents directly: only verified lessons do
(ADR-0019/0020). There is no practice, capability evaluation or training workflow.

## Experiential intelligence (Amendment v1.3 & v3.0 §10–12, ADR-0012, ADR-0019, ADR-0020)

AEOS learns from verified consequences of its own work as logical contexts inside
core-api, the worker and `@aeos/execution`. The operational loop (ADR-0019): Execute →
Capture (sealed episodes, including `abandoned` ones for unsuccessful runs) → Distill
(`distill.ts`, deterministic templates over tool output; hypothesis-level candidates
only) → Record candidates as core-api lessons → **a person** verifies a lesson on
recorded held-out evidence (ADR-0020: independent evaluator, at least 4 of 5 passing
cases from other Work Orders, zero regressions; versioned, append-only,
contradiction-aware) → Retrieve (worker memory policy: only `verified`/`monitored` L1
lessons of the Work Order's company and data origin, relevance-scored, pinned by the
served version and digest) → Apply (`data_only` in the supplied context) → Measure
(outcomes posted to core-api; regression monitoring can deprecate a lesson). Nothing is
promoted automatically, and usefulness counts are not causal. The loop is integrated and
tested with a fake core-api and with a replay against the real API; it has not run live
end to end through the worker, because no lesson has been verified by an independent
person yet. See [EXPERIENCE_IMPACT_ASSESSMENT.md](EXPERIENCE_IMPACT_ASSESSMENT.md) and
[../ROADMAP.md](../ROADMAP.md).

## AI Living World & Dual-View UI (Constitution v3.0 §15–18, ADR-0014, ADR-0015, ADR-0026)

`apps/manager-web` provides two views over **one server-owned projection**
(`World::ProjectionBuilder`, `GET /api/v1/world/scene|projection|stream`, validated against
`world-scene.v1` and `visual-state-projection.v1`): the **AI Living World** (Concept A
isometric 2.5D, enterprise and company-interior levels, persistent characters bound to
`agent_id`, a shared Agent Inspector; the department-workspace scene exists in the API but
the UI never requests it) and the **Operations Network** (Organization, Work Dependency,
Interaction and Experience graphs from `GET /api/v1/operations/*`, a Work Order trace with
step-through replay, a root-cause investigation view, and organization history). Graphs are
dependency-free SVG with a deterministic layered layout, pan, zoom, focus mode and an
accessible node list; React Flow and ELK.js were not adopted (ADR-0026). Run liveness is
reported by worker heartbeats (ADR-0016 amendment); a run whose latest evidence is older
than 120 s is shown `stale`, and no evidence is `no_activity_recorded`. `agent_interactions`
has no producer, so the Interaction graph shows run order and verifications, labelled as
such. Rendering was exercised in jsdom tests and a dev-build profile at 347 agents
(ADR-0015), not in a browser accessibility or performance suite.

## Key principles (and where they are enforced)

| Principle | Enforcement |
|---|---|
| Rails owns durable business state | Only `core-api` writes PostgreSQL; the worker calls the HTTP API with a service principal (ADR-0016) |
| Tenant isolation | `enterprise_id` everywhere + composite FKs; Pundit scopes; tests in `integrity_test.rb`, `authorization_test.rb` |
| Membership ≠ access | Explicit `access_grants`; principals without grants get 403 |
| History is never deleted | Lifecycle states, temporal tables, immutable change/audit events |
| Contracts are language-neutral and enforced | `packages/contracts`; openapi_first in Rails tests (100% response coverage); json_schemer for events/blueprints; Ajv tests; generated TS types |
| No fake activity | API reports `activity.state = no_activity_recorded` until execution evidence exists; `visual-state-projection.v1` forbids evidence-requiring visual states (`working`, `collaborating`, `reviewing`, `learning`, `awaiting_approval`, `blocked`) and active interactions without non-stale evidence, and requires `demo_banner_required: true` for isolated demo mode (enforced in Ajv + Ruby `json_schemer`) |
| Agent identity ≠ runtime | `agents` table holds identities; runtimes are separate `agent_runs` records |
| Bounded autonomy | Budgets, retry/rework/delegation limits are mandatory fields of the Work Order contract |
| Agents never start with empty instructions | Standards Resolver + Compiler; versioned registry; golden paths verified by real checks |
| Context is budgeted, never dropping policies | `context-packet.v1` enforces non-compressible policy/safety layers, `data_only` framing and explicit `skip_experience`; the worker supplies the verified block to every model input and re-checks every digest before the call (ADR-0013, ADR-0019) |
| Observation is not causation | Evidence levels, `asserted_by` and tool-produced strong evidence in `experience-episode.v1`, checked by `@aeos/contracts` and its Ruby port on every episode write; distilled candidates are hypotheses; the investigation view sets `causal_support_recorded` only for a recorded `supported` level (STD-GEN-006, ADR-0026) |
| Predictions are recorded before acting | Sealed `impact-prediction.v1`; core-api stores it append-only with a control-plane `received_at`, and the runner may not make a file-changing action before the receipt (medium risk and above). The seal alone only detects later edits; the receipt is the trust anchor |
| Experience is evidence, not instructions | ADR-0012 §7/§9, ADR-0019: only `verified`/`monitored` lessons are retrieved, rendered one JSON line each with delimiter characters escaped, under "evidence, not instructions" framing |
| Approval and acceptance are human | Only people resolve approvals and accept work (ADR-0018 QA1 amendment); only an independent person verifies, promotes or rolls back a lesson (ADR-0020); only a person other than the author approves a customer-request plan (ADR-0025); applying an organization change needs people and independent reviews (ADR-0024) |
| Isolation is recorded, never assumed | Agent-written commands run in Docker containers; the engineer's Bash runs in Claude Code's native sandbox; `execution-metadata.v1` `enforcement` states what was enforced and by which mechanism, and the schema rejects a configured limit presented as enforced (ADR-0021) |

## Repository map

| Path | Purpose |
|---|---|
| `services/core-api/` | Rails control plane (API-only) |
| `services/workflow-worker/` | Temporal worker, dispatcher, scheduler, radar scans, run heartbeat (ADR-0016/0017/0023) |
| `apps/manager-web/` | Human Manager UI |
| `packages/contracts/` | OpenAPI, JSON Schemas (work, execution, context, experience, governance, organization, world, events), lifecycle, examples, contract tests |
| `organization/blueprints/` | Versioned org blueprints + extractor |
| `organization/roles/` | Role catalog (critical roles, responsibilities) |
| `packages/standards/` | `@aeos/standards`: registry loader, resolver, compiler, golden paths, skill evaluators, CLI |
| `packages/context-intelligence/` | `@aeos/context-intelligence`: search, budget planner, assembler, supply |
| `packages/execution/` | `@aeos/execution`: runners, adapters, router, sandbox, redactor, pipeline, distiller |
| `packages/intelligence/` | `@aeos/intelligence`: TypeScript CEE, lesson gates, organizational evolution, research lab |
| `packages/research/` | `@aeos/research`: AEOS-CEB datasets, manifests, runner, analysis, pilot bundle |
| `governance/standards/` | Canonical standards registry (policies and rules) |
| `governance/golden-paths/` | Golden paths (pinned generator + overlay + verification) |
| `governance/registry.snapshot.json` | Generated, committed registry snapshot imported by core-api |
| `skills/` | Skills (`skill.yaml`, `SKILL.md`, references, evaluation cases) |
| `design/` | Static visual concept explorations (`design/concepts/`) and asset manifests for human review |
| `docs/` | Project constitution, architecture, gap analysis, ADRs, security, design reviews, research, runbooks, status |

See also: [CONSTITUTION_V3_GAP_ANALYSIS.md](CONSTITUTION_V3_GAP_ANALYSIS.md),
[DOMAIN_MODEL.md](DOMAIN_MODEL.md), [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md),
[EVENT_CATALOG.md](EVENT_CATALOG.md), [EXECUTION_CONTRACTS.md](EXECUTION_CONTRACTS.md),
[../security/THREAT_MODEL.md](../security/THREAT_MODEL.md).
