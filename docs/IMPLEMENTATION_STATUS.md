# Implementation status

Last updated: 2026-11-22 (iteration 3 — Milestone 2 + Architecture Amendment v1.3
foundations on branch `feat/m2-standards-skills`). This file is the hand-off record for
future sessions: update it in the same change as the code. Forward plan:
[ROADMAP.md](ROADMAP.md).

Legend: ✅ implemented and verified · 🟡 partial / contract only · ⛔ not started

## Milestone 0 — Repository & architecture foundation ✅

| Item | Status | Evidence |
|---|---|---|
| Monorepo, toolchain pins (`.ruby-version`, `.node-version`, `packageManager`) | ✅ | ADR-0001 |
| Root scripts `bin/setup`, `bin/dev`, `bin/check` | ✅ | `bin/check` runs every CI gate |
| CI workflow (`.github/workflows/ci.yml`) | 🟡 | Written with verified action versions; **not yet run on GitHub** (no remote) |
| Docker Compose (PostgreSQL 18) | 🟡 | Written; **not verified** — Docker daemon was not running. Native PostgreSQL 18.6 used |
| Architecture docs, ADRs 0001–0010, threat model, module boundaries, domain model, event catalog, execution contracts, research protocol draft | ✅ | `docs/` |
| Agent instructions (`AGENTS.md`, `CLAUDE.md` import) | ✅ | |

## Milestone 1 — Organization & governance foundation ✅

| Item | Status | Evidence |
|---|---|---|
| Rails 8.1.4.1 API app, PostgreSQL 18, UUIDv7, composite tenant FKs | ✅ | `services/core-api/db/schema.rb`, integrity tests |
| Enterprise, companies, org units (domains/offices/departments), lifecycle | ✅ | model + importer tests |
| Roles, positions, temporal reporting lines, AI employee identities, temporal assignments | ✅ | |
| Capability registry + temporal ownership (provisional, derived from mandates) | ✅ | |
| Blueprint v0.3 (derived) + deterministic extractor + JSON Schema | ✅ | 7 domains, 23 offices, 12 companies, 109 departments, 347 positions |
| Idempotent reconciling importer (retire/reactivate, history, audit, outbox) | ✅ | `blueprint_importer_test.rb` |
| Role catalog (19 critical roles) + coverage/gap reporting | ✅ | gaps on v0.3: `technical-lead`, `agent-learning-specialist` |
| Initial staffing (347 agent identities, idempotent) | ✅ | |
| Authentication: cookie sessions + CSRF + Origin check, bearer tokens, rate limit | ✅ | `sessions_test.rb` |
| Authorization: grants, Pundit, company visibility, 404 hiding | ✅ | `authorization_test.rb` |
| Audit log (append-only) + transactional outbox with schema-validated events | ✅ | `integrity_test.rb` |
| Organization APIs (OpenAPI 3.1; 100% declared-response coverage) | ✅ | `bin/rails test` |
| Manager web: shell, overview, organization explorer, agents, roles, capabilities, audit, search, themes | ✅ | see "Manager web" below |

### Manager web (`apps/manager-web`)
React 19.3 · TS 6.0.3 · Vite 8.3 · react-router 8.5 (`createBrowserRouter`) · TanStack Query 5 ·
CSS Modules + tokens · lucide-react. API types generated from OpenAPI (`gen:api`, drift check `check:api`).

| Feature | Status | Evidence |
|---|---|---|
| Sign-in/out with CSRF token handling (reset after sign-in, retry once on `csrf-token-invalid`), 401 → sign-in, 429/401/422 messages | ✅ | `auth.test.tsx`; signed in against the real API through the Vite proxy |
| Enterprise overview (blueprint provenance incl. "derived" warning, structural counts, companies table) | ✅ | real API: 13 / 7 / 23 / 109 / 347 / 2 gaps |
| Organization explorer: company switcher, company header (CEO, reports-to), leadership, unit tree; unit detail (breadcrumbs, head, positions, capabilities) | ✅ | `organization.test.tsx`; real API drill-down holding → software → department → agent |
| Agents directory (search, company filter, pagination) and agent detail (positions, reporting chain, unit capabilities, honest "No execution recorded") | ✅ | `agents.test.tsx`; real API |
| Roles (critical filter, gap highlighting) and capabilities (provisional taxonomy shown) | ✅ | real API |
| Audit & Security (blueprint import history, audit log) | ✅ | real API |
| Global search (⌘/Ctrl+K, debounce, keyboard navigation) | ✅ | `commandPalette.test.tsx`; real API |
| Light/dark/system themes, mobile drawer layout (< 900 px) | ✅ | `theme.test.tsx`; checked at 375 px |
| Planned modules visible but not navigable, labelled with their milestone | ✅ | `shell.test.tsx` |

