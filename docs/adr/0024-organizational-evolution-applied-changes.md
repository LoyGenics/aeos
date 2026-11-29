# ADR-0024: Organizational evolution — applied changes, gaps from work, verified performance

- Status: Accepted (implemented, merged to main and covered by bin/check on 2026-11-29; independent review QA1)
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W7; integration lead to accept)
- Refines: Constitution v3.0 §4.3, §14.1–14.6 · Keeps: [ADR-0012](0012-continual-experiential-intelligence.md) (agents never authorize their own changes; synthetic data excluded), [ADR-0004](0004-authentication-and-authorization.md)

## Context

Verified facts (this worktree, 2026-11-29):
- `Evolution::OrganizationChangeProposal` transitions only changed proposal state and
  emitted `organization.change_applied`; nothing in the organization changed.
- The schema already anticipated change: `org_units.kind` has `temporary_team`,
  `agents.origin` and `reporting_lines.basis` have `org_change`, and
  `organization_change_events.organization_change_proposal_id` existed unused.
- Capabilities are owned by org units; an agent "has" a capability when it holds a
  current position in a current unit that currently owns it (`Execution::CapabilityMatcher`).
- QA verdicts reach the control plane as production experience episodes
  (`outcome.status`, `agents[].participation`, `executions[]`, `regressions`,
  `prediction_assessments`); acceptance is a human Work Order transition.
- `@aeos/intelligence` models the 10-step ladder (`evaluateCapabilityGap`) and
  prediction scoring (`scoreImpactPredictions`) in TypeScript, in memory.

## Decision

1. **Interventions in the contract.** `organization-change-proposal.v1` gains an
   optional, additive `interventions` array (12 kinds: create_role, create_position,
   create_agent, assign_agent, transfer_agent, create_temporary_team, create_unit,
   create_company, merge_units, retire_unit, retire_position, merge_positions).
   Each proposal type allows only its kinds; temporary types must set `expires_at`
   (≤ 365 days). `organization.change_applied` gains optional `application_id`;
   new event `organization.change_reverted`.
2. **Applying is explicit and governed.** `POST /evolution/proposals/:id/apply`
   (`Evolution::InterventionApplier`) runs every intervention in one transaction,
   only in `pilot`/`active`, once. Impact: low = assignments, transfers, temporary
   teams and expiring positions/agents; everything else is high. Required: approval
   approved by someone other than the proposer; ≥1 approving independent review (a
   principal of the enterprise, not the proposer), ≥2 in distinct functions for high
   impact, none rejecting; high impact also needs `human_authorization_required`, a
   human approver and a human applier; `create_company` needs a `holding_governance`
   review. AI principals never apply or revert. Policy: same people as `transition?`.
3. **History is an effect log, never deletion.** Each row-level change is an effect
   (`create` / `update` / `end`) stored on an append-only
   `organization_change_applications` row (in `AppendOnlyGuard`) and mirrored as an
   `Organizations::ChangeEvent` linked to proposal and application.
   `POST …/revert` (reason required) walks effects backwards: created rows are
   retired, updates restored, ended rows re-created as new rows. Changes made
   outside the application since it was applied block the reversal instead of being
   overwritten; structure that already ended (expiry) is skipped. A reverted proposal
   is not re-applied; a new proposal is submitted.
4. **Expiry.** `expires_at` on org units, positions and assignments; temporary
   teams must expire (DB check). `Evolution::ExpirySweeper`
   (`bin/rails aeos:evolution:expire_temporary`) retires expired structure, returns a
   team's open Work Orders to its parent unit and retires temporary agents whose last
   assignment ended. It is not scheduled yet.
5. **Gaps from work.** `GET /evolution/capability_gaps` (`Evolution::CapabilityGapDetector`)
   flags (capability, company) pairs with open Work Orders and no staffed active agent
   in that company, or ≥2 failed/blocked/timed-out runs plus QA rejections. It walks
   the contract's 10 steps in `evaluateCapabilityGap` order and recommends the first
   the evidence supports: 1 healthy staffed agent with < 2 active runs; 2 verified
   registry skill declaring the capability as a task type; 3 upskill only for failure
   gaps below 4 failures; 4/5 healthy agents in another unit / visible company;
   6 ≤ 2 open Work Orders, not sustained; 7 burst; 8 sustained (≥ 3 Work Orders over
   ≥ 30 days); 9/10 never inferred from work. Steps 6–8 carry a partial proposal draft
   (evidence, alternatives, interventions, open questions); costs, risks and pilot are
   left to a person — nothing is estimated or created. The user's "restructuring" rung
   maps to `reassignment`/`department_merge` proposals, which the detector never drafts
   (consolidation evidence comes from sprawl analysis, not from single gaps).
