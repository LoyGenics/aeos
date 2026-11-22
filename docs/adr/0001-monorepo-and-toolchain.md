# ADR-0001: Monorepo layout and toolchain versions

- Status: Accepted
- Date: 2026-11-22

## Context
AEOS spans a Rails control plane, a React manager UI, language-neutral contracts,
and (later) TypeScript/Python/Rust workers. Contracts must evolve atomically with
their producers and consumers.

Verified on 2026-11-22 (registry queries: `gem search -r`, `npm view`,
`https://nodejs.org/dist/index.json`, `gh api repos/<action>/releases/latest`):

| Component | Version | Evidence |
|---|---|---|
| Ruby | 3.4.13 (installed); 4.0.10 available in ruby-build | `ruby -v`, `ruby-build --definitions` |
| Rails | 8.1.4.1 | `gem search -r -e rails` |
| PostgreSQL | 18.6 (local) | `postgres --version` |
| Node.js | 26.x is LTS ("Lithium") since 26.13.0 (2026-10-28) | nodejs.org dist index |
| pnpm | 12.4.1 installed (12.21.0 latest) | `pnpm --version`, `npm view pnpm` |
| TypeScript | 7.0.2 latest, **6.0.3 used** | `npm view typescript dist-tags` |
| typescript-eslint | 8.73.0, peer `typescript >=4.8.4 <6.1.0` | `npm view typescript-eslint peerDependencies` |
| Vite / @vitejs/plugin-react | 8.3.8 / 6.3.0 (peer vite ^8) | `npm view` |
| React | 19.3.1 | `npm view react` |
| GitHub Actions | checkout v7, setup-node v7, pnpm/action-setup v6, ruby/setup-ruby v1 | `gh api …/releases/latest` |

## Decision
- One Git monorepo with conventional top-level areas: `services/` (deployable
  backends), `apps/` (UIs), `packages/` (shared libraries and contracts),
  `organization/` (versioned org data), `governance/` (standards/policies),
  `docs/`, `infrastructure/`. Directories are created only when they hold
  working code.
- pnpm workspaces for JS/TS (`apps/*`, `packages/*`); Bundler for Ruby inside
  `services/core-api`.
- Ruby 3.4.13 (newest installed, supported until 2028-03). Ruby 4.0 upgrade is a
  separate, tested change.
- Node 26 LTS (`.node-version`), TypeScript 6.0.x because typescript-eslint
  does not yet support TS 7.
- Root `bin/setup`, `bin/dev`, `bin/check`; CI runs the same gates.

## Alternatives considered
- Polyrepo: rejected — contract changes would need coordinated multi-repo releases.
- Turborepo/Nx: not needed at current size; pnpm filters suffice.
- TypeScript 7 (native): rejected for now — lint toolchain incompatibility.

## Consequences
Single CI pipeline; contracts can be validated against both Ruby and TS in one
change. Root scripts must stay in sync with CI (`bin/check` mirrors CI).

## Revisit when
typescript-eslint supports TS 7; Ruby 4.x is verified with pg/bcrypt/json_schemer;
CI time exceeds ~10 minutes (consider task caching).
