# AEOS architecture overview

AEOS is an AI Enterprise Operating System: a holding company of AI subsidiaries,
departments and persistent AI employees that execute real work under enforceable
human governance — and a research platform for studying adaptive multi-agent
organizations.

Long-term architectural intent is recorded verbatim in
[PROJECT_CONSTITUTION.md](../PROJECT_CONSTITUTION.md) (v3.0); verified built
state lives in [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md) — never
confuse the two. A concise gap analysis between M0–M2 and v3.0 lives in
[CONSTITUTION_V3_GAP_ANALYSIS.md](CONSTITUTION_V3_GAP_ANALYSIS.md).

## Planes

```
                 Human Ultimate Administrator
                            │  (browser, same-origin)
                 ┌──────────▼───────────┐
                 │ apps/manager-web     │  React 19 · TS 6 · Vite 8
                 │ (M7: Dual-View:      │  Living World + Operations Network
                 │  shared projection)  │
                 └──────────┬───────────┘
                            │ /api/v1 (OpenAPI 3.1, cookie session + CSRF)
┌───────────────────────────▼────────────────────────────────┐
│ CONTROL PLANE  services/core-api  (Rails 8.1 modular monolith) │
│  Identity · Organizations · Workforce · Capabilities · Standards │
│  · Governance                                                     │
│  (planned) Work Management · Finance & Metering · Knowledge ·      │
│            Experience (CEE/VED) · Delivery & Acceptance ·          │
│            Organizational Evolution · Customer Intake              │
│  PostgreSQL 18 = source of truth · transactional outbox            │
└───────────────┬──────────────────────────────┬─────────────┘
                │ outbox relay (M3)             │ Temporal client (M3)
     ┌──────────▼─────────┐          ┌──────────▼──────────────────┐
     │ activity projector │          │ EXECUTION PLANE (M3–M5)      │
     │ SSE to browser (M7)│          │ TS workflow worker, agent    │
     └────────────────────┘          │ runtime, Context Intelligence│
                                     │ assembly, BYOR local runners,│
                                     │ Python/Rust workers on need  │
                                     └─────────────────────────────┘
```

Built today (Milestones 0–2 + foundational contracts): everything above the
outbox line, the shared contracts (Work Order, backend descriptor, Amendment
v1.3 experience contracts, and v3.0 context/run/world contracts), and the
Standards & Skills OS (below). Planned components are listed in
[IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md) and are not claimed as built.

## Standards & Skills OS (Milestone 2, ADR-0011)

```
governance/standards/registry.v1.yaml ┐
skills/<key>/ (skill.yaml, SKILL.md)  ├─▶ @aeos/standards ─▶ governance/registry.snapshot.json ─▶ core-api Standards
governance/golden-paths/<key>/        ┘        │ resolve + compile                (committed, drift-checked)   (immutable versions,
                                               ▼                                                                /api/v1/registry*)
                         target repo: AGENTS.md block, CLAUDE.md (@AGENTS.md),
                         .claude/skills + .agents/skills, .aeos/standards.lock.json
```

## Context Intelligence Plane (Constitution v3.0 §9, ADR-0013)

Logical subsystem distributed across `@aeos/standards` (resolution), the future
agent runtime (deterministic-first codebase retrieval, Context Budget Planner,
provider-aware prefix caching, checkpoint compaction), and `core-api`
(authorization and persistence) — no dedicated microservice. Today only the
contract `packages/contracts/schemas/context/context-packet.v1.schema.json`
exists (non-compressible policy layers, `data_only` framing for experience and
untrusted content, first-class `skip_experience` rationale); minimal runtime
assembly starts in Milestone 3 and selective experience retrieval in Milestone 5.

## Experiential intelligence (Amendment v1.3 & v3.0 §10–12, ADR-0012)

