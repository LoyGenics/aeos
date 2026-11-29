# ADR-0018: Standing approval policies

- Status: Accepted
- Date: 2026-11-28
- Deciders: Principal Architect (requested by the product owner)
- Refines: [ADR-0004](0004-authentication-and-authorization.md) (authorization) · Keeps: [ADR-0012](0012-continual-experiential-intelligence.md) (independent review; agents never approve)

## Context

Every Work Order needs an approved `before_execution` approval and an independent
reviewer before it can run. For a single operator running many low-risk sandbox
tasks, clicking Approve twice per Work Order is friction without much added
safety. Agents must still never approve their own work, and the database already
forbids an author resolving their own approval when independent review is required.

## Decision

A **standing approval policy** is a person's bounded, revocable pre-authorization:

- Created only by a **human** who can approve for that company (company manager or
  enterprise admin); revoked by its author or an enterprise admin. Services and AI
  principals can never create one.
- Scope fixed by the database: approval kind `before_execution`, `max_risk = 'low'`,
  one company, `expires_at` at most **90 days** after creation.
- When a `before_execution` approval is requested, the first active policy that may
  approve it resolves it as `approved`: `resolved_by_principal_id` is the policy
  author (the person who authorized it) and `resolved_by_policy_id` names the
  policy; the note says which policy approved and when it expires. The Work Order
  then advances `ready → approved` with the policy as actor.
- A policy **refuses** when the Work Order is not low risk, touches a high-impact
  risk domain (security, financial, legal, health, privacy), was requested by the
  policy author while independent review is required, or when the author is no
  longer active or no longer allowed to approve for that company. Refusal leaves
  the approval pending for a person.
- Every creation, revocation and policy approval is audited; `approval.resolved`
  events keep their schema (the authorizing person is the resolver).
- Running the work is still an explicit act (CLI or "Run with AI agents"); acceptance
  after QA stays a manual, independent decision.

## Alternatives considered

- **Let the worker or an agent approve low-risk work:** violates ADR-0012; no human
  decision behind the approval.
- **Turn off approvals for low risk in the lifecycle contract:** removes the audit
  trail and the decision owner.
- **Unbounded policies:** forgotten authorizations keep approving; the 90-day bound
  and revocation keep the decision current.

## Consequences

- Low-risk Work Orders requested by someone other than the policy author reach
  `approved` without clicks; medium and higher risk still need a person each time.
- The approver of record for policy approvals is the person who created the policy.
- Revoking access of the author silently disables their policies (checked on use).

## Revisit when

- Policies need finer conditions (repository, capability, budget ceiling).
- Approvals other than `before_execution` (e.g. acceptance) are considered for
  pre-authorization — that would need a new ADR.

## Amendment (2026-11-29): a person's approval advances the Work Order

Observed with WO-0002: after the reviewer approved its `before_execution` approval,
the Work Order stayed in `ready` until someone also clicked Approve on the Work
Order. That second click recorded no new decision. It needs the same right as
resolving (manage rights on the company), and the lifecycle gate only checks that an
approved approval exists.

So `POST /api/v1/approvals/{id}/resolve` with `approved` now also moves a Work Order
in `ready` to `approved` in the same transaction (`Lifecycle.advance_after_approval!`),
recorded with the approving person as actor and the approval id in the reason.
Rejections, other approval kinds and Work Orders in other states are left alone. The
explicit `approve` transition remains for approvals resolved before this change.

## Amendment (2026-11-29, QA1 review): only people approve and accept

QA1 showed with failing tests that the workflow worker's service principal and an AI
principal with `company_manager` rights could resolve a `before_execution` or an
organization-change approval and accept work in review: the resolve policy and the
lifecycle checked manage rights and authorship, never the principal kind. That
contradicts this ADR's own rejected alternative ("let the worker or an agent approve:
violates ADR-0012").

- `Governance::ApprovalPolicy#resolve?` requires a human principal (403), and
  `ApprovalResolver.resolve!` refuses non-human principals (422) as a second line.
  Standing approval policies keep resolving through `resolve_by_policy!` (system actor,
  the authorizing person recorded as resolver) — unchanged.
- Every lifecycle transition flagged `requires_independent_reviewer` (today `accept`)
  needs a human actor, whatever the Work Order's approval policy says. The worker keeps
  `enqueue`, `start`, `submit_for_review` and `fail`.
- Independence can be waived only for low-risk work: `WorkOrder#independent_review_required?`
  is always true from medium risk up (also for rows stored before this rule); creating a
  medium+ Work Order with `approval_policy.independent_review_required: false` is refused;
  `resolve!` applies the author check whenever the Work Order requires independence, even
  if its approval row was requested under a waived policy.

Tests: `qa1_human_only_governance_test.rb`, `governance_hardening_api_test.rb`.
Alternatives considered: refusing only in the controller (code calling the resolver
directly would still approve); an "acceptance" approval kind (needs its own ADR, see
"Revisit when").
