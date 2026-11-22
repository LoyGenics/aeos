# Threat model (Milestone 1 scope, living document)

Method: assets → trust boundaries → threats (STRIDE) → controls → gaps.
Status markers: ✅ implemented and tested · 🟡 partial · ⛔ not yet implemented.

## Assets
Organization structure and history; principal credentials and sessions; API
tokens; audit log; (future) Work Order data, repository contents, model/provider
credentials, cost ledger, research data.

## Trust boundaries
1. Browser ↔ core-api (same-origin through the dev proxy / reverse proxy).
2. Machine clients (services, runners, AI principals) ↔ core-api (bearer tokens).
3. core-api ↔ PostgreSQL.
4. (M4) Control plane ↔ local/remote runners; runner ↔ provider CLIs; agent ↔ workspace.
5. (M4+) Untrusted content (web pages, repositories, downloaded skills) ↔ agents.

## Threats and controls

| # | Threat | Control | Status |
|---|---|---|---|
| S1 | Credential stuffing / brute force on sign-in | bcrypt, `authenticate_by`, rate limit 10/3 min/IP, generic error | ✅ (rate limit needs a shared cache in prod 🟡) |
| S2 | Session fixation / hijack | `reset_session` on sign-in/out; encrypted HttpOnly SameSite=Lax cookie; server-side revocable sessions with expiry; `secure` cookie in production | ✅ |
| S3 | CSRF on cookie-authenticated requests | Rails authenticity token + Origin check (re-enabled on API base controller); only requests with a valid bearer token are exempt | ✅ tested (missing token, cross-origin, stale token, forged bearer header) |
| S4 | Token theft from storage | Bearer tokens hashed (SHA-256), shown once, expiring, revocable; browser never holds bearer tokens | ✅ |
| T1 | Cross-tenant reference / data mix-up | `enterprise_id` on every row + composite FKs; Pundit scopes per enterprise | ✅ tested |
| T2 | Tampering with audit or org history | App-level read-only models; no update/delete paths | 🟡 production DB role must lack UPDATE/DELETE on `audit_events`, `organization_change_events` |
| R1 | Repudiation of admin actions | Audit events with actor, correlation and request ids | ✅ for M1 actions |
| I1 | Company-scoped principal reads other companies | `Visibility` + policy scopes; 404 hides existence | ✅ tested |
| I2 | Membership implies access | Access only via explicit grants; no-grant principals get 403 | ✅ tested |
| I3 | Secrets in repo | No credentials committed; dev admin password generated into git-ignored file; `master.key` not used | ✅ (add secret scanning in CI ⛔) |
| I4 | Sensitive data in telemetry/events | Event envelope has no free-text prompt fields; policy documented | 🟡 enforced by review until M3 telemetry |
| D1 | Expensive queries | Pagination caps (200), search min length and per-type limits | ✅ |
| E1 | Privilege escalation via grants | Grants created only by bootstrap/CLI tasks in M1; DB constraints on scoped roles | ✅ (grant-management API will need approval policy ⛔) |
| E2 | Agent executes privileged or arbitrary operations | Not reachable in M1 (no execution). M4: isolated worktrees, sandbox, tool allow-lists, short-lived credentials, network restrictions | ⛔ |
| E3 | Prompt injection from untrusted content | M4+: untrusted content never elevated to instructions; tool authorization outside the model | ⛔ |
| E4 | Runaway cost / recursion | Mandatory budget, retry, rework, delegation-depth and wall-clock limits in the Work Order contract; enforcement in M3 | 🟡 contract only |
| E5 | Containers treated as a hostile-code boundary | Documented: containers are not sufficient for hostile code; microVM/remote sandbox options in backend descriptor | ⛔ |

## Production hardening checklist (before any deployment)
- `SECRET_KEY_BASE`, `DATABASE_URL` from a secret manager; `force_ssl` stays on.
- Shared cache store (rate limiting) and `config.hosts` allow-list.
- Separate DB roles: migrations vs. runtime; runtime role without UPDATE/DELETE on append-only tables.
- Secret scanning and dependency audit in CI (bundler-audit is in place; add JS audit).
- Reverse proxy terminating TLS and serving manager-web on the same origin as `/api`.