## Milestone 2 — Standards & Skills foundation ✅ (see ADR-0011)

Objectives implemented and verified locally. Formal open items: commit the
branch, and the first GitHub CI run (needs a remote) to run the golden-path e2e
there and promote `rails-api-postgresql` from `candidate` to `verified`.

| Item | Status | Evidence |
|---|---|---|
| Canonical standards registry — 0.2.0 delivered 25 standards; now **0.3.0 with 27** (adds STD-GEN-006 policy and STD-GEN-007 rule for Amendment v1.3), provenance with `reviewed` flags | ✅ | `governance/standards/registry.v1.yaml`; sources checked 2026-11-22 (Brakeman, bundler-audit still unreviewed) |
| Skills registry — `requirements-analysis`, `independent-verification`, and (Amendment v1.3) `impact-analysis`; all `candidate`, 5 evaluation cases each | ✅ | `skills/`, `packages/contracts/schemas/work/*`, `schemas/experience/impact-prediction.v1` |
| Deterministic skill evaluators | ✅ | 15/15 cases classified as expected (`aeos-standards skills eval`) |
| Versioning + source metadata: schemas for registry, skill, golden path, standards lock, registry snapshot; immutable versions in core-api | ✅ | `packages/contracts/schemas/governance/` |
| `@aeos/standards`: loader, repository detection, Standards Resolver (with reasons), Standards Compiler (AGENTS.md block, CLAUDE.md import, skills for Claude Code + Codex, lock), CLI | ✅ | 38 unit tests, lint, typecheck |
| Output layout verified against official Claude Code, Agent Skills and Codex docs | ✅ | ADR-0011 table |
| Committed registry snapshot with drift check; Ruby/TS canonical JSON byte-identical | ✅ | `governance/registry.snapshot.json`, `packages/contracts/test-vectors/canonical-json.json` |
| Functional golden path `rails-api-postgresql` | ✅ (status `candidate`) | real e2e: `rails new` 8.1.4.1 → 6/6 verification checks passed (RuboCop, Zeitwerk, Brakeman, bundler-audit, db:prepare, Minitest) + no drift; ~3 s init, ~7 s verify locally; test databases dropped afterwards |
| core-api Standards context: snapshot import (schema + digest re-validation, version-bump and downgrade rules, retirement), audit + `standards.registry_imported` event, `/api/v1/registry*` read API | ✅ | 68 runs, 364 assertions, 0 failures; OpenAPI coverage 100%; import idempotent |
| Manager web: Standards & Compliance page (`/standards`: registry header with digest copy, Standards / Skills / Golden paths tabs, status legend, reviewed-source markers, version history, golden-path commands with their `env`) | ✅ | 29 manager-web tests; verified in the browser against the real API (0.2.0: 4 policies, 21 rules, 11 enforced / 10 documented / 4 proposed) |
| Full `AEOS_E2E=1 bin/check` on `feat/m2-standards-skills` | ✅ | exit 0: RuboCop (100 files), Zeitwerk, Brakeman 0, bundler-audit 0, core-api 69 runs / 367 assertions / OpenAPI 100%, contracts 28, standards lint+types+42 tests, snapshot + compiled instructions up to date, skill eval cases, manager-web lint/types/check:api/29 tests/build, golden-path e2e passed; no leftover databases |

## Architecture Amendment v1.3 — Continual Experiential Intelligence (NOW items) 🟡

Decision: [ADR-0012](adr/0012-continual-experiential-intelligence.md) · assessment:
[architecture/EXPERIENCE_IMPACT_ASSESSMENT.md](architecture/EXPERIENCE_IMPACT_ASSESSMENT.md).
Only foundations are in scope: no agent execution exists, so no real experience
is captured, stored or retrieved yet, and every guarantee below is
**contract-level** (JSON Schemas + the shared checker in `@aeos/contracts`), not
runtime enforcement. Milestone 2's objectives are implemented and verified
locally; its formal open items are listed in the Milestone 2 section.
Requirement text: [requirements/architecture-amendment-v1.3.md](requirements/architecture-amendment-v1.3.md).

