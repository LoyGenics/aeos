# ADR-0004: Authentication and authorization foundations

- Status: Accepted
- Date: 2026-11-22

## Context
Principals are humans, AI agents and services (master prompt §10.1).
Organization membership must never imply access. The browser UI and machine
clients have different threat models.

## Decision
- **Principals** (`Identity::Principal`, kind human|ai|service) are the only
  authorization subjects. AI principals must reference an agent (DB constraint);
  only humans may have passwords (DB constraint).
- **Browser sessions**: `POST /api/v1/session` with email/password
  (`has_secure_password`, bcrypt, `authenticate_by`). On success the session is
  reset (fixation defence) and a server-side `Identity::Session` row is created;
  the encrypted, HttpOnly, SameSite=Lax cookie holds only its id. Sessions expire
  (12 h) and can be revoked.
- **CSRF**: Rails `RequestForgeryProtection` with `protect_from_forgery with:
  :exception` plus Origin checking (`forgery_protection_origin_check`, which must be
  re-enabled on the API base controller because including the module resets it —
  found by a failing test). Token from `GET /api/v1/csrf` or the session response.
- **Bearer tokens** for non-browser principals: `aeos_` + 40 base58 chars,
  SHA-256 digest stored, prefix kept for identification, expiry + revocation.
  CSRF is skipped only when a *valid* bearer token is presented (a forged
  `Authorization` header does not bypass CSRF — tested).
- **Rate limiting**: Rails 8 `rate_limit` on sign-in (10 / 3 min per IP).
- **Authorization**: Pundit policies with `verify_authorized` on every action.
  `Identity::AccessGrant` (enterprise_admin, viewer, auditor, company_manager)
  scoped to the enterprise (company_id NULL) or one company. `Visibility`
  computes visible companies; detail endpoints return 404 for invisible
  records (existence is not revealed).

## Alternatives considered
- Bearer tokens in browser storage: rejected (XSS token theft).
- Devise / OmniAuth: more surface than needed now; SSO/OIDC can be added as a
  separate authentication method later.
- Action Policy: richer, but Pundit is smaller and widely understood.

## Consequences
Production needs a shared cache store for rate limits across processes and
`SECRET_KEY_BASE` from the environment. Same-origin deployment (or a reverse
proxy) is required for cookie sessions; no CORS is configured.

## Revisit when
SSO/OIDC is required, write actions with company-scoped approval policies arrive
(M3), or runner authentication needs mTLS/short-lived credentials (M4).
