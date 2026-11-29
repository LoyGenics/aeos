# ADR-0025: Enterprise operations lifecycle (customer request to delivery)

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W6)
- Builds on: [ADR-0004](0004-authentication-and-authorization.md) (authorization), [ADR-0009](0009-durable-workflows-temporal.md) (Rails owns Work Order state), [ADR-0012](0012-continual-experiential-intelligence.md) (agents never approve), [ADR-0017](0017-execution-requests-from-the-manager-ui.md), [ADR-0018](0018-standing-approval-policies.md)
- Requirements: constitution 5.3 (Customer Intake, Delivery and Acceptance), 5.4 (dependency management), 7.1–7.5; gap register C-5.3-02, C-5.4-01, C-7.1-02, C-7.1-04, C-7.4-03

## Context

Work Orders, approvals, independent acceptance and the software pipeline exist, but
nothing connects a customer's request to them. Parent/child Work Orders and
`requesting_company` were modelled and untested; `work_orders.dependencies` was
inert jsonb; "delivered" was only a state label. Operators created Work Orders by hand
and could not see what a request needed, what blocked it or when it could be
delivered. Customers are not principals yet (no portal, C-7.3-01).

## Decision

1. **Customer Intake context** (`CustomerIntake::`, tenant tables with composite
   foreign keys): `customer_requests` (requester name, contact and organization;
   receiving company and optional requesting subsidiary; problem statement,
   desired outcome, constraints, priority, attachments as references only — a
   reference with a URI scheme must be http(s)); `customer_request_plans`
   (versioned plans); `customer_request_events` (append-only ledger, added to
   `Governance::AppendOnlyGuard`). Requester contact details never enter events.
2. **Request lifecycle** `received → analyzing → planned → in_delivery → delivered`,
   plus `declined` (terminal, reason required, people only) and
   `delivered → in_delivery` when the customer asks for a revision. The state machine
   is a contract (`customer-request-lifecycle.v1.json`); transitions marked `via`
   happen only inside their service, so the generic endpoint cannot approve a plan,
   deliver or reopen.
3. **Plans never approve themselves.** A plan version (`customer-request-plan.v1`:
   items with acceptance criteria, required capabilities, dependencies by item ref,
   optional company, assignee, risk, and an optional carried-over Work Order) may be
   submitted by a person, a service or an analysis agent with manage rights. Only a
   **person other than the author** may approve it — enforced by policy, service and
   a database check. Approval needs manage rights on every company the plan touches
   (cross-company items create Work Orders in the providing subsidiary with the
   request's company as `requesting_company`). Plan content is sealed once
   submitted; at most one draft and one approved version exist at a time.
4. **Approval turns the plan into Work Orders** through `WorkManagement::Lifecycle`:
   a parent Work Order for the request (first approval) and one draft child per new
   item (`parent_work_order_id`, existing delegation-depth caps). Children still need
   their own `before_execution` approval and independent acceptance; nothing here
   approves or accepts Work Orders.
5. **Dependency edges are authoritative** (`work_order_dependencies`, kinds `blocks`
   and `informs`). Adding an edge is refused when it would close a cycle, checked over
   the enterprise's whole graph under a transaction-scoped advisory lock. The lifecycle
   refuses `enqueue` and `start` while a `blocks` dependency is not accepted or
   delivered. Edges are retired with a reason, never deleted.
   `work_orders.dependencies` stays as captured input and is not read.
6. **Replanning** is a new version. Approving it carries listed children over,
   cancels dropped children that have not started (draft … failed, rework required),
   **refuses** to drop queued, running or in-review children, retires the superseded
   version's edges and adds the new ones. Every version, its author, decider, reason
   and triggering Work Order stays readable.
7. **Progress and blockers are computed, never stored or estimated**: roll-up of
   child states (required vs optional, accepted share), and blockers — a waiting
   Work Order whose blocking dependency is not accepted, blocked/failed children,
   required children rejected or cancelled, active runs without evidence for
   `stale_run_minutes` (default 15), approvals and plan decisions pending longer than
   `approval_pending_hours` (default 24). The parent Work Order is a coordination
   record: AEOS never moves it through approval or acceptance on anyone's behalf.
8. **Allocation suggestions** rank staffed candidates of the existing capability
   matcher in-house first, owner before contributor, then by workload read from
   persisted records (open Work Orders the agent is responsible for, active runs).
   Candidates in other subsidiaries are marked cross-company. Suggestions assign
   nothing; a separate assignment endpoint sets unit/agent on Work Orders that are
   not executing, within their own company.
9. **Delivery and acceptance stay human.** A person delivers once every required item
   of the approved plan is accepted; accepted children move to `delivered` in the same
   transaction. The customer's answer (`accepted`, or `revision_requested` with a
   note) is recorded by a person on the customer's behalf.
