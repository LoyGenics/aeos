# ADR-0020: Evidence-gated lesson lifecycle

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W2, Learning Integrity)
- Refines: [ADR-0012](0012-continual-experiential-intelligence.md) §8 (lesson lifecycle) · Keeps: [ADR-0011](0011-standards-and-skills-os.md) (registry path), [ADR-0019](0019-operational-learning-loop.md) (worker records candidates, never transitions)

## Context

Verified on 2026-11-29 at `320dfcb`:

- `Experience::LessonManager` moved a lesson to `verified` when the submitted
  `evaluation_evidence` *claimed* `held_out_cases >= 1`, `passed: true`,
  `regressions: 0` and a well-formed `report_digest`. Nothing checked that the
  cases existed, belonged to the tenant, came from other Work Orders, or were
  verified by anyone; the author could verify their own lesson.
- `promoted` needed only a free-text `promoted_registry_item_key`.
- `@aeos/intelligence` `ved.ts` had its own, different rules (task ids and
  pass rates passed in by the caller, versions bumped on every transition).
- The lesson serializer exposed no digest, so ADR-0019's worker pins lessons by
  a digest it computes client-side.

## Decision

1. **Facts, not claims.** Every gate is a pure function over *facts* built from
   persisted records: `Aeos::LessonGates` (Ruby) and the gate functions in
   `ved.ts` (TypeScript) implement identical rules and stable problem codes, held
   to the shared vectors in `packages/contracts/test-vectors/lesson-gates.json`.
   `Experience::LessonEvidence` builds the facts from episodes, agent runs,
   their finalized execution metadata, usage events, the audit log and the
   Standards tables, always scoped to the lesson's enterprise (a foreign-tenant
   id resolves exactly like a fabricated one: not found). `ved.ts`'s
   `LessonLifecycleStore` resolves ids through a `LessonEvidenceResolver`.
2. **Held-out evaluation** (`transition → evaluated`, `held_out_episode_ids`):
   each case is a recorded episode of the same enterprise (and the lesson's
   company when it has one), not `synthetic_fixture`, with the lesson's data
   origin (production and research never mix), from a Work Order that is not a
   source Work Order, citing recorded runs of that Work Order. Integrity problems
   reject the request and record nothing. A case *passes* when its outcome is
   accepted, every criterion passed, the verifier is a listed reviewer who made
   none of the changes and ran a completed execution, all runs completed and no
   regression was recorded. The evaluation passes at ≥ 4/5 passing cases and
   zero regressions (integer arithmetic in both languages); failed evaluations
   are kept as negative results. Each case records whether its runs pinned the
   lesson version (`lesson_applied`). Learning cost = usage of the independent
   verification runs + episode-level validation/learning usage, summed per
   (kind, unit, measurement), unknown kept as `null`.
3. **Independence.** The evaluator is not the lesson author, not an AI
   principal whose agent took part in a source episode or a held-out case, and
   not a service that recorded any episode involved. Only an independent
   **person** verifies, promotes, rolls back or resolves a contradiction
   (agents and services never approve, ADR-0012/0018).
4. **Versioned lessons.** One row per lesson; every content version is an
   immutable `aeos.experience-lesson-version/v1` document stored verbatim in
   `experience_lesson_versions`, with `digest` = sha256 of its canonical JSON.
   Status changes never change a version. Levels: L0 raw → L1 insight (revise;
   only L1+ can be verified) → L2 procedure → L3 executable capability. Revision
   appends an L0/L1 version and restarts at `candidate`. Promotion to L2/L3
   requires `registry_ref` (item type, key, version, digest) resolving to a
   released `Standards::RegistryItemVersion` of the enterprise with the same
   digest and a matching item type (L2: standard/skill, L3: skill/golden path),
   and appends a version. Rollback appends a version restoring an earlier
   verified or promoted one. Rejection, deprecation and retirement are statuses.
   Every change appends an `experience_lesson_events` row and an audit event;
   versions, sources, evaluations (+cases), events and outcomes are append-only
   (`Governance::AppendOnlyGuard`). The serializer exposes `version` and `digest`.
5. **Contradictions.** A lesson whose applicability overlaps an active lesson
   (same enterprise and data origin, company scopes overlap, technologies
   overlap or either is unrestricted) with the same recommendation subject and
   a conflicting action (prefer/require vs avoid/forbid) is flagged. An open
   contradiction blocks verification and promotion of both lessons until a
   person resolves it with a note, the lesson is revised, or the counterpart
   becomes inactive. A structured `recommendation` is required for verification.
6. **Regression monitoring** (`POST …/outcomes`): a completed run whose
   execution metadata pins this lesson (id, a version it had, that version's
   digest) and a recorded episode including that run. Whether it regressed is
   read from the episode. Two consecutive regressions, or more than 1 in 4 over
   ≥ 3 outcomes, deprecate a verified/promoted/monitored lesson.
7. **Legacy rows.** The migration retires lessons written under the claims-only
   rule (with a version document, digest and an event), never deletes them.

## Alternatives considered

- **Keep claimed metadata and add a signature:** a signed claim is still a
  claim; the records it describes already exist in core-api.
- **Require held-out runs to have applied the lesson:** the right long-term
  signal, but there is no evaluation-mode injection yet and retrieval only
  serves verified lessons, so no lesson could ever be verified. Recorded per
  case instead (`lesson_applied`); see Revisit.
