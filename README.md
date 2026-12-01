# AEOS — AI Enterprise Operating System

AEOS models an AI holding company — subsidiaries, departments and persistent AI
employees — that executes real work under enforceable human governance. It is also a
research platform for studying adaptive multi-agent organizations.

**Current state (2026-12-01).** The local integration branch `codex/aeos-v5` builds on
`main` at `0cb729b`. It adds agent skills and capability transfer, workflow-wide budgets,
consequence chains and recorded agent interactions. All of it is tested; none of it is live
verified ([execution ledger](docs/EXECUTION_LEDGER.md)). Milestones 0–11 each have working code and Milestone 12 is partial.
What is built, and how strongly each piece is
evidenced, is in [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md); the
Constitution v3.0 in [docs/PROJECT_CONSTITUTION.md](docs/PROJECT_CONSTITUTION.md) is
long-term intent, not built state. We use these words in this order of strength and never
interchange them: **designed, implemented, integrated, tested, independently verified, live
verified, scientifically validated.** Nothing here is scientifically validated. AEOS has run
two real software Work Orders (WO-0001, WO-0002) on a sandbox repository with Claude Code,
supervised and accepted by an independent reviewer; everything else is integrated and
tested, with a few further live runs listed in the status file.

## What works today
- **Organization.** Blueprint v0.3 (derived; 7 executive domains, 23 holding offices, 12
  subsidiaries with CEOs, 109 departments, 347 positions) imported idempotently with history
  preserved; 347 persistent AI employee identities with temporal assignments and reporting
  lines (identities are not runtimes: an idle agent consumes no tokens); role catalog with
  coverage gaps.
- **Governance and security.** Cookie sessions with CSRF and Origin checks, bearer tokens,
  company-scoped grants with 404 hiding, append-only audit log and history tables enforced by
  database triggers, a transactional outbox with 30 schema-validated event types. Only people
  approve and accept; only an independent person verifies a lesson.
- **Work.** Work Orders with a 14-state lifecycle and runaway caps, approvals with enforced
  independence, standing approval policies, dependency edges, customer requests with versioned
  plans that a person other than the author approves, replanning, blockers, allocation
  suggestions and recorded delivery (operator-side; there is no customer portal).
- **AI execution.** A Temporal worker runs BA → Architect → Engineer → QA on a git worktree with
  Claude Code (live verified, supervised), with sealed pre-action predictions for medium risk and
  above, before/after regression evidence and sealed redacted episodes. A capability router and AI
  connections support Codex, Gemini and explicit supervised Anthropic HTTP planning.
  Claude Code remains the only live-verified AEOS provider.
  [Provider matrix](docs/PROVIDER_VERIFICATION.md)
- **v1.0 additions (integrated and tested, not live verified).** A Business Analyst clarification loop; code context
  for the engineer from the pinned revision; Anthropic prompt caching; rework checkpoints; supervised planning on five
  HTTP providers; company budgets, budget alerts and FinOps by department and agent; opt-in OpenTelemetry; Work Order data
  classification and data rights at reuse; transfer compatibility gates and a negative-transfer monitor; a **Needs you**
  page for every pending human step; production Temporal and a worker runner service. [Release notes](docs/release/RELEASE_NOTES_v1.0.md)
  Agent-written commands run in Docker
  containers (no network, read-only root); the engineer's Bash runs in Claude Code's native
  sandbox. One workflow budget ledger bounds every model call of a Work Order (tokens, USD,
  wall clock). The standards lock and compiled `AGENTS.md` are pinned into the engineer worktree
  and kept out of the reviewed revision. Skill evaluators run on real outputs (advisory). Handoffs
  and QA reviews are recorded as agent interactions. An `enforcement` record says what was
  enforced and how.
- **Learning loop (integrated, not yet live end to end).** The worker supplies verified policies,
  rules and verified lessons to every model input, distils candidate lessons from recorded
  facts, and records outcomes. Lessons move `candidate → evaluated → verified → promoted →
  monitored` on recorded held-out evidence and independent human decisions. Verified lessons get
  a review date and turn `stale` after it. The worker rechecks eligibility before every disclosing
  model call. Outcomes are attributed to the exact pinned version, never as causes. Sealed
  episodes can carry consequence chains with an explicit epistemic status, backed by controlled
  patch reversal.
