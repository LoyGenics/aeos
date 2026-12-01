# ADR-0031: Consequence chains, lesson review dates, continuous revocation and attributed outcomes

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (Learning & Experience engineer; integration lead to accept)
- Extends: [ADR-0012](0012-continual-experiential-intelligence.md) §3, §6 (causal evidence, experience graph in PostgreSQL) · Amends: [ADR-0019](0019-operational-learning-loop.md) (pre-disclosure recheck), [ADR-0020](0020-evidence-gated-lesson-lifecycle.md) (lifecycle, outcomes, contradictions) · Keeps: [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) (command sandbox), [ADR-0024](0024-organizational-evolution-applied-changes.md) amendment (scheduled expiry sweep)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `b284143`, 2026-12-01):

- A verified lesson was retrieved forever: nothing dated it, and nothing stopped knowledge
  about code that had since changed from reaching agents (ADR-0020 has no expiry).
- ADR-0019's 2026-12-01 amendment rechecked pinned lessons once, at slice start; a
  revocation during the run could race with the four later model calls (business
  analyst, solution architect, impact prediction, engineer session).
- Runs pinned lessons in execution metadata and episodes recorded `applied_experience`,
  but core-api's outcome gate never checked that the episode recorded the pin, and an
  outcome row stored `pinned_version` only: no digest, no supplied-context digest, no
  statement of what the later run did with respect to the lesson.
