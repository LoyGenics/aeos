# AGENTS.md — instructions for AI coding agents working on AEOS

This file is the canonical instruction set for any coding agent (Claude Code,
Codex, others). `CLAUDE.md` imports it; do not duplicate its content elsewhere.

## Start here
1. Read `docs/IMPLEMENTATION_STATUS.md` (what exists, what is next) and
   `docs/architecture/OVERVIEW.md`.
2. Find the owning module in `docs/architecture/MODULE_BOUNDARIES.md` before editing.
3. Check `docs/DECISIONS.md`; a change that contradicts an ADR needs a new ADR.

## Non-negotiables
- Never claim something works unless you ran it. Report failing checks verbatim.
- Contracts first: HTTP shapes live in `packages/contracts/openapi/core-api.v1.yaml`;
  events, blueprints, Work Orders and backend descriptors in
  `packages/contracts/schemas/`. Change the contract and its tests in the same change.
- No simulated data in operational paths. Execution state without evidence is
  `no_activity_recorded`.
- Never delete organizational history; retire rows and record change events.
- Every tenant-owned table has `enterprise_id` with composite foreign keys.
- Every controller action is authorized (Pundit `verify_authorized`); detail
  endpoints return 404 for records the principal cannot see.
- No secrets in the repository. Generated dev credentials go to git-ignored files.
- No new dependency without a reason recorded in the PR/ADR.
- Do not create empty modules or placeholder pages.

## Commands
```bash
bin/setup          # first-time setup (gems, DB, seeds, pnpm)
bin/dev            # core-api :3000 + manager-web :5173
bin/check          # every CI gate — must pass before you finish
```
Focused: `cd services/core-api && bin/rails test`,
`pnpm --filter @aeos/contracts test`, `pnpm --filter @aeos/manager-web test|lint|typecheck|check:api`.

## Conventions
- Rails: bounded contexts are namespaces (`Organizations::`, `Workforce::`,
  `Capabilities::`, `Identity::`, `Governance::`) inside standard Rails dirs;
  RuboCop omakase; Minitest; integration tests are validated against OpenAPI
  automatically and must keep 100% response coverage.
- TypeScript: strict mode; API types are generated (`gen:api`), never hand-written.
- Commits: Conventional Commits (`feat(core-api): …`, `docs(adr): …`).
