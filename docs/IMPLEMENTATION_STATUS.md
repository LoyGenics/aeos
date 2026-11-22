# Implementation status

Last updated: 2026-11-22 (iteration 1). This file is the hand-off record for
future sessions: update it in the same change as the code.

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

## Prepared contracts for later milestones 🟡

| Contract | File | Tests |
|---|---|---|
| Work Order v1 | `packages/contracts/schemas/work/work-order.v1.schema.json` | example valid / invalid example rejected |
| Work Order lifecycle v1 | `packages/contracts/schemas/work/work-order-lifecycle.v1.json` | states match schema, no terminal exits, every state reaches a terminal |
| Execution backend descriptor v1 | `packages/contracts/schemas/execution/execution-backend.v1.schema.json` | Claude Code CLI example (`unverified`) |
| Standards registry v1 | `packages/contracts/schemas/governance/standards-registry.v1.schema.json` + `governance/standards/registry.v1.yaml` | registry validates; "enforced" requires a CI check |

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
- Capability taxonomy is provisional (one per mandate) until Milestone 2.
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

## Next work (Milestone 2 → 3)
1. Standards & Skills OS: Standards Resolver (repo tech/framework/task/role/risk →
   relevant standards), Skills registry with versioning and evaluation evidence,
   Standards Compiler emitting `AGENTS.md`/`CLAUDE.md`/lint configs for a Rails
   Golden Path; verify target file formats against current official docs.
2. Work Orders in core-api: tables, lifecycle enforcement from the shared state
   machine, budgets/limits, audit + `work_order.*` events, approvals.
3. Temporal spike (Ruby SDK vs TS bridge), outbox relay, execution backend registry.
4. Agent-run request/result contracts and the deterministic local runner (M4 prep).
