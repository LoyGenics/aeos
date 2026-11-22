# {{project_name}}

Rails 8.1 JSON API on PostgreSQL, created from the AEOS golden path
`rails-api-postgresql`.

## Commands

```bash
bin/setup                 # install gems, prepare the database
bin/rails server          # http://localhost:3000 (GET /up is the health check)
bin/rails test            # Minitest
bin/rubocop               # style (RuboCop Omakase)
bin/brakeman              # static security analysis
bin/bundler-audit         # dependency vulnerability audit
```

## Agent instructions

`AGENTS.md` (shared by Claude Code and Codex) and `CLAUDE.md` contain a block
generated from the AEOS standards registry; `.aeos/standards.lock.json`
records which registry snapshot produced it. Do not edit the generated block by
hand — change the registry and recompile:

```bash
aeos-standards compile . --check   # fails if the generated files drifted
```
