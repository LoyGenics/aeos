# core-api — AEOS Enterprise Control Plane

Rails 8.1 API-only modular monolith. Owns durable business state and
authorization. Contract: [`packages/contracts/openapi/core-api.v1.yaml`](../../packages/contracts/openapi/core-api.v1.yaml).

| Context | Namespace | Docs |
|---|---|---|
| Organizations | `Organizations::` | [domain model](../../docs/architecture/DOMAIN_MODEL.md) |
| Workforce | `Workforce::` | |
| Capabilities | `Capabilities::` | |
| Identity & Access | `Identity::`, `Visibility` | [ADR-0004](../../docs/adr/0004-authentication-and-authorization.md) |
| Governance | `Governance::`, `Aeos::Contracts` | [event catalog](../../docs/architecture/EVENT_CATALOG.md) |

```bash
bin/rails db:prepare db:seed     # schema + blueprint, role catalog, staffing, dev admin
bin/rails server                 # http://localhost:3000
bin/rails test                   # Minitest; integration tests validated against OpenAPI
bin/rubocop && bin/brakeman && bin/bundler-audit
bin/rails -T aeos                # blueprint import, role catalog, staffing, admins, tokens
```