- **Scheduling, Technology Radar and AI Academy.** Cron, one-time and event schedules
  (exactly-once, budgeted, never self-approving); a radar over npm, RubyGems, GitHub and OSV.dev
  with advisories re-checked by core-api and a transparent relevance assessment (live scan: 50
  dependencies, 0 errors); deduplicated `data_only` Academy briefs, per-role study queues and
  human-assigned practice drafts bound to eligible learners.
- **Agent capabilities (ADR-0029).** Accepted practice opens a candidate skill. Only an
  independent person verifies it, on held-out work the agent authored. Profiles are versioned.
  Verified skills export as digest-checked packages, import only as candidates, and are
  recognized only after the recipient's own assessment.
- **Organizational evolution.** Capability gaps from recorded work, apply and revert of
  authorized interventions with independent reviews, a schedulable expiry sweep for temporary
  structure, and verified-contribution performance per agent.
- **Manager web (18 pages).** Overview, Living World (isometric, one server-owned projection with
  SSE), Operations Network (organization, work dependency, interaction and experience graphs,
  Work Order trace with replay, investigation), organization, Work Orders, Customer Requests,
  agents, AI connections, Scheduled Operations, standards, experience and lessons, Technology
  Radar, AI Academy, evolution, FinOps, research observatory, approvals, audit.
- **Standards & Skills OS.** Registry `0.3.1` (27 standards, 3 candidate skills, 1 candidate golden
  path) with resolver and compiler producing `AGENTS.md`, `CLAUDE.md`, skills and a lock.
- **Research platform.** `@aeos/research` runs the AEOS-CEB harness (hidden-oracle dataset, locked
  manifests, four memory arms, small-n analysis, sealed results). One pilot (CEB-PILOT-001, n = 2
  paired units) was run; it is inconclusive. See [docs/research/READINESS.md](docs/research/READINESS.md).

## Quick start
Requirements: Ruby 3.4.13, Node 26 LTS + pnpm 12, PostgreSQL 18+ (native or
`docker compose up -d postgres`). Docker is also needed to run Work Orders (command isolation).

```bash
bin/setup   # gems, database, seeds, JS dependencies
bin/dev     # core-api http://localhost:3000 · manager-web http://localhost:5173
bin/check   # every quality gate CI runs (plus @aeos/research); must pass before you finish
```

`bin/dev` does **not** start the worker. To run Work Orders, schedules, radar scans or
UI-initiated runs, start Temporal and the worker separately (full steps in
[docs/runbooks/LOCAL_DEVELOPMENT.md](docs/runbooks/LOCAL_DEVELOPMENT.md)):

```bash
docker compose --profile temporal up -d temporal
(cd services/core-api && bin/rails aeos:workflow_worker:provision COMPANIES=software)   # once
pnpm --filter @aeos/workflow-worker cli probe-backends --out ../core-api/tmp/backends.json
(cd services/core-api && bin/rails "aeos:execution_backends:register[tmp/backends.json]")
pnpm --filter @aeos/workflow-worker worker        # Temporal worker, dispatcher and scheduler
```

Opt-in checks: `AEOS_E2E=1` (golden path), `AEOS_TEMPORAL_E2E=1` (workflow on Temporal),
`AEOS_DOCKER_E2E=1` (container negative tests), `AEOS_CLAUDE_SANDBOX_E2E=1` (one real Claude
session; re-run after every Claude Code upgrade).

Sign in at http://localhost:5173 as `admin@aeos.localhost`; the password is
`AEOS_DEV_ADMIN_PASSWORD` if set before seeding, otherwise it is generated into
`services/core-api/tmp/dev-admin-credentials.txt` (git-ignored).

## Release status (v1.0 release candidate)

- **Engineering:** every requirement classed "Required for v1.0" is integrated and tested ([release matrix](docs/release/V1_RELEASE_MATRIX.md)).
- **Operational acceptance:** not done; it needs the owner ([owner checklist](docs/release/OWNER_ACCEPTANCE.md)).
- **Scientific validation:** none; no research claim is made ([release notes](docs/release/RELEASE_NOTES_v1.0.md)).

## What needs a person
- Approving Work Orders and accepting results (agents and services cannot).
- Verifying a candidate lesson as an independent person with held-out evidence — required before the
  learning loop can run live.
- Creating a standing approval policy or the daily expiry-sweep schedule (optional; nothing is
  scheduled by default).
- A suitable execution environment and supervised quota for Codex, headless Gemini authentication,
  and a dedicated key and spend approval for Anthropic HTTP planning. [Provider setup](docs/PROVIDER_VERIFICATION.md)
