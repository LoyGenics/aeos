# Deploying on Coolify

> **Not deployed.** AEOS runs locally (`bin/dev`, see `LOCAL_DEVELOPMENT.md`) by
> decision of 2026-11-28. This runbook is kept for when a shared, always-on server
> is needed (team access over the network, multi-day workflows, inbound webhooks).

Production stack: `docker-compose.coolify.yml` (PostgreSQL 18, core-api, manager-web
behind nginx on one origin). Temporal and the workflow worker are not deployed
(ADR-0016: agent runs need a runner with provider credentials).

## Create the resource
1. Project **LoyGenics → production** → *New Resource* → *Docker Compose* from the
   `loygenics-org` GitHub App source, repository `LoyGenics/aeos`, compose file
   `/docker-compose.coolify.yml`, branch `main` (or a feature branch for previews).
2. Coolify generates `SERVICE_USER_POSTGRES`, `SERVICE_PASSWORD_POSTGRES` and
   `SERVICE_PASSWORD_64_RAILS` (Rails `SECRET_KEY_BASE`) on first deploy. Do not
   paste secrets into the compose file.
3. Give the `web` service its domain (Coolify sets it from `SERVICE_FQDN_WEB_80`),
   then set `AEOS_ALLOWED_HOSTS` to that host name so Rails enforces host
   authorization.
4. Deploy. The first boot runs `bin/rails db:prepare`: schema, blueprint, roles,
   347 staffed agents, standards registry and the deterministic backend.

## After the first deploy
Create the first administrator from the core-api container terminal (you choose
the password at the prompt; it is never stored in Coolify):
```bash
bin/rails aeos:principals:create_admin EMAIL=you@example.com NAME="Your Name"
```
Health checks: `GET /healthz` (nginx) and `GET /up` (Rails through the proxy).

## Notes
- TLS terminates at Coolify's proxy; core-api runs with `assume_ssl`/`force_ssl`, and
  nginx preserves `Host` so the CSRF Origin check matches the browser origin.
- `/api/v1/world/stream` (SSE) is proxied without buffering; each open Living World
  tab holds a Puma thread for up to 300 s (`RAILS_MAX_THREADS`, default 16).
- Back up the `postgres-data` volume; organizational history is never deleted.
