# AEOS architecture overview

AEOS is an AI Enterprise Operating System: a holding company of AI subsidiaries,
departments and persistent AI employees that execute real work under enforceable
human governance — and a research platform for studying adaptive multi-agent
organizations.

## Planes

```
                 Human Ultimate Administrator
                            │  (browser, same-origin)
                 ┌──────────▼───────────┐
                 │ apps/manager-web     │  React 19 · TS 6 · Vite 8
                 └──────────┬───────────┘
                            │ /api/v1 (OpenAPI 3.1, cookie session + CSRF)
┌───────────────────────────▼────────────────────────────────┐
│ CONTROL PLANE  services/core-api  (Rails 8.1 modular monolith) │
│  Identity · Organizations · Workforce · Capabilities · Standards │
│  · Governance                                                     │
│  (planned) Work Management · Finance & Metering · Knowledge ·      │
│            Delivery & Acceptance · Organizational Evolution        │
│  PostgreSQL 18 = source of truth · transactional outbox            │
└───────────────┬──────────────────────────────┬─────────────┘
                │ outbox relay (M3)             │ Temporal client (M3)
     ┌──────────▼─────────┐          ┌──────────▼──────────────────┐
     │ activity projector │          │ EXECUTION PLANE (M3–M5)      │
     │ SSE to browser (M6)│          │ TS workflow worker, agent    │
     └────────────────────┘          │ runtime, BYOR local runners, │
                                     │ Python/Rust workers on need  │
                                     └─────────────────────────────┘
```

Built today (Milestones 0–2): everything above the outbox line, the shared
contracts, and the Standards & Skills OS (below). Planned components are listed in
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

## Experiential intelligence (Amendment v1.3, ADR-0012)

AEOS will learn from verified consequences of its own work (CEE — Causal
Experience Engine; VED — Verified Experience Distillation) as logical contexts
inside core-api and the runner. Today only the contracts and their shared
contract-level checker exist (`packages/contracts/schemas/experience/`,
`packages/contracts/src/experience.ts`); capture and runtime enforcement start
with real executions (Milestone 3–4). See [EXPERIENCE_IMPACT_ASSESSMENT.md](EXPERIENCE_IMPACT_ASSESSMENT.md)
and [../ROADMAP.md](../ROADMAP.md).

## Key principles (and where they are enforced)

| Principle | Enforcement |
|---|---|
| Rails owns durable business state | Only `core-api` writes PostgreSQL; workers will call the API/Temporal |
| Tenant isolation | `enterprise_id` everywhere + composite FKs; Pundit scopes; tests in `integrity_test.rb`, `authorization_test.rb` |
| Membership ≠ access | Explicit `access_grants`; principals without grants get 403 |
| History is never deleted | Lifecycle states, temporal tables, immutable change/audit events |
| Contracts are language-neutral and enforced | `packages/contracts`; openapi_first in Rails tests (100% response coverage); json_schemer for events/blueprints; Ajv tests; generated TS types |
| No fake activity | API reports `activity.state = no_activity_recorded` until execution evidence exists |
| Agent identity ≠ runtime | `agents` table holds identities; runtimes (M3+) are separate, ephemeral records |
| Bounded autonomy | Budgets, retry/rework/delegation limits are mandatory fields of the Work Order contract |
| Agents never start with empty instructions | Standards Resolver + Compiler; versioned registry; golden paths verified by real checks |
| Observation is not causation | Contract-level: evidence levels, `asserted_by` and tool-produced strong evidence in `experience-episode.v1` + `@aeos/contracts` checker; STD-GEN-006 (documented). No runtime producer yet |
| Predictions are recorded before acting | Contract-level only today: sealed `impact-prediction.v1`, ordering and tenant checks in `@aeos/contracts`. The seal detects later edits but cannot stop a rewrite before anyone has received the digest; the trust anchor is core-api's append-only receipt (`received_at`) from Milestone 3 |
| Experience is evidence, not instructions | ADR-0012 §7/§9; retrieval (M5) injects only quoted relations/evidence from verified episodes, never unvalidated lessons |

## Repository map

| Path | Purpose |
|---|---|
| `services/core-api/` | Rails control plane (API-only) |
| `apps/manager-web/` | Human Manager UI |
| `packages/contracts/` | OpenAPI, JSON Schemas, lifecycle, examples, contract tests |
| `organization/blueprints/` | Versioned org blueprints + extractor |
| `organization/roles/` | Role catalog (critical roles, responsibilities) |
| `packages/standards/` | `@aeos/standards`: registry loader, resolver, compiler, golden paths, skill evaluators, CLI |
| `governance/standards/` | Canonical standards registry (policies and rules) |
| `governance/golden-paths/` | Golden paths (pinned generator + overlay + verification) |
| `governance/registry.snapshot.json` | Generated, committed registry snapshot imported by core-api |
| `skills/` | Skills (`skill.yaml`, `SKILL.md`, references, evaluation cases) |
| `docs/` | Architecture, ADRs, security, research, runbooks, status |

See also: [DOMAIN_MODEL.md](DOMAIN_MODEL.md), [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md),
[EVENT_CATALOG.md](EVENT_CATALOG.md), [EXECUTION_CONTRACTS.md](EXECUTION_CONTRACTS.md),
[../security/THREAT_MODEL.md](../security/THREAT_MODEL.md).
