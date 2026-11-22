# Local development

## Prerequisites
- Ruby 3.4.13 (`.ruby-version`), Bundler
- Node.js 26 LTS (`.node-version`), pnpm 12 (`corepack enable` or a global install)
- PostgreSQL 18+ — either native (default: local socket, current OS user) or
  `docker compose up -d postgres` with
  `export DATABASE_URL=postgres://aeos:aeos@localhost:5432/aeos_core_development`

## First run
```bash
bin/setup     # gems, database, seeds (blueprint, role catalog, staffing, dev admin), pnpm install
bin/dev       # core-api on :3000, manager-web on :5173 (proxies /api to :3000)
```
Open http://localhost:5173 and sign in as `admin@aeos.localhost`. The password is
`AEOS_DEV_ADMIN_PASSWORD` if you exported it before seeding; otherwise it was
generated into `services/core-api/tmp/dev-admin-credentials.txt` (git-ignored).

## Everyday commands
| Task | Command |
|---|---|
| All quality gates (same as CI) | `bin/check` |
| Rails tests (+ OpenAPI contract coverage) | `cd services/core-api && bin/rails test` |
| Contract tests | `pnpm --filter @aeos/contracts test` |
| Web tests / lint / types | `pnpm --filter @aeos/manager-web test` · `lint` · `typecheck` |
| Regenerate web API types after editing the OpenAPI file | `pnpm --filter @aeos/manager-web gen:api` |
| Re-import the blueprint (idempotent) | `cd services/core-api && bin/rails aeos:blueprint:import` |
| Apply role catalog / staff vacancies | `bin/rails aeos:roles:import` · `bin/rails aeos:workforce:staff` |
| Create an admin (any env) | `EMAIL=you@example.com bin/rails aeos:principals:create_admin` |
| Issue an API token | `EMAIL=you@example.com NAME=cli bin/rails aeos:tokens:issue` |

## Regenerating the v0.3 blueprint
```bash
ruby organization/blueprints/tools/extract_v0_3_from_demo.rb /path/to/demo_data.json \
  > organization/blueprints/aeos-org-blueprint.v0.3.0.yaml
```
The output is deterministic; `provenance.source_sha256` identifies the input.

## Troubleshooting
- `db:migrate` on a fresh database in Rails 8.1 loads `db/schema.rb` first; if
  you edit an unreleased migration, delete `schema.rb` and re-run `db:migrate`.
- Sign-in returns 403 `csrf-token-invalid` when the request Origin differs from
  the API host (e.g. a proxy that rewrites `Host`). Keep the Vite proxy's
  `changeOrigin` disabled.