10. Integration events `customer_request.{received,state_changed,plan_submitted,plan_decided}`
    and `work_order.dependency_{added,retired}`; twelve OpenAPI operations; Manager UI
    "Customer Requests" (intake, plan in dependency order, blockers, plan editor and
    revision, decision, allocation, delivery, history).

## Alternatives considered

- **Plans as Work Orders created immediately in draft:** no versioned record of what
  was proposed and decided, agent-authored drafts would create Work Orders before
  any person reviewed them, and replanning would mutate history.
- **Auto-advance the parent Work Order from its children:** would let the system
  approve and accept on someone's behalf (ADR-0012); the roll-up is reported instead.
- **Auto-draft a revision when a child fails:** needs a hook in every failing path or
  a scheduler; blockers surface the failure and the UI pre-fills the revision.
- **Keep dependencies in the jsonb column:** no referential integrity, no indexable
  cycle check, no retirement history.
- **Customer as a principal now:** depends on external principals (C-19.1-01); out of
  scope. Acceptance is recorded by a person and attributed to them.

## Consequences

- Cross-company plans are approved by enterprise admins or people managing every
  company involved; a company manager alone cannot route work into another subsidiary.
- The parent Work Order stays in `draft` unless people move it; Work Order lists show
  it as draft (known wart; a container flag can come later).
- Declining is not offered once delivery started; open children are cancelled per
  Work Order.
- The workflow worker now gets a 422 on `enqueue`/`start` for Work Orders with unmet
  blocking dependencies; such Work Orders are reported as waiting, not failed.

## Revisit when

- Customers get principals and a portal (C-7.3-01, C-7.3-03): move acceptance to them.
- A worker needs to schedule dependent children automatically.
- Requests need budgets, deadlines or estimates rolled up from their children.
- Delivery needs artifacts (C-5.2-10) rather than Work Order states as evidence.

## Amendment (2026-11-29, QA1 review): replays and references stay within what the caller can see

QA1 (`qa1_idempotency_replay_test.rb`, `qa1_cross_company_references_test.rb`) and the
follow-up tests in `governance_hardening_api_test.rb` showed company-scoped managers
reading or reaching into companies they cannot see:

- **Idempotent replays** (`WorkManagement::Lifecycle.create!`, `CustomerIntake::Lifecycle.create!`)
  returned whatever matched `(enterprise, idempotency_key)`. A replay now returns the
  record only when it belongs to the same company; a key used in another company is
  refused with 422 `urn:aeos:problem:idempotency-key-conflict`, revealing nothing about
  that record. The unique index stays enterprise-wide (no migration).
- **References in request bodies.** `parent_work_order_id` and `responsible_agent_handle`
  on Work Order creation, and the agent in `…/assignment`, are resolved through the
  caller's policy scope (invisible = unknown, 422); the agent must also hold a current
  position in the Work Order's company (decision 8, "within their own company").
  Approving a plan needs manage rights on every company its assigned agents are staffed
  in (an agent without a position: enterprise admins only).
- **Cycle errors** are still checked over the whole enterprise graph but name only Work
  Orders the caller can see ("(a Work Order you cannot see)" otherwise).
- **Progress** keeps each item's key, title, state and company (the roll-up needs them)
  but, for a Work Order in a company the reader cannot see, withholds its description and
  assignees (`work_order_visible: false`), its transition reason and run details in
  blockers, and dependency edges to Work Orders the reader cannot see.