6. **Performance from verified contributions.** `Workforce::PerformanceReport`
   (`GET /agents/:handle/performance`, `GET /evolution/performance`) counts, from
   production episodes and persisted rows in visible companies only: human-accepted
   Work Orders the agent authored, QA-accepted/rejected authored runs, regressions in
   authored episodes, rework transitions, prediction precision/recall (same rules as
   `scoreImpactPredictions`, partial = 0.5), independent reviews, cost per accepted
   outcome per measurement (actual and estimated never summed) and workload.
   Recognition is derived only from those thresholds, with evidence links. No task
   counts, token volume, self-reports or combined score; lists are ordered by handle.

## Alternatives considered

- **Apply on the `pilot` transition:** couples a state change with large side effects
  and breaks existing clients; an explicit, separately authorized action is clearer.
- **Revert by un-ending rows (`ended_at = NULL`):** rewrites history; new rows keep it.
- **Persist gap candidates:** adds a table whose rows go stale; on-demand computation
  from authoritative records is cheap at current scale.
- **Port the TypeScript engine to Ruby verbatim / call it over HTTP:** the in-memory
  model has inputs (trainable capabilities, utilization) the control plane does not
  record; the Ruby detector uses only recorded evidence and keeps the same ladder.

## Consequences

- Org change is now real, auditable and reversible; Evolution is a documented
  cross-context writer (MODULE_BOUNDARIES rule 1).
- `create_company` creates organizational structure only, not a legal entity.
- Performance is empty until real Work Orders are run, QA'd and accepted.
- Follow-ups: schedule the expiry sweeper; a UI to submit gap drafts; capacity model
  beyond active-run counts; performance query cost at thousands of episodes.

## Revisit when

- Agents need per-agent capability records (training, verified skills) — steps 2–3.
- Proposals must be re-applied after reversal, or applied partially.
- Episode volume makes the per-request performance computation slow.

## Amendment (2026-11-29, QA1 review): reviews are recorded by the reviewers themselves

QA1 showed that a proposer could satisfy the review gate by sending, with the `pilot`
transition, approving reviews written in other principals' names (a viewer and a service
that never reviewed anything): the gate counted any `reviewer_id` of the enterprise found
in the proposal document.

- `POST /api/v1/evolution/proposals/{id}/reviews` records the caller's own review:
  `reviewer_id` is the authenticated principal (naming anyone else is refused, 422),
  `recorded_at` is server time, and the review is written to the document and to an
  append-only `organization.change_reviewed` audit event whose actor is the reviewer.
  Allowed for anyone who can see the proposal except its proposer (403), while it is in
  review, pilot, active or reassessment.
- The gate counts only those recorded reviews (`ProposalManager.recorded_reviews`).
  Review entries in the submitted document — at creation, or sent with a transition in
  someone else's name — are claims: they stay in the document as history but never
  count. A transition entry naming the acting principal is recorded as their review. The
  proposal record exposes `recorded_reviews`.
- Alternatives considered: refusing foreign entries at the transition (QA1's test and
  existing clients expect the transition itself to succeed); a new reviews table (the
  append-only audit log already records who did what; no migration needed).

## Amendment (2026-11-29, W12): the expiry sweeper is scheduled

Decision 4 left `Evolution::ExpirySweeper` unscheduled. It now runs as an ADR-0023
schedule target, `evolution_expire_temporary` (see the ADR-0023 amendment of the same
date for the endpoint and its checks):

- **Who.** Only enterprise admins create, pause, resume, cancel or run such a schedule,
  because the sweep covers the whole enterprise (`SchedulePolicy#manage?`); the target is
  an empty object. The owner must still be an active enterprise admin when an occurrence
  is claimed and again when it runs, otherwise it is skipped with the
  `owner_unauthorized` notification and nothing is swept.
- **How.** The worker's scheduler claims the occurrence and calls
  `POST /api/v1/schedule_occurrences/:id/operation`; core-api runs the sweeper in the
  transaction that completes the occurrence. A service principal can trigger the sweep
  only this way. The sweep itself was already idempotent; a repeated request for the
  same attempt returns the recorded occurrence.
- **Audit.** `organization.temporary_structure_expired` (when anything changed) now
  carries the schedule and occurrence ids; every run also records
  `schedule.operation_executed` with the counts and the owner it ran for, and the usual
  `schedule.occurrence_*` events.
- **Nothing is seeded.** An enterprise admin creates the daily schedule once (manager UI
  Scheduled Operations, operation "Expire temporary teams, positions and agents", cron
  `0 3 * * *`, budget 0, on a company the workflow worker manages);
  `docs/runbooks/LOCAL_DEVELOPMENT.md` lists the UI steps and the API request. The rake
  task stays for manual runs.
- Alternatives considered: a sweep per company (fits company-scoped grants, but needs one
  schedule per company for structure the sweeper already treats enterprise-wide); a
  Solid Queue recurring job in core-api (rejected in ADR-0023 for the same reasons);
  letting the worker call the sweeper through a general admin endpoint (would give a
  service principal an enterprise-wide write outside any lease).