| Item | Status | Evidence |
|---|---|---|
| Repository audit + impact assessment (8 areas, NOW / NEXT / LATER) | ✅ | `docs/architecture/EXPERIENCE_IMPACT_ASSESSMENT.md`; "Context Intelligence Plane" confirmed absent |
| ADR-0012 (system-level learning first, CEE/VED as logical contexts, evidence levels, sealing, lesson lifecycle, knowledge-layer separation) | ✅ | `docs/adr/0012-continual-experiential-intelligence.md` |
| Contracts `impact-prediction.v1`, `execution-metadata.v1`, `experience-episode.v1` with synthetic fixtures; shared invariant checker in `@aeos/contracts` (`checkPrediction`, `checkExecutionMetadata`, `checkEpisode`, stable problem codes) with violation fixtures; Ruby/TS schema agreement test | 🟡 contract-level | `@aeos/contracts` 82/82 tests: every valid fixture passes all invariants, 36 violation fixtures return exactly their expected codes, schema-invalid examples rejected at their expected paths; core-api `contract_compatibility_test` confirms Ruby (json_schemer) agrees on every schema verdict. Ruby port of the invariants: Milestone 3 |
| Registry 0.3.1: STD-GEN-006 (observation is not causation), STD-GEN-007 (pre-action impact prediction, medium+ risk), skill `impact-analysis` (candidate, medium+ risk) + evaluator `impact-prediction/v1` (reuses `checkPrediction`) | 🟡 documented, not enforced | `@aeos/standards` 47 tests (incl. risk gating: the skill ships only with STD-GEN-007; withdrawn registry skills are removed by the compiler), skill eval cases all classified correctly; snapshot `sha256:1a9ecea9…` imported into dev (7 standards + 1 skill new versions, version-bump rule exercised) |
| Independent review of the amendment foundations (fresh reviewer, read-only) | ✅ findings addressed at contract and document level | 2 blockers (late/rewritten predictions passed; independent verification bypassable) and 14 major findings (self-declared strong evidence, overstated fixture lesson, policy/invariant mismatch, optional predictions and self-assessed risk, no prediction↔outcome link, no tenant cross-checks, invariants not reusable, missing uuids, canonical-format gaps, no episode pinning, weak secret scan, cost double-counting, retrieval poisoning path, roadmap contradiction) → decisions D1–D16 in ADR-0012; runtime enforcement remains Milestone 3+ |
| Requirement documents stored verbatim | ✅ | `docs/requirements/master-implementation-prompt.md`, `docs/requirements/architecture-amendment-v1.3.md` (provenance for STD-GEN-006/007 instead of the ADR citing itself) |
| Roadmap with CEE / VED / AEOS-CEB placed in Milestones 3–9 with acceptance criteria | ✅ | `docs/ROADMAP.md` |
| Research protocol: Experiments A/B/C, AEOS-CEB tracks, controls | ✅ (draft, not locked) | `docs/research/EXPERIMENT_PROTOCOL.md` |
| Experience-specific threats (X1–X7) with honest statuses (contract-level vs runtime) | ✅ documented | `docs/security/THREAT_MODEL.md` |
| Full `AEOS_E2E=1 bin/check` after the review fixes | ✅ | exit 0: RuboCop 101 files, Zeitwerk, Brakeman 0, bundler-audit 0, core-api 82 runs / 484 assertions / OpenAPI 100%, contracts 82, standards 47 + snapshot/compiled-instructions/eval checks, manager-web lint/types/check:api/29 tests/build, golden-path e2e passed; no leftover databases |

Deliberately deferred (no producer or real data yet): experience tables,
retrieval, lesson storage and lifecycle, distillation, graph queries, benchmark
datasets, UI screens.

## Prepared contracts for later milestones 🟡

| Contract | File | Tests |
|---|---|---|
| Work Order v1 | `packages/contracts/schemas/work/work-order.v1.schema.json` | example valid / invalid example rejected |
| Work Order lifecycle v1 | `packages/contracts/schemas/work/work-order-lifecycle.v1.json` | states match schema, no terminal exits, every state reaches a terminal |
| Execution backend descriptor v1 | `packages/contracts/schemas/execution/execution-backend.v1.schema.json` | Claude Code CLI example (`unverified`) |
| Impact prediction v1, execution metadata v1, experience episode v1 | `packages/contracts/schemas/experience/` | synthetic fixtures (`data_origin: synthetic_fixture`), shared contract-level checker, violation fixtures with expected problem codes (ADR-0012) |

## Verified commands — Milestone 2 (iteration 2)

| Command | Result |
|---|---|
| `pnpm --filter @aeos/standards test` | 38 passed |
| `pnpm --filter @aeos/standards lint` / `typecheck` | 0 warnings / OK |
| `RBENV_VERSION=3.4.13 pnpm --filter @aeos/standards test:e2e` | 1 passed (real `rails new` + verification) |
| `node src/cli.ts skills eval` | 10/10 cases as expected |
| `CI=1 bin/rails test` (core-api) | 68 runs, 364 assertions, 0 failures; OpenAPI coverage 100% |
| `bin/rails aeos:standards:import` (twice) | `applied` (25 standards, 2 skills, 1 golden path), then `unchanged` |

## Verified commands (iteration 1)