- **Bump the version on every transition (old `ved.ts`):** pins would go stale
  on bookkeeping changes; versions now change only with content.
- **Let an independent agent verify:** conflicts with "agents never approve";
  agents may record evaluations, people decide.
- **Free-text contradiction detection:** not deterministic across languages;
  structured recommendations make the rule checkable and testable.

## Consequences

- No lesson reaches `verified`/`promoted` without recorded, independently
  verified evidence from other Work Orders; manager UI and API now ask for
  episode ids and registry versions instead of counts and keys.
- New endpoints: `GET /experience/lessons/{id}`, `POST …/revise`, `…/rollback`,
  `…/outcomes`, `…/contradictions/{id}/resolve`. `GET /experience/lessons`
  keeps every field and adds `digest`, `data_origin`, `recommendation`,
  `evaluation`, `registry_ref`, verifier and contradiction count.
- Worker-created candidates (ADR-0019) need a person to add a recommendation
  (revise) before verification. The worker should pin the served `digest`
  instead of its client-side digest, or outcomes will be refused as
  `outcome.pin_mismatch`.
- Follow-up: outbox events for lesson changes; UI for revise/rollback/outcomes.

## Revisit when

- An evaluation mode can inject candidate lessons into held-out runs — then
  require `lesson_applied` for every case.
- Monitoring thresholds prove too noisy or too slow on real outcomes.
- Recommendations need richer semantics than (action, subject).

## Amendment (2026-11-29, QA1 review): independence for rollback and contradictions

§3 says only an independent person rolls back or resolves a contradiction, but
`LessonManager.rollback!` and `resolve_contradiction!` checked only `principal.human?`,
so an author could roll back their own lesson or clear the contradiction blocking it
(QA1, `test/models/experience/qa1_lesson_independence_test.rb`). Both now refuse the
lesson's author — for a contradiction, the author of either lesson — with the problem
codes `rollback.is_author` and `contradiction.is_author`. `ved.ts` (`rollbackLesson`,
`resolveContradiction`) applies the same rule with the same problem codes (error code
`self_verification_forbidden`), tested in `packages/intelligence/test/ved.test.ts`.

## Amendment (2026-11-29, W12): lesson management UI

The follow-up "UI for revise/rollback/outcomes" is built: `/experience/lessons/:id`
(`LessonDetailPage`, linked from each lesson card) shows the current version and digest,
sources, every version (digest, change kind, stored document), every evaluation with its
cases and learning cost (unknown amounts shown as unknown, never 0), outcomes,
contradictions (with links to the counterpart) and the event log. It offers the existing
endpoints only: held-out evaluation (checkboxes over recorded episodes of the lesson's
data origin, excluding its sources and their Work Orders), verify, promote (item type →
registry item → released version from the Standards registry endpoints, the version's
own digest, target level L2/L3 allowed for the type), start monitoring, reject,
deprecate, retire, roll back (only versions that were verified with a passed evaluation
or carried by a registry version), revise (only changed fields are sent) and resolve
contradiction (note required). Verify, promote, roll back and resolve are offered only
when the session principal is a person; every refusal, including the QA1 author rules
(`rollback.is_author`, `contradiction.is_author`), is shown as returned (title, HTTP
status, detail, problem codes). The UI mirrors the transition table to decide what to
offer; core-api remains the only judge. Recording outcomes stays the worker's job
(ADR-0019), so the page lists outcomes without a form.

## Amendment (2026-12-01): authorship and monitoring follow content versions

Evaluation, verification, promotion, rollback and contradiction resolution treat the
original author and any contributor in the relevant revision lineage as content authors.
A rollback resumes the restored version's lineage. The approving person who recorded
a rollback gains no authorship from that action. Core API resolves contributors from
immutable version records. Ruby and TypeScript use the same gate problem codes.

An outcome is counted with the pinned version's other observations. Only an observation
of the current version can start monitoring or deprecate the current lesson. The existing
monitorable-status gate still applies when a historical outcome arrives. Monitoring
describes observed regressions in tasks that received a pin. Generalizing the finding or
attributing it to a lesson requires a controlled evaluation.

## Amendment (2026-12-01, ADR-0031): review dates, stale lessons, attributed outcomes, consequence claims

Verification sets `review_by` (default 90 days, `review_after_days` 1–365); past it, or
without one, a verified or monitored lesson not carried by the registry is stale at read
and never retrieved. Status `stale` (verified/monitored → stale → evaluated | deprecated |
retired) is recorded by `Experience::LessonReviewSweeper` from the daily expiry operation;
re-verification needs a fresh held-out evaluation and an independent person. Outcomes
require the episode's `applied_experience` to record the pinned version
(`outcome.applied_experience_mismatch`) and store `pinned_digest` and an `attribution`
(supplied context, applicability of the consequence claim, helped / harmed /
no_observable_effect, `causal: false`). A lesson's `applicability.consequence_chain` must
name a chain of a source episode and never exceed its weakest cited link; conflicting
claims (same component and check, regressed vs unaffected) open a contradiction like
conflicting recommendations. Shared vectors: `lesson-gates.json` (`review`, transitions,
outcomes, contradictions) and `consequence-chains.json`.
