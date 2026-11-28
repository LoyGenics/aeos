# AEOS — AI Enterprise Operating System

AEOS models an AI holding company — subsidiaries, departments and persistent AI
employees — that will execute real work under enforceable human governance. It
is also a research platform for studying adaptive multi-agent organizations.

**Current state: Milestones 0–2 + foundational contracts.** The control plane,
organization and workforce model, governance foundations, the organization
explorer UI, the shared contracts (Work Order, backend descriptor, Amendment
v1.3 experience, and v3.0 context/run/world schemas), and the Standards &
Skills OS are implemented and verified locally. Work Orders, AI execution,
runners, realtime activity network, and the Living World renderer are **not
built yet** — see [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md)
(verified built state) vs [docs/PROJECT_CONSTITUTION.md](docs/PROJECT_CONSTITUTION.md)
(v3.0 long-term intent).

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
- **Organization & Registry APIs** (OpenAPI 3.1) with contract tests at 100%
  response coverage.
- **Standards & Skills OS**: canonical registry **`0.3.1`** with **27 standards**
  (policies and rules with source provenance), **3 candidate skills**
  (`requirements-analysis`, `independent-verification`, `impact-analysis`) with
  deterministic evaluators, a Standards Resolver and Compiler that emit
  `AGENTS.md`, `CLAUDE.md`, `.aeos/standards.lock.json` and agent skills for
  Claude Code and Codex, and **1 candidate golden path** (`rails-api-postgresql`)
  whose generated project passes RuboCop, Brakeman, bundler-audit and Minitest
  end to end ([ADR-0011](docs/adr/0011-standards-and-skills-os.md)).
- **Experiential, Context & Living World foundations (contract-level only):**
  - Amendment v1.3 ([ADR-0012](docs/adr/0012-continual-experiential-intelligence.md)):
    contracts for sealed pre-action impact predictions, research-grade execution
    metadata and evidence-levelled experience episodes, with a shared
    contract-level checker in `@aeos/contracts`. Nothing is learned yet;
    experience is evidence, not instructions.
  - Constitution v3.0 foundations ([ADR-0013](docs/adr/0013-context-intelligence-and-token-economics.md),
    [ADR-0014](docs/adr/0014-living-world-and-dual-view-architecture.md)):
    contracts for Context Intelligence (`context-packet.v1`), portable agent run
    handoff (`agent-run-request.v1`, `agent-run-result.v1`), and the Dual-View
    Living World (`world-scene.v1`, `visual-state-projection.v1`), plus 3 static
    visual concept explorations in `design/concepts/`
    ([LIVING_WORLD_CONCEPTS.md](docs/design/LIVING_WORLD_CONCEPTS.md)) awaiting
    human review. Runtime enforcement and rendering start in Milestones 3–7
    ([roadmap](docs/ROADMAP.md)).
- **Manager web**: enterprise overview, organization explorer (holding →
  company → department/office → agent), agent directory and detail, roles,
  capabilities, standards/skills/golden paths, audit, global search,
  light/dark/system themes.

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
| `design/` | Living World visual concept explorations (`design/concepts/`) and asset manifest |
| `docs/` | Constitution, architecture, gap analysis, ADRs, design reviews, security, research, status |

## Documentation
- [Architecture overview](docs/architecture/OVERVIEW.md) ·
  [Constitution v3.0 gap analysis](docs/architecture/CONSTITUTION_V3_GAP_ANALYSIS.md) ·
  [Domain model](docs/architecture/DOMAIN_MODEL.md) ·
  [Module boundaries](docs/architecture/MODULE_BOUNDARIES.md) ·
  [Event catalog](docs/architecture/EVENT_CATALOG.md) ·
  [Execution contracts](docs/architecture/EXECUTION_CONTRACTS.md)
- [Decisions (ADRs)](docs/DECISIONS.md) · [Threat model](docs/security/THREAT_MODEL.md) ·
  [Living World concepts](docs/design/LIVING_WORLD_CONCEPTS.md) ·
  [Research protocol (draft)](docs/research/EXPERIMENT_PROTOCOL.md)
- Requirement texts (verbatim): [Project Constitution v3.0](docs/PROJECT_CONSTITUTION.md) ·
  [master prompt v1.0](docs/requirements/master-implementation-prompt.md) ·
  [Amendment v1.3](docs/requirements/architecture-amendment-v1.3.md)
- [Implementation status & next work](docs/IMPLEMENTATION_STATUS.md) · [Roadmap](docs/ROADMAP.md)
- Contributor and agent rules: [AGENTS.md](AGENTS.md)
