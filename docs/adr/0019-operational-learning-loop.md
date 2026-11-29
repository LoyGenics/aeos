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