AEOS will learn from verified consequences of its own work (CEE — Causal
Experience Engine; VED — Verified Experience Distillation L0–L4) as logical
contexts inside core-api and the runner. Today only the contracts and their
shared contract-level checker exist (`packages/contracts/schemas/experience/`,
`packages/contracts/src/experience.ts`); capture and runtime enforcement start
with real executions (Milestone 3–4). See [EXPERIENCE_IMPACT_ASSESSMENT.md](EXPERIENCE_IMPACT_ASSESSMENT.md)
and [../ROADMAP.md](../ROADMAP.md).

## AI Living World & Dual-View UI (Constitution v3.0 §15–18, ADR-0014)

`apps/manager-web` will provide two complementary views — **AI Living World**
(4-level spatial hierarchy with persistent characters bound to `agent_id`) and
**Operations Network** (React Flow + ELK.js waterfall graphs) — backed by **one
server-owned event projection** and shared URL state. Today this is **contract-level
and design exploration only**: `packages/contracts/schemas/world/`
(`world-scene.v1`, `visual-state-projection.v1`) and 3 static visual concept
directions in `design/concepts/` ([LIVING_WORLD_CONCEPTS.md](../design/LIVING_WORLD_CONCEPTS.md)),
awaiting human selection before any renderer dependency is installed. The first
functional vertical slice (5–10 characters driven by real execution events) is
scheduled for Milestone 7.

## Key principles (and where they are enforced)

| Principle | Enforcement |
|---|---|
| Rails owns durable business state | Only `core-api` writes PostgreSQL; workers will call the API/Temporal |
| Tenant isolation | `enterprise_id` everywhere + composite FKs; Pundit scopes; tests in `integrity_test.rb`, `authorization_test.rb` |
| Membership ≠ access | Explicit `access_grants`; principals without grants get 403 |
| History is never deleted | Lifecycle states, temporal tables, immutable change/audit events |
| Contracts are language-neutral and enforced | `packages/contracts`; openapi_first in Rails tests (100% response coverage); json_schemer for events/blueprints; Ajv tests; generated TS types |
| No fake activity | API reports `activity.state = no_activity_recorded` until execution evidence exists; `visual-state-projection.v1` forbids evidence-requiring visual states (`working`, `collaborating`, `reviewing`, `learning`, `awaiting_approval`, `blocked`) and active interactions without non-stale evidence, and requires `demo_banner_required: true` for isolated demo mode (enforced in Ajv + Ruby `json_schemer`) |
| Agent identity ≠ runtime | `agents` table holds identities; runtimes (M3+) are separate, ephemeral records |
| Bounded autonomy | Budgets, retry/rework/delegation limits are mandatory fields of the Work Order contract |
| Agents never start with empty instructions | Standards Resolver + Compiler; versioned registry; golden paths verified by real checks |
| Context is budgeted, never dropping policies | Contract-level: `context-packet.v1` enforces non-compressible policy/safety layers, `data_only` framing for experience/untrusted content, and explicit `skip_experience` (ADR-0013; runtime M3–M5) |
| Observation is not causation | Contract-level: evidence levels, `asserted_by` and tool-produced strong evidence in `experience-episode.v1` + `@aeos/contracts` checker; STD-GEN-006 (documented). No runtime producer yet |
| Predictions are recorded before acting | Contract-level only today: sealed `impact-prediction.v1`, ordering and tenant checks in `@aeos/contracts`. The seal detects later edits but cannot stop a rewrite before anyone has received the digest; the trust anchor is core-api's append-only receipt (`received_at`) from Milestone 3 |
| Experience is evidence, not instructions | ADR-0012 §7/§9; retrieval (M5) injects only quoted relations/evidence from verified episodes, never unvalidated lessons |

## Repository map

| Path | Purpose |
|---|---|
| `services/core-api/` | Rails control plane (API-only) |
| `apps/manager-web/` | Human Manager UI |
| `packages/contracts/` | OpenAPI, JSON Schemas (work, execution, context, experience, governance, organization, world, events), lifecycle, examples, contract tests |
| `organization/blueprints/` | Versioned org blueprints + extractor |
| `organization/roles/` | Role catalog (critical roles, responsibilities) |
| `packages/standards/` | `@aeos/standards`: registry loader, resolver, compiler, golden paths, skill evaluators, CLI |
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
