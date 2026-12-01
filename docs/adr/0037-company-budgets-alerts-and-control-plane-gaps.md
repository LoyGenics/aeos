# ADR-0037: Company budgets, budget alerts, FinOps breakdowns, idempotent transitions, overdue Work Orders and the sprawl report

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (v5.1 workstream GOV; integration lead to accept)
- Extends: [ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md) (workflow budget ledger, conservative charging of unknown cost) · [ADR-0023](0023-scheduled-operations-and-technology-radar.md) (schedule budgets, notifications) · [ADR-0017](0017-execution-requests-from-the-manager-ui.md) (execution requests) · [ADR-0024](0024-organizational-evolution-applied-changes.md) (changes go through proposals) · Keeps: [ADR-0004](0004-authentication-and-authorization.md) (visibility, 404 for invisible records), [ADR-0014](0014-living-world-and-dual-view-architecture.md) (no fabricated activity)

## Context

Verified facts (worktree branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- Only Work Orders had budgets. The ADR-0030 ledger enforces one per workflow inside the
  worker; nothing limited what a company spends in a month (gap M-10.4-01).
- `usage_events` already carries `org_unit_id` and `agent_id`, but `Finance::CostSummary`
  grouped by measurement and phase only (C-20.3-02).
- No budget alerts existed besides the schedule owner's `budget_exhausted` notification
  (C-20.4-02, alerts half).
- `WorkManagement::Lifecycle.create!` was idempotent; transitions were not (C-7.2-03).
- `deadline_at` was stored and serialized but nothing said a Work Order was late (C-7.1-02).
- `detectSprawl` lives only in `@aeos/intelligence` (`orgEvolution.ts`). No service with
  access to the organization tables calls it: the workflow worker reaches core-api over
  HTTP and has no organization snapshot endpoint (C-14.5-01).
- Rails rejects migration versions above now + 1 day, so the v5.1 migrations were
  renumbered at integration into one sequence: `20261201400001` (clarifications),
  `…400002` (transfer compatibility), `…400003` and `…400004` (this ADR), then data rights.

## Decision

### 1. Company monthly budget (M-10.4-01)

- **Data.** `company_budgets` is append-only (database trigger set by
  `Governance::AppendOnlyGuard`): each change is a new row with `monthly_limit_usd`
  (decimal, `NULL` clears the budget), the person who set it and a reason. The newest row
  is the current budget. Changes are audited and published as `company_budget.changed`.
- **Who.** Only a **human enterprise admin** sets, raises, lowers or clears a budget
  (`Finance::CompanyBudgetPolicy#create?`; `CompanyBudgets.set!` also refuses non-humans).
  Company managers request the executions the budget limits, so they do not set it;
  AI and service principals are refused even with an admin grant.
- **Month.** UTC calendar month of `usage_events.occurred_at`.
- **Recorded cost** = every external (`internal_chargeback = false`) `cost` event in USD
  with measurement `actual`, `estimated` or `allocated_subscription`, as the ADR-0030
  ledger's `charged_cost` counts them. **Unknown cost is charged conservatively, as
  ADR-0030 does:** each run (or run-less event) whose cost is `unknown` or not in USD is
  charged its Work Order's USD limit, the most its workflow's ledger lets it spend. If that
  Work Order has no USD limit the month is **unbounded** and new work is refused.
- **Commitments.** Accepting an execution request stores the Work Order's USD limit on the
  request (`execution_requests.budget_committed_usd`). A request commits while it is queued
  or claimed, or started while its Work Order is still `approved`, `queued` or `running`
  (only the newest request per Work Order counts; a new request for the same Work Order
  supersedes older ones). After that only its recorded cost counts.
- **Enforcement.** `Execution::ExecutionRequests.request!` calls
  `Finance::CompanyBudgets.reserve!` inside its transaction. It locks the company row
  (`SELECT … FOR NO KEY UPDATE`, which does not block foreign-key inserts), reads the
  current budget, and refuses with `422 urn:aeos:problem:company-budget-exceeded` when
  recorded + committed + this Work Order's limit **>** the budget (exactly 100% passes),
  when the Work Order has no USD limit, or when the month is unbounded. Two concurrent
  requests serialize on the lock; the second sees the first's commitment once it commits.
- **Scheduler.** `Scheduling::Dispatcher` (claim) skips a `work_order_template` occurrence
  whose template limit the company budget cannot cover, with the always-sent owner
  notification `company_budget_exhausted`. This is a read-only check: a scheduled Work
  Order spends nothing until a person requests its execution, which reserves then.
- **Agent budgets are not built.** A Work Order's limit cannot be split among the four
  agents of a request before they run, so a per-agent reservation would be invented. The
  cost by agent is reported (section 2); a per-agent limit needs a per-role split of the
  workflow ledger first.

### 2. FinOps breakdowns (C-20.3-02)

`GET /api/v1/finops/summary` gains `by_org_unit` and `by_agent`, each entry keeping the four
measurement provenances separate. Cost is counted for the companies the principal can see;
a department or agent the principal may not see (`Workforce::AgentPolicy::Scope`, org units
of invisible companies) is grouped as `not_visible` and never named; events without one are
`unattributed`.

### 3. Budget alerts (C-20.4-02, alerts only)

`budget_alerts` (append-only) plus a `budget_alert.raised` event, one per dedupe key:

| Kind | When | Dedupe |
|---|---|---|
| `company_budget_threshold` | recorded month-to-date cost ≥ 80% / ≥ 100% of the current budget version | company, month, budget version, threshold |
| `run_budget_exceeded` | a completed run recorded more USD than its `budgets.cost_limit`, or its ADR-0030 ledger charged more than its limit | run |
| `schedule_budget_exceeded` | USD recorded on the Work Orders a schedule created in its current period exceeds its budget | schedule, period |
| `schedule_budget_exhausted` | the dispatcher skipped an occurrence for the schedule budget | schedule, period |

Run completion evaluates alerts **after its transaction commits**
(`ActiveRecord.after_all_transactions_commit`), so of two concurrent completions the later
sees both and no crossing is missed; the unique dedupe key prevents duplicates. Budget
changes evaluate at once (a lower limit can cross a threshold). An alert that fails to
evaluate is reported to `Rails.error` and never undoes the recorded completion. Alerts are
listed at `GET /api/v1/finops/budget_alerts` and on the FinOps page. No external alerting
service is involved.

### 4. Idempotent transitions (C-7.2-03)

`POST /work_orders/:key/transitions` accepts an optional `idempotency_key` (1–128 printable
ASCII). The first successful request stores the key and a SHA-256 of the canonical request
(`event`, `to_state`, `reason`, `approval_id`, `blocking_approval_id`) on its transition. Under
the Work Order row lock, a replay by the same principal with the same body returns the stored
transition (and the Work Order as it is now) without any new transition, audit or event; any
other use of the key on that Work Order is `422 idempotency-key-conflict`. A failed request
stores nothing, so it can be retried with the same key. Unique index
`(work_order_id, idempotency_key)` backs it.

### 5. Overdue Work Orders (C-7.1-02, deadline half)

`WorkOrderSummary.deadline_overdue` is true when `deadline_at` has passed and the Work Order
is not `accepted`, `delivered`, `rejected` or `cancelled`. Computed when serialized (not
stored), shown as an Overdue badge in the manager. Deliverables stay unlinked: there is no
Artifact entity.

### 6. Sprawl report (C-14.5-01)

`detectSprawl` is about 190 lines of pure logic, so it is **ported**:
`Evolution::SprawlDetector` keeps its five rules, thresholds and detail wording (including
JavaScript `toFixed` rounding) and is tested on the TypeScript test's scenario.
`Evolution::SprawlReport` builds the snapshot from recorded data only and returns how each
input was derived: agents with a current primary position (suspended → `idle`), role
responsibilities, capabilities = the agent's skills at `verified`/`operational`
(ADR-0029; unit capability ownership would make every unit member look duplicated),
utilization = share of the last 30 UTC days with an agent run started by the agent (no run
is 0, never estimated), org-unit depth below the company root, current solid reporting lines,
and non-retired temporary teams. `GET /api/v1/evolution/sprawl_report` is read-only and
scoped to the visible companies; the Organization Evolution page shows it.

## Alternatives considered

- **Check recorded cost only, without commitments.** Rejected: two requests accepted in the
  same minute would both see the same recorded cost, so a lock would serialize them without
  preventing the overrun the brief asks to stop.
- **Commit the Work Order limit for the whole month (as schedule budgets do).** Rejected for
  companies: a cheap run would hold its full limit until month end and block real work.
- **Advisory lock instead of the company row.** Equivalent; the row lock is visible in
  `pg_locks` with the table it protects and needs no key scheme.
- **Company managers set their own company's budget.** Rejected: the person spending would
  set the cap.
- **Call the TypeScript `detectSprawl` from the worker.** The worker has no organization
  snapshot endpoint and would need one; the port is smaller than that endpoint plus the
  plumbing, and keeps the report next to the data.

## Consequences

- An execution request takes a short row lock on its company; budget changes take the same
  lock. Requests of different companies do not contend.
- A company with an unmeasured cost on a Work Order without a USD limit is refused until the
  month ends or a person raises or clears the budget.
  The FinOps page states the reason.
- Started requests commit their limit until their Work Order leaves execution; a worker that
  dies with a Work Order `running` keeps that limit committed (visible as `committed_usd`).
- `schedule.notification_raised` v1 gains the enum value `company_budget_exhausted`;
  consumers that validate strictly must accept it.
- Rows of the two new tables are never updated or deleted (trigger).

## What is NOT claimed

- Not live verified: no budget has been enforced against a real provider bill, and no real
  workflow has run under a company budget. Evidence is integration tests on core-api and the
  manager UI (fakes for the API), up to "integrated and tested".
- Direct run registration (`POST /agent_runs` by a service principal) is not gated by the
  company budget; only execution requests and scheduled Work Orders are. Recorded cost from
  such runs still counts.
- No per-agent budgets (see 1). No metrics, traces or runner health (the other half of
  C-20.4-02). No external notification channel.
- A run's own over-budget alert uses known (measured) cost only; an unknown cost is not
  claimed to be an overrun.
- The sprawl report's utilization is an activity share, not capacity utilization; agents
  without recorded runs show as underutilized with the detector's "retire" recommendation,
  which is a prompt for review, not a decision. Deliverables are not linked to artifacts.

## Revisit when

- An Artifact entity exists (link deliverables, extend C-7.1-02).
- The workflow ledger records per-role spend (per-agent budgets).
- Metrics and an alert channel are chosen (C-20.4-02 metrics half).
- Organization snapshots are needed elsewhere (then expose one endpoint and run the
  TypeScript detector against it, retiring the port).

## Amendment: QA4 review fixes (2026-12-01)

An independent AI review (QA4, not a human verification) proved these defects with failing tests; they are fixed.

- **Alerts hidden by an unmeasured cost (QA4-CP-2).** A month made unbounded by a cost that could not be measured now raises the 80% and 100% alerts (with the measured amount as a lower bound) instead of none.