- Deciding on unattended use: Claude Code's unattended-use terms are unverified, so every run is
  supervised.
- The consolidated checklist with exact steps: [docs/release/OWNER_ACCEPTANCE.md](docs/release/OWNER_ACCEPTANCE.md); the manager's **Needs you** page shows each step and whether you may perform it.

## Known limits
- One live provider (Claude Code). Current CLI and HTTP readiness is recorded in the provider matrix.
- Supervised runs only; critical-risk Work Orders are refused.
- Containers share the host kernel and the engineer session runs on the host inside Claude Code's
  sandbox: not a hostile-code boundary.
- The learning loop has not run live through the worker; the research pilot is inconclusive.
- No customer portal (operators enter requests and answer BA questions), no Knowledge Registry, no
  artifact store; the Living World has no sprites or animation.
- No agent has practised, been assessed or received a transfer in a real run; the independent
  reviews (QA2, QA3, QA4) were by AI reviewers, not people.
- GitHub CI runs on draft PR #2 (all four jobs); nothing is merged to `main` without the owner.
  [Baseline CI](https://github.com/LoyGenics/aeos/actions/runs/46280666478)
- The canonical `ai_enterprise_org_blueprint_v0_3.json` was never supplied; the blueprint is derived.
- Full list: [docs/GAP_REGISTER.md](docs/GAP_REGISTER.md).

## Repository layout
| Path | Contents |
|---|---|
| `services/core-api/` | Rails 8.1 control plane (modular monolith, API-only) |
| `services/workflow-worker/` | Temporal worker, dispatcher, scheduler, radar scans, run heartbeat |
| `apps/manager-web/` | React 19 + TypeScript 6 + Vite 8 Human Manager UI |
| `packages/contracts/` | OpenAPI 3.1, JSON Schemas, lifecycles, shared test vectors, examples, contract tests |
| `packages/standards/` | `@aeos/standards`: registry, resolver, compiler, golden paths, skill evaluators, CLI |
| `packages/context-intelligence/` | Repository search, budget planner, context assembler and supply |
| `packages/execution/` | Runners, provider adapters, capability router, Docker sandbox, redactor, pipeline, distiller |
| `packages/intelligence/` | TypeScript experience engine, lesson gates, organizational evolution, research lab |
| `packages/research/` | AEOS-CEB datasets, manifests, runner, analysis, pilot bundle |
| `skills/` | Agent skills (`skill.yaml`, `SKILL.md`, evaluation cases) |
| `organization/` | Versioned organization blueprints (+ extractor) and role catalog |
| `governance/` | Standards registry, golden paths, generated registry snapshot |
| `design/` | Living World visual concept explorations and asset manifest |
| `docs/` | Constitution, architecture, ADRs, status, traceability, gap register, security, research, runbooks |

## Documentation
- Status and evidence: [Implementation status](docs/IMPLEMENTATION_STATUS.md) ·
  [Traceability](docs/TRACEABILITY.md) · [Gap register](docs/GAP_REGISTER.md) ·
  [Provider verification](docs/PROVIDER_VERIFICATION.md) · [Research readiness](docs/research/READINESS.md) ·
  [Execution ledger](docs/EXECUTION_LEDGER.md) · [Roadmap](docs/ROADMAP.md)
- Architecture: [Overview](docs/architecture/OVERVIEW.md) · [Domain model](docs/architecture/DOMAIN_MODEL.md) ·
  [Module boundaries](docs/architecture/MODULE_BOUNDARIES.md) · [Event catalog](docs/architecture/EVENT_CATALOG.md) ·
  [Execution contracts](docs/architecture/EXECUTION_CONTRACTS.md) ·
  [Constitution v3.0 gap analysis (historical)](docs/architecture/CONSTITUTION_V3_GAP_ANALYSIS.md)
- [Decisions (ADRs 0001–0028)](docs/DECISIONS.md) · [Threat model](docs/security/THREAT_MODEL.md) ·
  [Living World concepts](docs/design/LIVING_WORLD_CONCEPTS.md) · [Research protocol (draft)](docs/research/EXPERIMENT_PROTOCOL.md)
- Requirement texts (verbatim): [Project Constitution v3.0](docs/PROJECT_CONSTITUTION.md) ·
  [master prompt v1.0](docs/requirements/master-implementation-prompt.md) ·
  [Amendment v1.3](docs/requirements/architecture-amendment-v1.3.md)
- Contributor and agent rules: [AGENTS.md](AGENTS.md)
