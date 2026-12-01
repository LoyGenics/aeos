# ADR-0040: Work Order data classification and data rights at reuse

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (v1.0 release workstream SEC; integration lead to accept)
- Extends: [ADR-0022](0022-universal-ai-integration-gateway.md) (routing ceilings) · [ADR-0012](0012-continual-experiential-intelligence.md) (episode `access` and `retention`) · [ADR-0019](0019-operational-learning-loop.md) / [ADR-0020](0020-evidence-gated-lesson-lifecycle.md) (lesson retrieval) · [ADR-0028](0028-security-advisories-relevance-and-ai-academy.md) (Academy briefs) · [ADR-0029](0029-agent-capability-profiles-and-transfer.md) (capability packages) · Keeps: [ADR-0031](0031-consequence-chains-and-lesson-expiry.md) (evaluation at read, daily sweep), [ADR-0004](0004-authentication-and-authorization.md) (404 hiding)
- Gap rows: C-19.1-03 (Work Order and data classification part only), C-19.6-02 (retention and reuse consent)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- The router (`packages/execution/src/router.ts`, `routeTask`) already refuses a connection whose
  `max_data_classification` is below the task's `dataClassification`
  (`internal` < `confidential` < `restricted`; restricted data only to `internal_runtime` or
  `local_model`, confidential never to `remote_runner`; a backend without a connection record
  accepts internal data only). Work Orders carried no classification, so the worker passed the
  fixed value `internal` in both routing call sites (`routing.ts` `routeOne`, `httpPlanning.ts`
  `routeAnthropicPlanning`).
- Episodes stored `access.classification` (always `internal`, the pipeline default) and
  `retention` (`experience-default-3y`, `retain_until` three years after recording). Nothing in
  core-api read `retention`.
- Lessons reached the worker through `GET /experience/lessons`; the worker screened them itself
  (`memoryPolicy.ts`) and rechecked before every model call (`lessonDisclosure.ts`, ADR-0031).
  Nothing compared a lesson's source data with the Work Order receiving it.
- Lesson content leaves the company's runtime in Academy briefs (study material) and capability
  packages (`Capabilities::PackageBuilder`, ADR-0029). No benchmark or research export reads
  operational episodes: the research harness (ADR-0027) runs on AEOS-owned datasets in memory.
- Episodes are append-only and read-only once stored; `Governance::AppendOnlyGuard` can make the
  table reject UPDATE.

## Decision

### 1. One vocabulary

`internal | confidential | restricted`, lowest first: the router's `DataSensitivity`, an AI
connection's `max_data_classification`, an episode's `access.classification` and now a Work
Order's `data_classification` (OpenAPI `DataClassification`, `work-order.v1`, Ruby
`Aeos::DataClassification`, TypeScript `DATA_CLASSIFICATIONS` / `exceedsDataClassification` in
`@aeos/execution`). Unknown values rank above `restricted`, so comparisons fail closed. A
contracts test holds the four enums equal.

### 2. Work Order classification

- Column `work_orders.data_classification`, NOT NULL, default `internal`, CHECK on the three
  values (migration `20261201400005`; existing rows were routed as internal, so the default is
  truthful for them).
- Set at creation (`POST /work_orders`, `data_classification`). Without a value a child takes its
  parent's classification; a child is never below its parent (422, at creation and on change).
  Any principal that may create the Work Order may set it: the default is already the lowest
  level, so a creator can only make routing stricter.
- Changed by `POST /work_orders/{key}/data_classification` (`{data_classification, reason}`),
  policy `classify?`: a **human** principal with manage rights on the company. Services and AI
  principals get 403; an invisible or other-enterprise Work Order is 404. Each change records the
  audit event `work_order.data_classification_changed` (from, to, state, reason); an unchanged
  value is a no-op.
- **Changing after approval is refused** (422 `work-order-classification-locked`): the
  classification is changeable only in `draft`, `clarifying` or `ready` **and** while no
  before_execution approval of the Work Order has been approved. The second condition matters
  because a Work Order unblocked back to `ready` keeps its granted approval and could otherwise be
  reclassified and re-approved without a new decision. To run under a different classification a
  person creates a new Work Order. `WorkOrderDetail.data_classification_locked` serves the rule.
- Why refuse rather than re-require approval: approvals have no "superseded" state, the lifecycle
  reuses a pending or approved before_execution approval when a Work Order re-enters `ready`, and
  routing decisions already made for queued or running work would silently change. Refusal keeps
  "what was approved is what is routed" true without new approval machinery.

### 3. Every routing decision uses it

The worker reads `data_classification` in `prepareSoftwareWorkOrder`; a missing or unknown value
fails with `DataClassificationInvalid` before any run is registered (no silent `internal`). Model
calls of a run and their routing:

| Call | Routed by | Classification |
|---|---|---|
| Business analyst, solution architect (CLI) | `routeWorkOrderBackends` → `routeOne('structured_text')` | Work Order's |
| Business analyst, solution architect (supervised HTTP planning) | `routeAnthropicPlanning` at preparation **and again before each call** (`authorize`) | Work Order's; the call is refused if the Work Order's classification no longer equals the prepared one |
| Impact prediction | the engineer's routed backend (same session adapter) | Work Order's |
| Engineer session | `routeOne('coding_agent_session')` | Work Order's |
| Independent QA | deterministic local runner, no model call | not routed |

When every candidate is refused for classification reasons the worker fails with
`DataClassificationNotPermitted` before any run is registered or the Work Order moves. A workflow
prepared before this ADR has no prepared classification and was routed as internal; its slice
keeps `internal` for the episode (and core-api's episode check below still applies).

### 4. Episodes take the classification

The worker passes `access = {classification: <Work Order's>, visibility: company,
shareable_across_companies: false}` to the vertical slice (both the completed and the abandoned
episode). `Experience::EpisodeRecorder` refuses an episode whose `access.classification` is below
its Work Order's (a higher one is accepted).

### 5. Lesson retrieval

- Each served lesson carries, evaluated at read from its source episodes
  (`Experience::LessonReuse`): `source_classification` (highest; `internal` without sources),
  `evidence_retain_until` (latest retention date; null without sources or when one source is kept
  indefinitely) and `evidence_expired` (every source past its retention date).
- `GET /experience/lessons?for_work_order=<key>` leaves out lessons whose source classification
  exceeds the Work Order's and lessons with `evidence_expired`; the Work Order must be visible to
  the caller (else 404). The worker always asks with its Work Order, at preparation and in every
  disclosure check, and screens again itself (classification, `evidence_expired`, its own UTC date
  past `evidence_retain_until`; missing facts fail closed). A pinned lesson that becomes
  ineligible stops the slice with `LessonPinUnavailable` before the next model call (ADR-0031).
- People still see every lesson (history is kept) with its facts.

### 6. Retention enforced at reuse

- An episode's retention date is `retention.retain_until` (a UTC calendar date) in the sealed
  payload. The episode is **expired for reuse** once the UTC date is after it. A legal hold keeps
  the record; it never extends reuse. `retain_until: null` (indefinite under a legal hold or an
  approved policy, as the schema allows) never expires.
- Evaluation at read, never dependent on the sweep: expired episodes are refused as new lesson
  sources (`LessonManager.create!`); lessons relying **only** on expired episodes are not served to
  a Work Order (§5) and are not built into Academy briefs; a lesson with **any** expired source
  episode is withheld from a capability package export.
- **Nothing is deleted.** Episodes stay readable; `GET /experience/episodes` serves `data_rights`
  (retain_until, legal_hold, retention_expired, retention_expiry_recorded_at, consent fields).
- `Experience::RetentionSweeper` records expiry: it creates or updates the episode's
  `experience_episode_rights` row (`retention_expired_at`, migration `20261201400006`) with the
  audit event `experience.episode_retention_expired`, and asks `Academy::BriefBuilder` to retire
  (`source_retired`) the current lesson briefs of lessons that now rely only on expired evidence,
  as the next build would. It is idempotent and runs inside the existing daily expiry operation
  (`evolution_expire_temporary`, result keys `episodes_marked_expired`, `lesson_briefs_retired`,
  like ADR-0031's `lessons_marked_stale`) and by hand with
  `bin/rails aeos:experience:mark_expired_episodes`. Nothing is scheduled by default.

### 7. Reuse consent before export

- `POST /experience/episodes/{id}/reuse_consent` (`{granted, basis}`): a **human** with manage
  rights on the episode's company (an enterprise admin for a company-less episode) records consent
  or withdraws it; `basis` (10–2,000 characters) states ownership, consent and licensing, or the
  reason for withdrawal. Services and agents get 403; invisible episodes 404. Every decision is
  audited (`experience.episode_reuse_consent_recorded`, with the previous value). The decision is
  kept on the rights row; the CHECK constraints keep a decision complete (who, when, basis).
- Consent is required before an episode feeds an export when its `data_origin` is `production`
  (operator or customer work). `research` episodes come from AEOS-owned benchmark datasets
  (ADR-0027) and are exempt; `synthetic_fixture` is never stored. Unknown origins require consent.
- `Experience::Episode#export_refusal` is the single gate (`retention_expired`,
  `reuse_consent_missing`). The capability package builder withholds a lesson whose source
  episodes fail it and records the withheld lessons with reasons in the
  `capabilities.package_exported` audit event. Packages already exported are not recalled when
  consent is withdrawn or retention passes (they are immutable documents held elsewhere).
- No benchmark export of operational episodes exists; any future one (C-22.9-01 curation) must
  call `export_refusal` for every episode it emits.

## Alternatives considered

- **Re-require approval on change after approval.** Needs an approval "superseded" state, a way
  to invalidate a granted approval, and rules for queued and running work already routed. Refusal
  is simpler and leaves no window where routed work and its approval disagree.
- **Store retention and rights on `experience_episodes`.** The table is append-only (rows are
  read-only, optionally guarded by triggers); adding mutable columns would break that. Retention
  stays in the sealed payload; the mutable decision lives in a separate, audited rights row.
- **Rely on the sweep for exclusion.** Rejected as in ADR-0031: an unscheduled sweep would leave
  expired data in use. The sweep only makes expiry visible and retires stale study material.
- **Filter lessons only in the worker.** The worker already screens, but a server-side filter
  keeps a misbehaving or older client from receiving classified content at all; both run.
- **Require consent for research episodes too.** Their datasets are AEOS-owned and the research
  harness never stores operational data; requiring consent would add a step with no rights
  question behind it. Revisit if research runs on third-party repositories.
- **A structured ownership/licence model.** Not needed for the release gate; a person's free-text
  basis with an audit trail is the minimum that makes the decision reviewable.

## Consequences

- Two migrations (`20261201400005`, `20261201400006`) and one new tenant table with composite
  foreign keys. OpenAPI: `DataClassification`, `WorkOrderDataClassificationRequest`,
  `EpisodeDataRights`; `WorkOrderSummary.data_classification`,
  `WorkOrderDetail.data_classification_locked`, three facts on `ExperienceLesson`,
  `ExperienceEpisodeRecord.data_rights`; endpoints `POST /work_orders/{key}/data_classification`,
  `POST /experience/episodes/{id}/reuse_consent`, query `for_work_order` (404 when unknown).
- A confidential Work Order now routes only to connections registered with a confidential
  ceiling; a Claude Code, Codex or Gemini backend without a connection record takes internal work
  only, and restricted work has no CLI route at all. Operators must register connections before
  classifying work above internal.
- Capability packages of production lessons are empty of lessons until a person records reuse
  consent for each source episode. Lessons without source episodes are unaffected.
- The worker's memory policy needs the Work Order's classification (`MemoryPolicyInput`); research
  passes `internal`.

## What is NOT claimed

- **Customer, project and tool-level authorization stay post-release.** Policies still decide by
  enterprise, company and grant role; C-19.1-03 moves only for the Work Order and data
  classification part.
- Standing approval policies (ADR-0018) approve regardless of classification; the classification
  cannot change afterwards, but a policy can approve confidential work automatically.
- Scheduled Work Order templates and customer-intake plans have no classification field: their
  Work Orders start `internal` (children of a classified parent inherit it) and a person raises
  the classification before approval. Raising a parent does not cascade to existing children.
- In `ready`, an approver decides on the Work Order as served when they resolve the approval; a
  change between reading and approving is visible in the audit trail but not prevented.
- Classification governs which connection receives the data; what the provider does with it is
  its terms (recorded on the backend descriptor), not something AEOS can observe.
- Held-out lesson evaluations and skill evidence may still cite episodes past retention (their
  digests and outcomes, not their content); package provenance keeps evidence digests.
- Nothing here is live verified: core-api tests (model, API, OpenAPI 100% coverage), worker tests
  with the fake core-api and fake CLIs, contracts and manager-web tests. No real provider, no real
  person, no Temporal end-to-end run of these paths.

## Revisit when

- Customer or project records need their own access rules (then authorize Work Orders and
  lessons by them, not only by company).
- Standing approvals should depend on classification (e.g. only `internal`).
- A benchmark or curation export of operational episodes is built (C-22.9-01): call
  `Episode#export_refusal`.
- Real retention policies differ by data origin or customer (today every episode uses the
  pipeline default of three years).

## Amendment: QA4 review fixes (2026-12-01)

An independent AI review (QA4, not a human verification) proved these defects with failing tests; they are fixed.

- **Classified requirement text in packages (QA4-CP-3).** A held-out case on a confidential or restricted Work Order keeps its id in an exported package, but its acceptance criteria are withheld and recorded in the export audit (`withheld_cases`).
- **Classification floor skipped without a Work Order in scope (QA4-CP-4).** An episode now takes at least the classification of every Work Order whose runs it records, even when `scope.work_order_id` is omitted.
- **Credentials hidden by invisible or full-width characters (QA4-CP-5).** The package screen matches credentials on decoded text as well as raw text.
