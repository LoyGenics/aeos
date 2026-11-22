# AEOS — AI Enterprise Operating System

AEOS models an AI holding company — subsidiaries, departments and persistent AI
employees — that will execute real work under enforceable human governance. It
is also a research platform for studying adaptive multi-agent organizations.

**Current state (iteration 2): Milestones 0–2.** The control plane, organization
and workforce model, governance foundations, the organization explorer UI, the
shared contracts and the Standards & Skills OS are implemented and tested. Work Orders, AI execution,
runners and the realtime activity network are **not built yet** — see
[docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

## What works today
- **Organization blueprint v0.3** (derived; 7 executive domains, 23 holding
  offices, 12 subsidiaries with CEOs, 109 departments, 347 positions) imported by
  an idempotent, history-preserving importer.
- **347 persistent AI employee identities** with temporal position assignments
  and reporting lines up to the Group CEO. No agent consumes tokens: identities
  are not runtimes.
- **Role catalog** with critical-role coverage and explicit gaps.
- **Identity & access**: cookie sessions with CSRF + Origin checks, bearer tokens,
  scoped grants, company-level visibility, append-only audit log, transactional
  outbox with schema-validated events.
- **Organization API** (OpenAPI 3.1) with contract tests at 100% response coverage.
- **Standards & Skills OS**: a versioned registry of 25 policies/rules with
  source provenance, 2 skills with deterministic evaluators, a Standards
  Resolver and Compiler that emit `AGENTS.md`, `CLAUDE.md` and agent skills for
  Claude Code and Codex, and a `rails-api-postgresql` golden path whose generated
  project passes RuboCop, Brakeman, bundler-audit and Minitest end to end
  ([ADR-0011](docs/adr/0011-standards-and-skills-os.md)).
- **Experiential intelligence foundations** (Architecture Amendment v1.3,
  [ADR-0012](docs/adr/0012-continual-experiential-intelligence.md)): contracts for
  sealed pre-action impact predictions, research-grade execution metadata and
  evidence-levelled experience episodes, with a shared contract-level checker.
  Capture, runtime enforcement and retrieval start with real agent execution
  ([roadmap](docs/ROADMAP.md)); nothing is learned yet. Experience is evidence,
  not instructions.
- **Manager web**: enterprise overview, organization explorer (holding →
  company → department/office → agent), agent directory and detail, roles,
  capabilities, audit, global search, light/dark/system themes.

## Quick start
Requirements: Ruby 3.4.13, Node 26 LTS + pnpm 12, PostgreSQL 18+ (native or
`docker compose up -d postgres`).

```bash
bin/setup   # gems, database, seeds, JS dependencies
bin/dev     # core-api http://localhost:3000 · manager-web http://localhost:5173
bin/check   # every quality gate CI runs
```

Sign in at http://localhost:5173 as `admin@aeos.localhost`; the password is
`AEOS_DEV_ADMIN_PASSWORD` if set before seeding, otherwise it is generated into
`services/core-api/tmp/dev-admin-credentials.txt` (git-ignored). Details:
[docs/runbooks/LOCAL_DEVELOPMENT.md](docs/runbooks/LOCAL_DEVELOPMENT.md).

## Repository layout
| Path | Contents |
|---|---|
| `services/core-api/` | Rails 8.1 control plane (modular monolith, API-only) |
| `apps/manager-web/` | React 19 + TypeScript 6 + Vite 8 Human Manager UI |
| `packages/contracts/` | OpenAPI 3.1, JSON Schemas, Work Order lifecycle, examples, contract tests |
| `packages/standards/` | `@aeos/standards`: registry, resolver, compiler, golden paths, skill evaluators, CLI |
| `skills/` | Agent skills (`skill.yaml`, `SKILL.md`, evaluation cases) |
| `organization/` | Versioned organization blueprints (+ extractor) and role catalog |
| `governance/` | Standards registry, golden paths, generated registry snapshot |
| `docs/` | Architecture, ADRs, security, research protocol, runbooks, status |

## Documentation
- [Architecture overview](docs/architecture/OVERVIEW.md) ·
  [Domain model](docs/architecture/DOMAIN_MODEL.md) ·
  [Module boundaries](docs/architecture/MODULE_BOUNDARIES.md) ·
  [Event catalog](docs/architecture/EVENT_CATALOG.md) ·
  [Execution contracts](docs/architecture/EXECUTION_CONTRACTS.md)
- [Decisions (ADRs)](docs/DECISIONS.md) · [Threat model](docs/security/THREAT_MODEL.md) ·
  [Research protocol (draft)](docs/research/EXPERIMENT_PROTOCOL.md)
- Requirement texts (verbatim): [master prompt](docs/requirements/master-implementation-prompt.md) ·
  [Amendment v1.3](docs/requirements/architecture-amendment-v1.3.md)
- [Implementation status & next work](docs/IMPLEMENTATION_STATUS.md) · [Roadmap](docs/ROADMAP.md)
- Contributor and agent rules: [AGENTS.md](AGENTS.md)
