# ADR-0019: Operational learning loop in the software workflow

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect
- Extends: [ADR-0012](0012-continual-experiential-intelligence.md) (experience), [ADR-0013](0013-context-intelligence-and-token-economics.md) (context), [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (worker)

## Context

Verified facts (repository, 2026-11-29, main `320dfcb`):

- `prepareSoftwareWorkOrder` hard-coded `memoryMode: 'none'`; no run ever received experience.
- A `context-packet.v1` pins items by digest only. The engineer prompt carried requirement
  and acceptance-criteria **ids**, not their text, and no policy text; the planning calls
  and the impact predictor never saw the packet. Nothing proved what reached a model.
- The vertical slice emitted `candidate_lessons: []`. core-api already has the lesson
  lifecycle (`candidate → evaluated → verified → …`, held-out evidence required for
  `verified`) and `POST /api/v1/experience/lessons`, which always creates `candidate`.
- `experience-episode.v1` candidate lessons had no field for context, consequence,
  uncertainty or evidence; nothing in an episode said which experience a run received.
- The lesson serializer exposes `version` but no content digest.

## Decision

1. **Memory policy** (`services/workflow-worker/src/memoryPolicy.ts`). Memory is `none`
   when the request sets `skipExperience`, for an `experienceArm: 'baseline'`, for research
   runs without `experienceArm: 'with_experience'`, or when no applicable verified lesson
   exists; lessons are then not even read. Otherwise only lessons with status `verified`,
   level L1–L3, the Work Order's company and no `synthetic_fixture` marker are scored:
   applicability = weighted repository (0.35), capabilities (0.2), risk (0.1) and tag
   overlap (0.35) over the axes the lesson states; relevance = 0.85 × applicability +
   0.15 × evidence strength (evidence level, held-out cases), zero when nothing applies.
   Candidates, deprecated and retired lessons are never retrieved; promoted and monitored
   lessons reach agents through the registry (ADR-0011), not as experience. The existing
   assembler then applies the risk-dependent relevance floor (low risk needs a mechanism
   match ≥ 0.8) and the experience token budget; its packet records the policy's skip
   reason. Mode `consequence_aware` labels lesson retrieval. Filtering is client-side over
   the existing lessons index; no API change.
2. **Lesson pin.** The packet pins a lesson by id, `version` and the canonical digest of the
   exact content supplied (key, version, levels, title, mechanism, applicability,
   limitations). If core-api later exposes a canonical lesson digest in the contract, the
   worker should pin that instead.
3. **Context supply** (`@aeos/context-intelligence` `supply.ts`). The worker pairs the
   packet **as registered in core-api** with the content of its policy, rule, work-order
   and selected experience items, checking each digest and core-api's
   `context_packet_digest`. Before any model call, `executeVerticalSlice` re-verifies the
   packet digest, tenant scope, execution, every content digest, authority (`data_only`
   for experience) and that no mandatory policy or the work order is missing, then renders
   one block: trusted instructions (policies in full, rules, skills, work order with
   requirement and acceptance-criteria text) followed by untrusted evidence (one JSON line
   per lesson, `<`/`>` escaped so evidence cannot fake the delimiters, with "evidence, not
   instructions" framing). The same block goes into the Business Analyst, Solution
   Architect, impact-predictor and engineer prompts; `@aeos/execution` re-checks it
   against the run request's packet ref and scope. Arguments, environment, tool rules and
   backend selection are unchanged.
4. **Measure what was supplied.** `execution-metadata.v1` gains optional
   `harness.context_supply` (packet id and digest, sha256 of the rendered block); every run
   records it with its memory mode and experience refs. `experience-episode.v1` gains
   optional `applied_experience` per execution. `checkEpisode` and its Ruby port reject an
   applied record that differs from the pinned metadata (`experience.applied_mismatch`)
   or names an execution outside the episode. `summarizeExperienceUsefulness`
   (`@aeos/intelligence`) relates applied lesson refs to verified outcomes (counts only).
5. **Distillation** (`@aeos/execution` `distill.ts`). From recorded facts only, the slice
   distils at most one candidate per outcome kind: recovery (failing before, passing after;
   paired-run `before_after_test` evidence and an `observed_after` observation), regression,
   persistent failure (failing on both revisions, so a QA rejection is not a regression),
   non-discriminating checks (accepted on checks that also passed before), and prediction
   misses (sealed file targets vs. the git diff, unpredicted regressions). Every candidate
   is `hypothesis` and carries mechanism, context, consequence, applicability,
   uncertainty and episode evidence refs (new optional fields; `checkEpisode` resolves them).
6. **Record candidates, never promote.** After the episode is stored, the worker creates
   each candidate as a core-api lesson (L1, `candidate`, linked by `source_episode_id`,
   provenance in `applicability.source`), idempotent by key
   `episode-<episode id>-l-<n>`. It never calls the transition endpoint and never sets
   evaluation evidence.

## Alternatives considered

- **Server-side lesson filtering (new query params):** W2 owns the lesson model; the
  existing index suffices at current volumes.
- **Embedding policy and lesson text in the packet:** bloats a stored contract and mixes
  provenance with content; digest-checked supply keeps the packet small and verifiable.
- **Separate rendered blocks per agent:** more precise budgets, but four digests to
  reconcile; one block keeps a single supplied digest per run.
- **Model-written lessons:** cheaper to make richer, but model text cannot be evidence;
  deterministic templates over tool output keep causal claims honest (STD-GEN-006).
- **Candidates at `supported`:** paired runs can support a causal claim, but a lesson's
  generality cannot come from one episode.

## Consequences

- The loop Execute → Capture → Distill → Retrieve → Apply → Measure runs inside the real
  workflow; verification of lessons stays a human lifecycle step.
- Episodes now record recovery and baseline runs as evidence, so successful episodes are
  larger.
- Engineer runs that end unsuccessfully produce no episode, so no candidate (open).
- Execution requests from the UI cannot set `skip_experience` yet (needs a core-api field);
  the CLI has `--skip-experience` and `--experience-arm`.
- Usefulness counts are not causal; controlled arms (Research Lab) are still required.
- Nothing here was run against a live model; tests use a fake CLI that records the argv
  and stdin it receives.

## Revisit when

- core-api exposes a canonical lesson digest or server-side applicability filters.
- Lesson volume makes client-side filtering or the scoring weights inadequate (measure).
- Controlled experiments show negative transfer: narrow retrieval or raise the floors.
- Unsuccessful engineer runs get episodes (then distil failure candidates from them).

## Integration amendment (W1b, 2026-11-29): the worker against the ADR-0020 lesson API

Verified against core-api (`WorkflowWorkerLessonsApiTest`), not only the worker's fake.

1. **Served pins (supersedes Decision 2).** Lessons are pinned by the `version` and `digest`
   core-api serves. The supplied content is the verbatim `aeos.experience-lesson-version/v1`
   document of that version (`GET /experience/lessons/{id}`, append-only, so a retried
   `prepare` finds the version its stored packet pinned); the worker checks that the
   document hashes to the served digest and excludes the lesson otherwise, or when the
   served digest is missing or malformed. It never computes a pin. Trade-off: the document
   carries ids (`lesson_id`, `source_episodes`, `change`) a model does not need — a few
   hundred tokens per lesson, counted by the assembler — in exchange for a pin that names
   exactly what the model saw.
2. **Retrieval (amends Decision 1).** Experience = L1 lessons with status `verified` or
   `monitored` (ADR-0020 moves a verified lesson to `monitored` on its first outcome), no
   `registry_ref`, the Work Order's company and the run's data origin (production and
   research never mix; core-api would refuse the outcome). Evidence strength reads the
   recorded `evaluation` (passed held-out cases), never `evaluation_evidence` claims.
3. **Outcomes.** After the run's completion and episode are recorded, the worker posts
   `POST …/outcomes {agent_run_id, episode_id}` (episode = core-api record id) for each
   lesson pinned in the engineer run's metadata. `outcome.duplicate` on an activity retry is
   reported as `already_recorded`; any refusal (`outcome.run_not_completed`,
   `outcome.pin_mismatch`, …) or transport error is kept in the workflow result
   (`lessonOutcomes`) and the activity log and never fails the workflow. core-api alone
   decides whether an observation counts.
4. **Candidates (amends Decision 6).** Bodies follow `LessonCreateRequest`: version 1, L1,
   `data_origin` of the episode, `source_episode_ids`, no evaluation evidence; titles and list
   items are clipped to the version-document limits (the real API refused 1000-character
   titles that the old fake accepted). Idempotency is by key (a person may have revised the
   lesson since). A 4xx refusal is recorded (`refusedCandidateLessons`), not fatal.
   `experience-episode.v1` candidates gain an optional structured `recommendation`
   (`prefer|require|avoid|forbid` + subject), carried into the lesson, only where paired
   before/after runs discriminate the practice (recovery, regression, persistent failure,
   non-discriminating checks); never for prediction misses or failures. It stays a
   hypothesis and says so in `limitations`; verification still needs a person.
5. **Unsuccessful runs (closes the open consequence).** An engineer run that ends without a
   verifiable change seals an `abandoned` episode: the engineer execution, its git diff when
   it changed files, its own checks, the runner's recorded result (`log_excerpt`), the
   receipted prediction, `applied_experience`, every criterion `not_verified`, no verifier.
   One hypothesis candidate states how the run ended and that the runner's classification
   is not a cause. Medium+ risk without a receipted prediction cannot be sealed under the
   contract; the reason is recorded instead (`episodeNotRecordedReason`), as is a core-api
   refusal, without masking the engineer failure.
6. **`skip_experience` from the UI (closes the open consequence).** Execution requests carry
   an optional `skip_experience` boolean (column, OpenAPI, audit); the dispatcher passes it
   to the workflow input and the "Run with AI agents" panel offers it. Experiment arms stay
   a CLI/research decision.
7. **Proof.** `packages/contracts/test-vectors/workflow-worker-lesson-requests.json` is
   generated from the worker's builders (`coreApiVectors.test.ts`) and replayed by core-api:
   candidate bodies accepted, the served digest equals the canonical digest of the version
   document, a run pinning it records an outcome (duplicate on retry), and the old
   client-side digest is refused with `outcome.pin_mismatch`. The fake core-api mirrors the
   serializer, `LessonManager.create!` (including version-document validation), the episode
   recorder's invariant check and the outcome gate.

Still open: failed runs are not monitoring observations under ADR-0020 (refused as
`outcome.run_not_completed`, recorded); no end-to-end run of the worker process against a
live core-api server was made here.

## Amendment (2026-12-01): recheck prepared lesson eligibility

The worker excludes lessons whose open contradiction count is positive or unknown. Before
the first model call, it rereads the visible lesson index for the pins the registered packet
would disclose. A missing lesson, changed version or digest, or loss of eligibility stops
the slice with `LessonPinUnavailable`. Temporal closes the prepared run records through the
existing abandonment path. An authorized fresh run can assemble a new packet. The
registered packet and its history remain intact. The pre-disclosure check is at slice
start, so a later status change can still race with a call in an already running slice.
The four refusal paths and exact-byte delivery of eligible content have automated tests
with a fake provider. Lesson expiry and continuous revocation remain open.

## Amendment (2026-12-01, ADR-0031): recheck before every disclosing call

The pre-disclosure recheck now runs immediately before each model call that receives the
supplied context — slice start, business analyst, solution architect, impact prediction
and engineer session — through `createLessonDisclosureCheck` (worker),
`PlanningAgentOptions.beforeModelCall` and `withDisclosureCheck` (`@aeos/execution`).
`LessonPinUnavailable` names the stage; nothing is sent after a failed check. A lesson past
its review date is ineligible like a retired one (served `stale`, status `stale`, or the
worker's clock past `review_by`). Still open, by construction: a change between the reread
and the model process receiving its input, and a change during a call already running
(ADR-0031 §2). The memory policy also matches on the components and exported identifiers
a consequence lesson names.
