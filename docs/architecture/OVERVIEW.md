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
│  Identity · Organizations · Workforce · Capabilities · Governance │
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

Built today (Milestone 0–1): everything above the outbox line, plus the shared
contracts. Planned components are listed in
[IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md) and are not claimed as built.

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

## Repository map

| Path | Purpose |
|---|---|
| `services/core-api/` | Rails control plane (API-only) |
| `apps/manager-web/` | Human Manager UI |
| `packages/contracts/` | OpenAPI, JSON Schemas, lifecycle, examples, contract tests |
| `organization/blueprints/` | Versioned org blueprints + extractor |
| `organization/roles/` | Role catalog (critical roles, responsibilities) |
| `governance/standards/` | Standards registry (seed for Milestone 2) |
| `docs/` | Architecture, ADRs, security, research, runbooks, status |

See also: [DOMAIN_MODEL.md](DOMAIN_MODEL.md), [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md),
[EVENT_CATALOG.md](EVENT_CATALOG.md), [EXECUTION_CONTRACTS.md](EXECUTION_CONTRACTS.md),
[../security/THREAT_MODEL.md](../security/THREAT_MODEL.md).