- Episodes could express "A changed → B broke" only as `observed_after` relations and a
  free-text limitation ("causal isolation via patch reversal has not yet been
  performed"). Nothing recorded dependencies between components, direct vs indirect
  consequences, or a status stronger than observation backed by a controlled experiment.
- `ceb-ledger` (ADR-0027) proves consequences with executed checks, but its consequence
  checks are hidden oracles, so the operational slice never observes them.

## Decision

### 1. Lesson review dates and `stale` (A1)

- Verification sets `review_by` = now + `review_after_days` (default **90**, bounded
  **1–365**, `verification.review_period_invalid` otherwise). A rollback to verified
  content resets it; a revision clears it; promotion keeps the registry in charge.
- **Evaluation at read** (`lessonReviewDecision` in `@aeos/contracts`,
  `Aeos::LessonGates.review_decision`): a lesson is stale when its status is `stale`, or
  when it is verified/monitored, not carried by the registry, and its review date has
  passed **or is missing** (fail closed: lessons verified before this ADR are stale).
  core-api serves `stale`; the worker excludes a lesson when core-api says stale *or* its
  own clock is past `review_by`, both at preparation and at every disclosure check.
- New status `stale`: verified → stale, monitored → stale; stale → evaluated (a fresh
  held-out evaluation, then an independent person verifies) | deprecated | retired.
  Stale lessons are not retrievable, still record outcomes of runs that pinned them
  earlier, and are deprecated by monitoring like retrievable ones.
- `Experience::LessonReviewSweeper` records the status (event `transitioned` with reason
  `review_due` / `review_date_missing`). It runs inside the existing daily expiry
  operation (`evolution_expire_temporary`, result key `lessons_marked_stale`) and
  `bin/rails aeos:experience:mark_stale_lessons`. The sweep only makes staleness visible;
  exclusion never depends on it running (nothing is scheduled by default).
- Research experiments evaluate review dates at the earliest recording time of their own
  lessons, so a locked manifest replays the same regardless of the wall clock.

### 2. Continuous revocation (A2)

The worker rechecks every pinned lesson (status, registry, company, data origin, open or
unknown contradictions, stale, served version and digest) **immediately before each model
call that discloses the supplied context**: slice start, business analyst, solution
architect (`PlanningAgentOptions.beforeModelCall`), impact prediction and engineer
session (`withDisclosureCheck` around the routed adapter). A failed check throws
`LessonPinUnavailable` naming the stage; nothing is sent; Temporal abandons the runs.

Remaining window, accepted: (a) a change between the reread and the model process
receiving its input — one core-api round trip plus a process start; (b) a change during a
call that is already running — content already in a model session cannot be withdrawn.
Closing (a) would need core-api to hold a lease on the lesson for the call; closing (b)
is impossible. Both are recorded: the run's metadata pins what was disclosed.

### 3. Applied-lesson attribution (A3)

- Outcome gate: the episode's `applied_experience` must record the exact pinned version
  and digest for the run (`outcome.applied_experience_mismatch`, shared vectors).
- Outcome rows store `pinned_digest` and `attribution`: lesson version and digest,
  disclosure level, context packet and supplied-text digest from the run's metadata,
  episode digest and outcome, the applicability evaluation of the version's consequence
  claim against the episode, and an association label — `helped` (the run changed the
  claim's component and the claim's downstream checks ran and did not regress, outcome
  accepted), `harmed` (a regression was observed, or the downstream check regressed
  again), `no_observable_effect` (otherwise, with the reason) — and `causal: false`.
  There is no counterfactual run, and the model may not have used the lesson: the label
  records co-occurrence, never cause.

### 4. Consequence chains (B)

**Storage.** `experience-episode.v1` gains optional `consequence_chains` (stored verbatim
in the sealed episode's jsonb, no new table). A chain has initial conditions (repository,
base revision, check results on it), the action (step, changed components, exported
symbols, changed revision), links, the sealed prediction's effects with their
assessment, a corrective action and environmental assumptions. Links are `dependency`
(dependent → dependency), `observation` (a check before/after), `effect` (action →
affected component, `direct`/`indirect`/`unknown`, the dependency path in `via`) and
`mechanism` (how the effect propagated). Candidates and lessons carry a structured
`consequence_chain` claim (lesson `applicability.consequence_chain`, plus `components`
and `symbols` retrieval axes).

**Epistemic status, enforced** by `checkConsequenceChains` (`@aeos/contracts`) and its
Ruby port `Aeos::ConsequenceChains`, both held to `test-vectors/consequence-chains.json`
and run inside `checkEpisode` / `Aeos::ExperienceInvariants` (so core-api refuses such
episodes) and when core-api creates or revises a lesson's claim:

| Status | Required evidence (cited, tool-produced) | Allowed for |
|---|---|---|
| `inferred_mechanism` | none, but alternative explanations and uncertainty | dependency, effect, mechanism |
| `observed` | any tool-produced item; dependency links need `dependency_analysis` | dependency, observation, effect |
| `correlated` | paired evidence: `before_after_test`, `baseline_comparison` or `patch_reversal` | effect |
| `experimentally_supported` | a `patch_reversal` with a digest and paired runs at distinct revisions with differing outcomes | effect |

Every non-`observed` link lists alternative explanations; agent or external text never
reaches `observed` or above; an indirect consequence needs ≥ 2 dependency links forming a
path from a changed component to the affected one; a claim never exceeds the weakest link
it cites, and a revision cannot upgrade it without a source chain that supports it.

**Production** (`@aeos/execution` `consequence.ts`, run by the vertical slice after
independent QA): a static import scan of the changed revision (relative JS/TS imports,
re-exports, `import()`, `require`, Ruby `require_relative`, exported identifiers; at most
2,000 files) recorded as `dependency_analysis`; for regressed checks, **controlled patch
reversal**: on scratch worktrees of the changed revision, one changed file at a time (at
most 3, files on an import path from the regressed check first) is restored to its base
content and committed, and the regressed checks (at most 3) rerun through the run's
command sandbox, read-only (Docker when configured). A check that passes again is a
`patch_reversal` (experimentally supported: that file's change is necessary for the
failure on this revision — nothing more general); one that does not is kept as a plain
test run. The reverted commits are pinned under `refs/aeos/runs/reversal-*` so the
evidence stays reproducible.

**Distillation.** From a chain whose check regressed in a component other than the
changed ones, the deterministic distiller emits one candidate: "when changing A, also run
C's check, because C depends on A (via B)", recommendation `require`, the claim at the
weakest link's status, evidence refs to the chain's evidence; the generic regression
candidate is no longer duplicated for checks the chain explains. When nothing regressed,
an indirect dependent whose check stayed green yields a claim with effect `unaffected` and
no recommendation (counter-evidence).

**Retrieval.** The memory policy adds a components axis: a Work Order that names a
component's file stem or an exported identifier (e.g. `formatAmount`) matches.

**Contradictions.** Two active lessons conflict when, in the same repository, changes to a
shared component were followed by `regressed` vs `unaffected` on the same check, and
neither change also touched the claims' downstream components. Detection runs in the
existing `detect_contradictions` gate (Ruby and TypeScript, shared vectors), so it opens
an ordinary `LessonContradiction` that withholds the verified lesson until a person
resolves it.

**Demonstration, not a finding.** `services/workflow-worker/test/consequenceLoop.test.ts`
runs a tiny fixture adapted from the `ceb-ledger` format-coupling family with a scripted
fake engineer: run 1 records the chain (experimentally supported downstream regression)
and the candidate; a test-fixture stand-in for a person verifies it; run 2 (a Work Order
naming `formatAmount`) retrieves it, every model input receives the exact served version
document, the scripted engineer also updates C, and the outcome is attributed `helped`
with `downstream_failure_avoided: true`; run 3 (`skip_experience`) shows the same scripted
engineer without the lesson. It shows the plumbing works; it says nothing about whether a
real model would use such a lesson.

## Alternatives considered

- **Graph database or a links table.** Chains are small, written once inside sealed
  episodes, and read by id or by jsonb containment; ADR-0012 §6 keeps PostgreSQL until
  query needs are measured. A table would duplicate sealed content and need its own
  integrity rules.
- **A separate `consequence-chain.v1` document.** Cross-file `$ref`s complicate the Ruby
  validator, and a chain is meaningless without the episode's evidence and steps.
- **Expiry as a derived flag only (no status).** Simpler, but a person needs a state to
  act on and an event to see; the status is also what blocks re-verification without a
  fresh evaluation. Evaluation at read keeps exclusion independent of the sweep.
- **A new schedule target for the sweep.** Would touch Scheduling enums, the OpenAPI
  schedule schemas, the worker scheduler and the UI form for an operation that already
  runs daily over the whole enterprise under an enterprise admin.
- **Rechecking inside each adapter.** Every CLI and HTTP adapter would need the lesson
  client; one hook at the call sites covers all backends.
- **Labelling outcomes "caused by the lesson".** Rejected (STD-GEN-006): there is no
  counterfactual; the association label is explicit about it.
- **Whole-patch reversal only.** Equivalent to the existing before/after comparison; it
  cannot tell which changed file matters.
- **Inferring mechanisms from model text.** Agent statements never exceed
  `inferred_mechanism`; the tool scan is the only source of `observed` dependencies.

## Consequences

- Migrations `20261201200001` (`review_by`, `stale` status) and `20261201200002`
  (`pinned_digest`, `attribution`). OpenAPI: `LessonStatus` gains `stale`,
  `ExperienceLesson` gains `review_by` and `stale`, transition gains
  `review_after_days`, `LessonOutcome` gains `pinned_digest` and `attribution`.
- Lessons verified before this change are stale until a person re-verifies them. No lesson
  had been verified in a real run, so nothing operational is lost.
- Episodes with regressions are larger (dependency analysis, reversal evidence) and slices
  with regressions take longer (at most 3 × 3 extra check runs plus worktrees).
- Patch reversal leaves commits under `refs/aeos/runs/reversal-*` in the operator's
  repository (unreachable from branches; removable with `git update-ref -d`).
- The static scan misses dynamic imports, runtime data flow and non-JS/Ruby languages;
  affected components are then `unknown` and claims are not distilled.
- Not live verified: no real model run produced a chain; the loop has never run against
  a live core-api with a person verifying a lesson. Verified here: unit and vector tests
  in both languages, the fake-CLI scenario, the Docker sandbox test of the reversal
  (`AEOS_DOCKER_E2E=1`, local Docker 28.5.1) and the Temporal workflow test of mid-slice
  revocation (`AEOS_TEMPORAL_E2E=1`, local Temporal dev server).

## Revisit when

- Real episodes show chains the static scan cannot see (then add language-specific or
  runtime dependency analysis as another tool-produced evidence kind).
- Reversal cost matters (measure slice time with regressions) or a single-file reversal
  is too coarse (hunks, symbols).
- Outcome associations accumulate: a controlled evaluation (Research Lab arms) is what can
  turn them into evidence about lesson usefulness.
- core-api can lease lesson disclosure for a call (closes window (a) of §2).
- The 90-day default proves too short or too long for real lessons (measure re-verification).

## Amendment (2026-12-01, integration): staleness applies to capabilities and Academy briefs

A lesson past its review date is stale at read, even before the sweep records `stale`.
The integration review found three readers that still decided on the stored status:
- capability evidence (ADR-0029);
- capability package export;
- the Academy brief builder (ADR-0028).

All three now refuse stale lessons. Recording a stale lesson as skill evidence returns
`evidence.lesson_stale`. Export leaves it out of the package. The brief builder no longer
turns it into a brief. Covered by `agent_capabilities_api_test.rb`,
`capability_transfers_api_test.rb` and `radar_advisories_and_academy_api_test.rb`.

## Amendment: QA3 review fixes (2026-12-01)

An independent AI review (QA3, not a human verification) proved four defects with failing tests, now fixed:

- **Patch reversal stayed inside its worktree only by luck (QA3-X1).** `runPatchReversals` now refuses any changed path that is absolute, contains `..`, or has an existing parent that is a symbolic link or not a directory, for both the base read and the head write. A symbolic link at the target is replaced, never written through (`writeFileSync` with `wx`).
- **Promotion of a stale lesson (QA3-L1).** `promote!` refuses a lesson that is past its review date at read (`promotion.lesson_stale`), even when the sweep has not recorded `stale` yet; promotion would otherwise exempt it from review dates permanently.
- **Rollback renewed review dates (QA3-L2).** A rollback that restores `verified` content now keeps the review date that version's verification set, and is refused (`rollback.review_overdue`) when that date has passed. Only a fresh held-out evaluation renews it.
- **Claims that contradict their own chain (QA3-L3).** Ruby `Aeos::ConsequenceChains` and TypeScript `checkConsequenceChains` add `chain.claim_inconsistent`: a claim's effect must match every cited link that records one, its action components must be components the chain's action changed, its checks must be named by a cited link or the initial conditions, and its affected and via components must be link endpoints of the chain. Shared vectors cover both outcomes.

## Amendment: QA4 review fix (2026-12-01)

- **A file replaced by a directory crashed the slice (QA4-RT-3).** Patch reversal skips a changed path whose head entry is a directory, so a completed engineer run and its episode are never lost to an `EISDIR` error.
