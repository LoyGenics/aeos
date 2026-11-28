# Threat model (Milestones 1–2 scope, living document)

Method: assets → trust boundaries → threats (STRIDE) → controls → gaps.
Status markers: ✅ implemented and tested · 🟡 partial · ⛔ not yet implemented.

## Assets
Organization structure and history; principal credentials and sessions; API
tokens; audit log; canonical standards registry, skills, golden paths and
committed snapshot; (future) Work Order data, repository contents, model/provider
credentials, cost ledger, experience records, Living World projections, research data.

## Trust boundaries
1. Browser ↔ core-api (same-origin through the dev proxy / reverse proxy).
2. Machine clients (services, runners, AI principals) ↔ core-api (bearer tokens).
3. core-api ↔ PostgreSQL.
4. Repository governance sources (`governance/`, `skills/`) ↔ `@aeos/standards` compiler/golden-path runner ↔ target workspace & `Standards::RegistryImporter`.
5. (M4) Control plane ↔ local/remote runners; runner ↔ provider CLIs; agent ↔ workspace.
6. (M4+) Untrusted content (web pages, repositories, downloaded skills) ↔ agents.
7. (M7) Authoritative execution events ↔ server-owned visual projection ↔ Living World / Operations Network UI.

## Threats and controls

| # | Threat | Control | Status |
|---|---|---|---|
| S1 | Credential stuffing / brute force on sign-in | bcrypt, `authenticate_by`, rate limit 10/3 min/IP, generic error | ✅ (rate limit needs a shared cache in prod 🟡) |
| S2 | Session fixation / hijack | `reset_session` on sign-in/out; encrypted HttpOnly SameSite=Lax cookie; server-side revocable sessions with expiry; `secure` cookie in production | ✅ |
| S3 | CSRF on cookie-authenticated requests | Rails authenticity token + Origin check (re-enabled on API base controller); only requests with a valid bearer token are exempt | ✅ tested (missing token, cross-origin, stale token, forged bearer header) |
| S4 | Token theft from storage | Bearer tokens hashed (SHA-256), shown once, expiring, revocable; browser never holds bearer tokens | ✅ |
| S5 | Registry / golden-path supply-chain tampering or command injection | Golden-path commands execute via no-shell `spawnSync(program, args)` with anchored variable regex validation before substitution; `Standards::RegistryImporter` re-validates every item against JSON Schema, recomputes byte-identical canonical JSON SHA-256 digests in Ruby, rejects unbumped edits and version downgrades, and retires removed items; `external_untrusted` skills stay `candidate` and are never compiled | ✅ contract/local verified (external skill intake review workflow M4+) |
| T1 | Cross-tenant reference / data mix-up | `enterprise_id` on every row + composite FKs; Pundit scopes per enterprise | ✅ tested |
| T2 | Tampering with audit or org history | App-level read-only models; database triggers reject UPDATE, DELETE and TRUNCATE on `audit_events`, `organization_change_events`, `work_order_transitions`, `impact_predictions`, `experience_episodes` for every role (`Governance::AppendOnlyGuard`, installed by `bin/docker-entrypoint` and `bin/rails aeos:db:append_only`); `ROLE=…` also revokes those privileges from the runtime role | ✅ tested (`append_only_guard_test.rb`); superusers can still disable triggers — run the app as a non-superuser role |
| R1 | Repudiation of admin actions | Audit events with actor, correlation and request ids | ✅ for M1–M2 actions |
| I1 | Company-scoped principal reads other companies | `Visibility` + policy scopes; 404 hides existence | ✅ tested |
| I2 | Membership implies access | Access only via explicit grants; no-grant principals get 403 | ✅ tested |
| I3 | Secrets in repo | No credentials committed; dev admin password generated into git-ignored file; `master.key` not used | ✅ repository scan in `bin/check` and CI (`pnpm --filter @aeos/contracts scan:secrets`: provider tokens, private keys, JWTs, AEOS tokens; fixture paths allowlisted with reasons) |
| I4 | Sensitive data in telemetry/events | Event envelope has no free-text prompt fields; policy documented | 🟡 enforced by review until M3 telemetry |
| D1 | Expensive queries | Pagination caps (200), search min length and per-type limits | ✅ |
| E1 | Privilege escalation via grants | Grants created only by bootstrap/CLI tasks in M1; DB constraints on scoped roles | ✅ (grant-management API will need approval policy ⛔) |
| E2 | Agent executes privileged or arbitrary operations | Claude Code sessions (ADR-0016) run in an isolated git worktree with an explicit tool allow-list (`--permission-mode dontAsk`, anything unlisted denied), no user MCP servers/hooks/settings, a minimal environment, approval-required tools never allowed headless; planning agents are read-only; the architect can only select operator-approved verification commands; the worker strips its own credentials from `process.env` before running agent-written code. Not a hostile-code boundary: `Bash` runs on the host and can reach the network (E5) | 🟡 tested with a fake CLI; host isolation ⛔ |
| E6 | Worker token misuse | `AEOS Workflow Worker` is a `service` principal with only company_manager grants; token hashed, expiring, rotated on re-provision (old token revoked, audited), stored in a git-ignored 0600 `.env.local`, never printed | ✅ tested (`service_provisioner_test.rb`) |
| E9 | Standing approval policy used to bypass review | Policies are human-created only, database-limited to low risk, `before_execution` and ≤ 90 days, refuse high-impact domains and the author's own requests under independent review, stop when the author loses approval rights, and are revocable; every policy approval names the authorizing person and the policy (ADR-0018) | ✅ tested (`standing_approval_policies_api_test.rb`) |
| E8 | Remote command execution on the worker host through the web | Execution requests (ADR-0017) carry only a repository key and agent handles; the worker resolves the key in an operator-local registry of absolute paths and verification commands and rejects unknown keys; only service principals claim, only the claiming worker starts | ✅ tested (`execution_requests_api_test.rb`, `dispatcher.test.ts`) |
| E7 | Unattended dispatch to a backend whose terms are unverified | Worker refuses unless the backend is `available` with `unattended_use: permitted` or the run is explicitly `--supervised`; probe never self-certifies `available`; humans approve Work Orders and accept results | ✅ tested (activities + Temporal e2e) |
| E3 | Prompt injection from untrusted content | M3–M4+: `context-packet.v1` frames experience and untrusted content strictly as `data_only` with non-compressible policy layers (ADR-0013); runtime tool authorization outside the model (M4) | 🟡 contract-level (`context-packet.v1`); ⛔ runtime (M4) |
| E4 | Runaway cost / recursion | Mandatory budget, retry, rework, delegation-depth and wall-clock limits in the Work Order contract; enforcement in M3 | 🟡 contract only |
| E5 | Containers treated as a hostile-code boundary | Documented: containers are not sufficient for hostile code; microVM/remote sandbox options in backend descriptor | ⛔ |
| X1 | Memory poisoning: false or malicious "experience" steers later agents | Evidence levels + `asserted_by` + evidence `produced_by`; agent assertion alone ≤ `hypothesis`; strong causal evidence must be tool-produced with a digest; lessons only `candidate` inside episodes; promotion only via reviewed registry change (ADR-0012). Contract-level only — no store or retrieval exists | 🟡 contract-level |
| X2 | Cross-tenant / cross-company leakage through experience retrieval | Mandatory `enterprise_id`; visibility needs its scope id; confidential/restricted never shareable (schema rules); shared checker rejects tenant mismatches across predictions, metadata and episodes; retrieval must filter in queries and tenant-check episode refs (M5) | 🟡 contract-level |
| X3 | Prompt injection persisted through stored lessons or evidence | Experience is evidence, not instructions (STD-GEN-004, ADR-0013 `data_only`); `external` evidence never supports a causal claim; until lesson validation (M7) retrieval injects only quoted relations/evidence summaries from verified same-company episodes, never candidate lessons. Depends on E3 runtime enforcement | ⛔ (contract fields only) |
| X4 | Secrets or customer data captured in episodes | No hidden-reasoning field; repository refs reject userinfo and query strings; parameter names allow-listed; shared secret scanner (gitleaks-style patterns) **detects** known secret formats in all three contracts — it is not a redactor and misses unknown formats; production episodes must declare redaction; redactor before persistence (M4) | 🟡 detection only |
| X5 | Negative transfer: an inapplicable lesson degrades work | Applicability + `not_applicable_when`; `skip_experience`; injected refs pinned by version/digest so usefulness can be measured (Experiments A/B) | ⛔ (M5+) |
| X6 | Rewriting predictions after the outcome (research fraud) | Seal is an unkeyed self-hash: it detects edits **after** a digest has been received elsewhere, not a rewrite-and-reseal before. Contract-level: episode ref `recorded_at` must equal the prediction's, prediction precedes the first action/repair. Trust anchor from M3: core-api stores predictions append-only and assigns `received_at` before the runner may act | 🟡 contract-level; ⛔ runtime (M3) |
| X7 | Selective reporting: an episode omits an inconvenient prediction, or the agent downgrades its own risk level | Episodes carry `governing_risk` from the Work Order; medium+ requires ≥ 1 prediction with `risk_level` ≥ governing risk; scoring loads predictions from the store by `execution_id`, never from the episode's list | 🟡 contract-level; ⛔ runtime (M3) |
| W1 | Visual deception / fabricated operational activity in AI Living World | `visual-state-projection.v1` forbids `working`/`collaborating`/`reviewing`/`learning`/`awaiting_approval`/`blocked` visual states without non-stale execution evidence, forbids active interactions when zero agents are running/reviewing or the stream is disconnected/stale, degrades expired evidence to `stale`/`offline`, and enforces `demo_banner_required: true` on isolated `demo_simulation` mode (ADR-0014; ambient motion separation is a UI rendering discipline) | ✅ contract-level (Ajv + Ruby `json_schemer`); 🟡 runtime in progress (M7) |

## Production hardening checklist (before any deployment)
- `SECRET_KEY_BASE`, `DATABASE_URL` from a secret manager; `force_ssl` stays on.
- Shared cache store (rate limiting) and `config.hosts` allow-list.
- Separate DB roles: migrations vs. runtime; runtime role without UPDATE/DELETE on append-only tables.
- Secret scanning and dependency audit in CI (bundler-audit is in place; add JS audit).
- Reverse proxy terminating TLS and serving manager-web on the same origin as `/api`.
