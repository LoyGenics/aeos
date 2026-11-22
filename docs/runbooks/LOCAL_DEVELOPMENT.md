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
| Import the standards registry snapshot (idempotent; also run by seeds) | `bin/rails aeos:standards:import` |

## Standards & Skills OS (`@aeos/standards`)
Run from the repo root; the CLI runs TypeScript directly on Node 26 (no build).

| Task | Command |
|---|---|
| Registry summary (version, digest, counts) | `pnpm --filter @aeos/standards cli registry summary` |
| Detect a repository's technologies | `pnpm --filter @aeos/standards cli detect services/core-api` |
| Explain which standards apply | `pnpm --filter @aeos/standards cli resolve <dir> --task-type feature --role backend-engineer --risk medium` |
| Compile AGENTS.md / CLAUDE.md / skills / lock into a project | `pnpm --filter @aeos/standards cli compile <dir>` (add `--check` to fail on drift) |
| List / create / verify a golden-path project | `pnpm --filter @aeos/standards cli golden-path list` · `golden-path init rails-api-postgresql ../demo_api` · `golden-path verify ../demo_api` |
| Grade skill evaluation cases | `pnpm --filter @aeos/standards cli skills eval` |
| Regenerate / check the committed snapshot | `pnpm --filter @aeos/standards snapshot` · `check:snapshot` |
| Unit tests / lint / types | `pnpm --filter @aeos/standards test` · `lint` · `typecheck` |
| Real golden-path e2e | `pnpm --filter @aeos/standards test:e2e` |

Relative paths given to the CLI resolve from `packages/standards` when run
through `pnpm --filter`; pass absolute paths to be safe.

`test:e2e` runs the real `rails new` and every verification command. It needs
Ruby 3.4 on `PATH` (e.g. `RBENV_VERSION=3.4.13`), `gem install rails -v 8.1.4.1`,
and a reachable PostgreSQL (libpq variables such as `PGHOST`, `PGUSER`,
`PGPASSWORD` are honoured). It drops the test database it creates.

Changing a standard, skill or golden path: edit the YAML/Markdown, **bump its
`version`**, run `pnpm --filter @aeos/standards snapshot`, commit both. CI fails
on a stale snapshot; core-api rejects content changes without a version bump.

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
