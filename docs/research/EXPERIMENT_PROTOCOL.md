# Research protocol (draft — not locked)

> No main experiment has been run. One feasibility pilot exists (CEB-PILOT-001,
> 2026-11-29, n = 2 paired units, inconclusive; see [READINESS.md](READINESS.md)); it
> locked its own manifest but not this protocol. This document defines how the main
> experiments will be run so that results cannot be shaped after the fact. It must be
> locked (versioned, dated, hashed) before the main experiment (Milestone 11).

## Question
Does evidence-guided organizational adaptation improve long-horizon multi-agent
performance compared with fixed or less-governed organizational policies, after
accounting for total cost and organizational complexity?

Working title: *Evidence-Guided Organizational Evolution for Multi-Agent Systems
under Resource Constraints* (Constitution v3.0 §21.3). The hypothesis is **not**
assumed true.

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
- Use appropriate independent experimental units (Constitution v3.0 §23.6); do
  not treat correlated steps within one task stream as independent observations.
- Negative and inconclusive results are reported.

## Experiential intelligence & Cost-Aware VED (Amendment v1.3 & v3.0 §21–23, ADR-0012, ADR-0013)

Additional research directions (working titles are hypotheses, not accepted
publications; a systematic literature review must establish novelty prior to
publication claims):
- **Direction A — Experiential Intelligence (v3.0 §21.1):** *Consequence-Aware
  Continual Learning for Software Engineering Agents* — does verified,
  consequence-aware experience make agents solve future tasks more accurately,
  with fewer regressions and lower total cost? This is **system-level**
  learning; model weights are unchanged and no claim is made about proprietary
  models being updated.
- **Direction B — Knowledge Distillation & Token Efficiency (v3.0 §21.2):**
  *Cost-Aware Verified Experience Distillation under Task and Environment Drift*
  — how should an AI system select, distill (L0–L3), verify, retrieve, and
  retire practical experience to improve long-term utility under resource
  constraints, accounting for learning, evaluation, and context overhead?
- **Direction D — Model Adaptation (v3.0 §21.4, later/optional — M12):** only
  where model licences and APIs permit training; measure forgetting, transfer,
  and training cost rather than assuming fine-tuning improves generalization.

### Experiments and ablations
`research.experiment_id` names the experiment (`EXP-A`, `EXP-B`, `EXP-C`,
`EXP-VED`, `EXP-CTX`, or an organizational study); `research.condition` names
the arm within it — e.g. `EXP-A/no-experience`, `EXP-A/with-experience`,
`EXP-B/episodic`, `EXP-B/consequence-aware`, `EXP-CTX/broad-context`,
`EXP-CTX/selective-budgeted`, `EXP-VED/unretired`, `EXP-VED/cost-aware-retired`,
or `ORG/C-STATIC`, `ORG/C-DYNAMIC`, `ORG/C-EVIDENCE` — so one field never mixes
families.
- **A — Does experience help?** Same model and harness, with vs without prior
  experience, on held-out tasks.
- **B — Does consequence awareness help?** Conventional episodic memory or
  graph-based experience retrieval vs verified consequence-aware learning
  (sealed predictions, evidence-levelled relations, validated lessons).
- **C — Does the system improve longitudinally?** Accepted-task quality,
  regression rate, total cost and knowledge transfer across sequences of
  dependent tasks.
- **Context efficiency & VED ablations (v3.0 §23.3–§23.4):** compare broad
  context loading, task-aware retrieval, selective experience retrieval
  (`skip_experience`), and cache/compaction-aware retrieval; ablate individual
  mechanisms (consequence prediction, causal verification, distillation,
  regression-aware promotion, knowledge retirement, learning economics).

### AEOS-CEB (Consequence & Experience Benchmark) — working name
- **Model Capability Track (v3.0 §22.2):** fixed agent harness, equivalent
  tools, controlled memory mechanism, comparable context budgets and retrieval
  policy; measures model performance under a specified scaffold (pinned model
  required; do not claim to isolate all intrinsic model properties).
- **Adaptive Agent Track (v3.0 §22.3):** different architectures, memory
  systems, context engineering, planning, tools and execution backends; measures
  system-level performance. Comparisons between Claude Code, Codex CLI and
  custom frameworks in this track are **not** foundation-model rankings.
- **Organizational Track (v3.0 §22.4):** evaluates multi-agent organizations
  under controlled task streams, comparing fixed organizations (`C-STATIC`),
  dynamic temporary teams, less-governed adaptation (`C-DYNAMIC`), and
  evidence-guided adaptation (`C-EVIDENCE`), measuring total coordination and
  adaptation cost while enforcing mandatory safety policies in every arm.
- Dimensions: standalone problem solving, downstream consequence prediction,
  regression prevention, long-horizon repository maintenance, learning from
  previous outcomes, transfer, negative transfer, context efficiency, total cost
  and token efficiency, adaptation under environmental change.

### Separating state evolution from learning effects (v3.0 §22.6)
Because sequential tasks mutate the repository, a poor later outcome can stem
from earlier patch damage rather than a failure to learn. AEOS-CEB therefore
runs and reports **two distinct evaluation modes separately**:
1. **End-to-End Evolution Evaluation:** each system continues from its own
   previous repository state, measuring cumulative operational consequences and
   maintenance quality across dependent tasks.
2. **Controlled Experience Evaluation:** systems receive comparable repository
   states and held-out tasks with controlled differences in available
   experience, measuring the contribution of experiential learning directly.

### Metrics and Experience Gain (v3.0 §22.7–§22.8)
Report multidimensional metrics (accepted-task success, consequence prediction
precision/recall, regression rate, previous-test retention, Experience Gain,
Transfer Gain, negative-transfer rate, rework, latency, total cost, tokens per
accepted task, learning/evaluation overhead, organizational complexity) before
attempting any composite leaderboard score (which requires justified weights,
normalization, and sensitivity analysis).

- **Experience Gain (v3.0 §22.8):**
  `Experience Gain = performance with prior experience − performance without prior experience`
  measured using the **same model**, **same harness**, **comparable tasks**,
  **controlled resources**, and **held-out evaluation**. Never compare unrelated
  task difficulty and interpret the difference as learning.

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
- Independent tests decide acceptance where possible; experimental agents must
  never modify hidden test oracles, evaluator policy, or benchmark scoring.
- Memories are never selected, trained or tuned on held-out benchmark answers.
- Every execution records `execution-metadata.v1` (memory mode, injected
  experience refs pinned by version and digest, `skip_experience`, measurement
  quality of usage) and links its `context-packet.v1` digest; research runs must
  set experiment, condition and track, and Model Capability track runs must use
  a pinned model (contract rules).
- `synthetic_fixture` data is excluded from all learning and evaluation.
- Negative and inconclusive findings remain reportable.

## Infrastructure dependencies
Research Lab uses the production execution interfaces with isolated
experimental state (separate enterprise/tenant), so it depends on Milestones 3–5
(and M7–M10 for lesson validation, CEE/VED, and organizational evolution arms).
Experiment manifests and result exports will get JSON Schemas in
`packages/contracts` before the first pilot. Execution metadata
(`experience/execution-metadata.v1`) already records the research fields each
run needs. Placement of experiments in milestones: [ROADMAP.md](../ROADMAP.md).
