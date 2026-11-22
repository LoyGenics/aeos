# Research protocol (draft — not locked)

> No experiments have been run. This document defines how they will be run so
> that results cannot be shaped after the fact. It must be locked (versioned,
> dated, hashed) before the main experiment (Milestone 9).

## Question
Does evidence-guided organizational adaptation improve long-horizon multi-agent
performance compared with fixed or less-governed organizational policies, after
accounting for total cost and organizational complexity?

Working title: *Evidence-Guided Organizational Evolution for Multi-Agent Systems
under Resource Constraints.* The hypothesis is **not** assumed true.

## Organizational conditions
Named with a `C-` prefix so they cannot be confused with the experiential
Experiments A/B/C below (the master prompt's "Baseline A / Baseline B /
Proposed C").
- **C-STATIC — Static Organization:** fixed roles and structure for the whole stream.
- **C-DYNAMIC — Dynamic Adaptation:** may create/reconfigure agents with limited
  organizational optimization; mandatory safety controls still apply.
- **C-EVIDENCE — Evidence-Guided Evolution:** capability-gap analysis, alternative
  evaluation (reuse → skill → train → borrow → collaborate → temporary →
  permanent → department), duplication checks, cost assessment, validated adaptation.
- Published baselines where experimental settings are compatible. A deliberately
  weak baseline must not be presented as state of the art.

## Outcomes (primary first)
1. Accepted task success rate (independent evaluator, fixed criteria).
2. Cost per accepted task (all overhead included: evaluation, organizational decisions).
Secondary: total resource usage, latency, organizational complexity (units,
roles, coordination edges), role duplication, adaptation overhead, quality
regression, learning transfer, rework rate, human intervention frequency.

## Integrity rules
- Hypotheses, outcomes, baselines, evaluation criteria, task splits and ordering,
  model/provider versions and budget controls are fixed before the main run.
- Separate development and held-out task sets; held-out tasks are not inspected
  during development.
- Acceptance criteria never change after results are observed.
- Pilot runs estimate variance and required sample size; the main protocol is
  then locked.
- Controlled runs prefer pinned API model versions or versioned local models.
  Subscription CLIs whose models change silently are recorded as a
  reproducibility limitation and excluded from primary analyses.
- Every run records: manifest (condition, seed where applicable, model/provider
  versions, budgets, code commit), action and tool-call traces (no hidden
  reasoning), artifacts, evaluations.
- Negative and inconclusive results are reported.

## Experiential intelligence (Amendment v1.3, ADR-0012)

Second research question: does verified, consequence-aware experience make
agents solve future tasks more accurately, with fewer regressions and lower total
cost? This is **system-level** learning; model weights are unchanged and no
claim is made about proprietary models being updated.

### Experiments
`research.experiment_id` names the experiment (`EXP-A`, `EXP-B`, `EXP-C`, or an
organizational study); `research.condition` names the arm within it — e.g.
`EXP-A/no-experience`, `EXP-A/with-experience`, `EXP-B/episodic`,
`EXP-B/consequence-aware`, or `ORG/C-STATIC`, `ORG/C-DYNAMIC`, `ORG/C-EVIDENCE` —
so one field never mixes the two families.
- **A — Does experience help?** Same model and harness, with vs without prior
  experience, on held-out tasks.
- **B — Does consequence awareness help?** Conventional episodic memory or
  graph-based experience retrieval vs verified consequence-aware learning
  (sealed predictions, evidence-levelled relations, validated lessons).
- **C — Does the system improve longitudinally?** Accepted-task quality,
  regression rate, total cost and knowledge transfer across sequences of
  dependent tasks.

### AEOS-CEB (Consequence & Experience Benchmark) — working name
- **Model Capability track:** fixed agent harness, equivalent tools, controlled
  memory mechanism, comparable budgets; measures model capability under a
  controlled scaffold.
- **Adaptive Agent track:** different architectures, memory systems and
  execution backends; measures system-level performance. Comparisons between
  Claude Code, Codex CLI and custom frameworks in this track are **not**
  foundation-model rankings.
- Dimensions: standalone problem solving, downstream consequence prediction,
  regression prevention, long-horizon repository maintenance, learning from
  previous outcomes, transfer, negative transfer, total cost and token efficiency.

### Controls and integrity
- Control model versions (pinned), tools, execution budgets, task difficulty,
  repository state, data leakage, evaluation criteria, and learning/validation
  overhead (counted in total cost).
- Pre-action predictions are sealed (`impact-prediction.v1`) before outcomes are
  known; from Milestone 3 the control plane's append-only receipt
  (`received_at`) anchors the order. Prediction accuracy is scored from the
  stored predictions loaded by `execution_id` — never from the list an episode
  chooses to cite — using `prediction_assessments` (materialized / partially /
  not materialized / unpredicted).
- Independent tests decide acceptance where possible.
- Memories are never selected, trained or tuned on held-out benchmark answers.
- Every execution records `execution-metadata.v1` (memory mode, injected
  experience refs pinned by version and digest, `skip_experience`, measurement
  quality of usage); research runs must set experiment, condition and track, and
  Model Capability track runs must use a pinned model (contract rules).
- `synthetic_fixture` data is excluded from all learning and evaluation.
- Negative and inconclusive findings remain reportable.

## Infrastructure dependencies
Research Lab uses the production execution interfaces with isolated
experimental state (separate enterprise/tenant), so it depends on Milestones 3–5.
Experiment manifests and result exports will get JSON Schemas in
`packages/contracts` before the first pilot. Execution metadata
(`experience/execution-metadata.v1`) already records the research fields each
run needs. Placement of experiments in milestones: [ROADMAP.md](../ROADMAP.md).