| Command | Result |
|---|---|
| `bin/check` (all gates below + contracts + manager-web) | "All checks passed" |
| `cd services/core-api && bin/rails test` (with `CI=1`, eager-loaded) | 54 runs, 298 assertions, 0 failures; OpenAPI coverage 100% |
| `pnpm --filter @aeos/contracts test` | 21 passed (strict Ajv caught one schema defect, fixed) |
| `pnpm --filter @aeos/manager-web lint / typecheck / check:api / test / build` | 0 warnings / OK / matches contract / 22 passed / built |
| End-to-end in browser (Rails :3000 + Vite :5173) | sign-in, overview, explorer drill-down, agent detail, search, roles on mobile, audit — only expected pre-login 401s in console, no server errors |
| `bin/rubocop` | 89 files, no offenses |
| `bin/rails zeitwerk:check`, production eager load | OK (caught and fixed a leftover ActionMailer reference) |
| `bin/ci` (Rails local CI: setup, style, Zeitwerk, audit, Brakeman, tests, seeds) | all steps passed |
| `bin/brakeman --exit-on-warn` | 0 warnings |
| `bin/bundler-audit` | no vulnerabilities |
| `bin/rails db:seed` (twice) | second run: blueprint `unchanged`, roles unchanged, 347 already staffed |
| API latency on v0.3 data (local, warm) | all M1 endpoints 18–58 ms, bounded query counts |

## Known limitations / open items
- Canonical `ai_enterprise_org_blueprint_v0_3.json` not supplied; current
  blueprint is `derived` from the UI demo export (ADR-0006).
- v0.3 has no functional reporting inside subsidiaries; department positions
  report to the company CEO (`basis: derived`).
- Capability taxonomy is still provisional (one per mandate); a reviewed
  taxonomy was not part of Milestone 2.
- Golden path `rails-api-postgresql` stays `candidate` until CI runs its e2e
  test on GitHub (no remote yet).
- Both skills are `candidate`: no real agent outputs have been evaluated
  (requires Milestone 4). Python and Rust standards are `proposed` (no golden
  path enforces them yet).
- No automated secret scanning (STD-GEN-001 is `documented`).
- OWASP's CSRF cheat sheet now recommends `Sec-Fetch-Site` checks; core-api
  uses the Rails token + exact Origin check (accepted fallback) — backlog item.
- No write APIs for organization changes yet (blueprint/CLI only); grant
  management is CLI-only.
- Outbox relay not implemented (no consumer yet); events accumulate.
- Packwerk boundary checks deferred (MODULE_BOUNDARIES rule 1 is review-enforced).
- Production deployment artifacts (Dockerfile, reverse proxy) not created.
- Codex CLI on this machine is broken (missing platform binary); not evaluated.
- Temporal CLI not installed; ADR-0009 remains Proposed.
- Contract follow-ups raised during UI integration: `PositionSummary.reports_to`
  has no occupant (UI cannot name the manager agent without another request);
  audit `before` cursor is a timestamp (ties at page boundaries can be skipped —
  use an `(occurred_at, id)` cursor); no role detail endpoint.
- Agent display names equal position titles (identities were staffed from
  positions); persona naming is a product decision not yet made.
- manager-web: no route-level code splitting (~454 kB JS, 137 kB gzip); contrast
  checked by hand, no automated axe run yet; `openapi-typescript` 7.13 declares a
  TypeScript ^5 peer (generation works with TS 6, `check:api` passes).
- Vite dev server serves many unbundled modules on full reloads (slow first paint
  in dev only; production build is bundled).

## Next work (Milestone 3 — Execution contracts & Work Orders)
1. Work Orders in core-api: tables, lifecycle enforcement from
   `work-order-lifecycle.v1`, budgets and runaway limits, approvals with
   independent-review rules, audit + `work_order.*` events (schemas first).
2. Capability matching (required capabilities → owning units/agents) and an
   execution backend registry backed by `execution-backend.v1` descriptors.
3. Temporal spike (Ruby SDK vs TS bridge, ADR-0009) and the outbox relay.
4. Agent-run request/result contracts (portable handoff package) and a
   deterministic local runner that pins a registry digest and compiles
   standards into an isolated worktree (M4 prep).
5. Run the golden-path e2e in CI and mark `rails-api-postgresql` `verified`.
6. Experience foundations (ADR-0012, NEXT): AgentRuns store finalized
   `execution-metadata.v1`; sealed `impact-prediction.v1` records for medium+
   governing risk stored append-only with a control-plane `received_at` before
   the runner's first file- or state-changing action; `agent_run.impact_predicted`
   event; Ruby port of the shared invariants passing the same violation
   fixtures. Acceptance criteria in [ROADMAP.md](ROADMAP.md).
