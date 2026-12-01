# Research protocol (v2 draft — not locked)

> **Status.** Draft v2, 2026-12-01. **Not locked.** Locking needs the owner: approval of
> the budget (§A.13), of the pinned model (§A.4), and of every prerequisite still marked
> *not built* in the checklist (§A.12). No main experiment has been run and this document
> reports no result. One feasibility pilot exists (CEB-PILOT-001, 2026-11-29, n = 2 paired
> units, inconclusive; see [READINESS.md](READINESS.md)). The pilot pinned the v1 draft of
> this file (`sha256:e20a6ded29c562e067492e0513446a8c2c7c1d40e1de7fcbb438abdf183f4464`,
> recoverable from git history), not this version. This document defines how the main
> experiments will be run so that results cannot be shaped after the fact. It must be
> locked (versioned, dated, hashed) before the main experiment.
>
> **What changed from v1.** Part A (the design of the confirmatory study) is new. It draws
> on [LITERATURE_REVIEW.md](LITERATURE_REVIEW.md) §3 and §5 and cites only sources verified
> there. Part B keeps the v1 programme text with one addition: why the organizational
> conditions cannot run yet.
>
> **Release freeze (2026-12-01).** The owner put AEOS into a v1.0 release freeze and ruled
> that research work is not a release prerequisite. The build work planned alongside this
> draft therefore stopped before it began. That work was: two new benchmark repositories,
> raw-trajectory and dependency-analysis arms, hidden-split storage, a dry-run mode, a
> lifecycle-cost section in the report, and an Observatory export. This protocol specifies
> each of them as a prerequisite and marks it *not built*. Nothing in Part A describes
> behaviour that the code does not have unless it says *built*.

Evidence vocabulary in this document: *built* = implemented and covered by the
`@aeos/research` test suite with the deterministic fixture executor; *run live* = executed
with a real model at least once; *not built* = specified here only.

---

# Part A — Confirmatory study CEB-MAIN-001 (draft design)

## A.1 Scope and question

CEB-MAIN-001 tests Direction A of Part B: does verified, consequence-aware experience
make a software-engineering agent solve held-out tasks more often than the same agent
without prior experience? It uses the AEOS-CEB harness (`@aeos/research`, ADR-0027) in
the **Adaptive Agent track**. **Controlled Experience Evaluation** is the confirmatory
mode, and **End-to-End Evolution Evaluation** is secondary and is reported separately
(§A.9). The organizational question of Part B (C-STATIC / C-DYNAMIC / C-EVIDENCE) is out
of scope for this study, because those conditions cannot run yet (Part B).

System-level learning only: model weights never change. A result says something about
this harness and the pinned model on this benchmark, nothing more.

## A.2 Hypotheses

The hypotheses are stated before any data and are not assumed true. Evidence for and
against each one is mapped in LITERATURE_REVIEW §2.14.

| Id | Role | Statement | Endpoint | Direction | Falsified / not supported when |
|---|---|---|---|---|---|
| H1 | **Primary, confirmatory** | On held-out tasks, `consequence_aware` (verified lessons from dev tasks, selected by the worker memory policy) has a higher hidden-oracle acceptance rate than `no_memory`, under the same pinned model, harness, tools, budgets and oracles. | Paired per-task oracle acceptance (§A.3) | increase | The decision rule of §A.3 does not return *positive*. A *negative* result is reported as harm. |
| H2 | Secondary, confirmatory (fixed sequence after H1) | `consequence_aware` has fewer runs with a regression than (a) `episodic`, (b) `raw_trajectory`, (c) `dependency_analysis`, tested in that order. | Paired per-task indicator "≥ 1 oracle check that passed at the start fails at the end" | decrease | The rule of §A.3 is not *positive* for the comparator. Testing stops at the first comparator that is not positive. |
| H3 | Secondary, **estimation only** | Lifecycle cost per solved task of `consequence_aware` is no higher than that of `no_memory`. | §A.8 cost per solved task, ratio with a paired task-bootstrap 95% interval | non-inferior (no margin is pre-set; reported as an estimate) | Not tested. Reported with its interval and its unmeasured components. |
| H4 | Exploratory | Experience transfers to held-out tasks whose task family no memory-source task shares. | Transfer Gain and negative-transfer rate on `transfer_task_ids` | exploratory | Exploratory only, with no confirmatory claim. |
| E1 | Exploratory | `static_instructions` is an intervention, not a placebo: generic procedures can help or harm [Han2026SWESkills; Alonso2026TDAD]. | Paired acceptance vs `no_memory` | exploratory | — |

**Multiplicity.** Confirmatory claims are made only through a fixed sequence: H1 at
α = 0.05 two-sided, then H2(a), H2(b) and H2(c) at α = 0.05, each only if every earlier
test in the sequence was positive. Everything else is exploratory and is labelled so.

## A.3 Primary endpoint and decision rule

- **Unit.** One held-out task. A task is run once per arm (seed 1 of the manifest); extra
  seeds estimate consistency (pass^k [Yao2024TauBench]) and never add units
  [Miller2024ErrorBars; Bouthillier2021Variance].
- **Outcome per run.** `oracle.passed`: every hidden oracle check (`target`,
  `consequence`, `retention`) passes on the run's head revision. The pipeline's own QA
  verdict is **not** the outcome, because it accepted runs that the hidden oracle rejects
  (ADR-0027). A run blocked at the prediction gate counts as executed and not accepted, and
  is listed separately. This is built: the result's limitations name blocked runs, and
  the predictor's error has been recorded since the post-pilot fix.
- **Experience Gain** = mean over paired tasks of (treatment − baseline) acceptance (built).
- **Decision rule.**
  - *Built:* a comparison is *positive* or *negative* only when the paired bootstrap 95%
    interval excludes 0 **and** the exact two-sided McNemar (sign) test gives p < 0.05.
    Otherwise it is *inconclusive*. Fewer than 6 discordant pairs can never be significant.
  - *Added by v2, not built:* tasks come from several repositories, so the analysis must
    also report a repository-level **cluster bootstrap** interval, which resamples
    repositories and then tasks within them. The comparison is positive only if this
    interval also excludes 0. A manifest today pins one dataset, which is one repository,
    so a pooled analysis across the per-repository result bundles has to be built first.
- **Secondary continuous endpoint** (pre-registered as the literature review recommends,
  §5.2): the fraction of hidden oracle checks passed per task, analysed as paired
  task-level differences with the same intervals. It is not built as a named metric. Every
  per-check outcome is already recorded in each run row.
- **Missing data.** `not_run` and `harness_error` rows are kept and never filled in
  (built). A task whose baseline or treatment did not execute is dropped from the pair,
  and the number of dropped pairs is reported. No re-runs replace a recorded run.

## A.4 Pinned model and harness

- **Pinned model (required).** The main study runs on a dated, immutable model identifier
  through an API-key backend, with `model_config.pinned: true`. The pilot used the
  subscription CLI alias `claude-sonnet-5-5`, which can change silently. *Not built:* the
  research runner's engineer session supports only `claude_code_cli`. The worker can route
  supervised planning calls to the Anthropic Messages API (ADR-0022 amendment), but the
  runner does not use that route. This is a blocking prerequisite.
- **Model drift stop (not built).** The runner records `models_resolved` per run. It must
  also stop the experiment when a resolved model differs from the pinned identifier
  (§A.11).
- **Harness pinned (built, one gap).** The manifest seals the code revision (committed
  runner code), the dataset digest, the standards registry digest and this protocol's
  digest. The runner refuses a manifest whose seal, dataset digest, registry digest or code
  revision no longer match. *Not built:* the protocol digest is recorded but not
  re-checked against this file at run time. Harness changes shift
  agent quality while the model stays fixed [BenSghaier2026Harness]. So whenever the harness
  version changes between phases, a fixed calibration subset (10% of held-out tasks,
  chosen by seed before Pilot-2) is re-run. Its results are reported and never pooled.
- **Planning held fixed (built).** `planning: dataset_fixed` keeps requirements analysis
  and plan identical across arms. Only the impact predictor and the engineer session are
  model calls.

## A.5 Arms and the equivalence requirement

| Arm | Supplies | Kind | Status |
|---|---|---|---|
| `no_memory` | Nothing (memory policy with `skip_experience`) | baseline | Built; run live (pilot) |
| `consequence_aware` | Verified distilled lessons from memory-source dev tasks, through the worker memory policy (`decideMemory`), framed `data_only` | treatment | Built; run live (pilot) |
| `episodic` | Recorded episode summaries retrieved by term overlap, `data_only` | comparator | Built; not run live |
| `static_instructions` | Fixed generic maintenance constraints in the work order (trusted, never experience) | intervention | Built; not run live |
| `raw_trajectory` | The raw recorded trajectories (ordered actions, observations, diffs, test output) of the **same source tasks** as the lessons that `consequence_aware` selects for the task, instead of the distilled lessons [Zhao2026Faithful] | comparator | **Not built** |
| `dependency_analysis` | A deterministic static import/call-graph impact analysis of the start revision for the symbols the work order names (dependents of the files that define them), with no experience [Alonso2026TDAD; Yoo2012Regression] | comparator | **Not built** |

**Equivalence requirement.** Arms may differ **only** in the arm-specific input above.
Every arm runs through the same `runExperiment` → `executeTask` path, so the following are
equal by construction (built): the impact-prediction gate, command sandbox, tools,
`max_turns`, per-run cost cap, experiment budgets, planning inputs, QA commands and hidden
oracles. Two things are not built. (1) For `raw_trajectory`, to separate representation
from selection, the trajectory set for a task must have the same `source_task_ids` as the
lessons selected for that task. (2) A test must prove that the rendered context of every
arm, with the arm-specific section removed, is byte-identical across arms. It must also
prove that the budgets, sandbox and oracle set passed per run are identical. These are
prerequisites for locking.

Both new arms also need corpus material that `ceb-ledger` v1 does not have: no raw
trajectories are recorded for its dev tasks. `ceb-ledger` v1 is pinned by the pilot and is
not edited, so a dataset with trajectories needs a new dataset version.

## A.6 Benchmark, held-out evaluation and the hidden split

**What exists.** One dataset, `ceb-ledger` 1.0.0. It has four tasks on one JavaScript
repository: dev T1 and T3, held-out T2 and T4. T4 is the single transfer task. The tasks,
hidden oracles, reference solutions, consequence probes **and** the lesson corpus were
written by an AI agent, in the same workstream (commit `c938150`, 2026-11-29, co-authored
by Claude). The dataset carries
no provenance field. `dataset verify` proves each declared consequence with executed
checks (built).

**Required for the main study:**

1. **Many repositories (clusters).** Tasks that share a repository are clustered
   [Miller2024ErrorBars]. All of `ceb-ledger` is one cluster. The main study needs the
   number of repositories from §A.7, at least two languages, and a cross-repository split
   for H4.
2. **Author independence.** Held-out tasks and their oracles must be written by people
   who did not write the lesson corpus, to guard against designer leakage
   [Kapoor2023Leakage; Kapoor2024AgentsMatter]. **AI-authorship limitation:** a task
   written by an AI agent cannot give author independence. When the author model and the
   agent under test come from the same model family (true for `ceb-ledger`), they may also
   share blind spots, which makes the benchmark easier or harder in ways nobody can
   measure. AI-authored tasks, including `ceb-ledger` and any written later, are suitable
   for harness checks and pilots only and never count toward the confirmatory sample.
   Every dataset must record its provenance (author kind, author, date, method) before it
   is pinned.
3. **Private, fresh tasks.** Held-out tasks stay unpublished and are written after the
   pinned model's training cutoff. A published task is treated as contaminated from then
   on [Liang2025Illusion; Zhang2025SWEbenchLive; Yang2023Rephrased]. Task text is screened
   for solution content [Aleithan2024SWEbenchPlus].
4. **Consequences beyond the visible tests.** Each task must have at least one
   `consequence` or `retention` check that a plausible change passing the visible suite
   fails, proved by a consequence probe in `dataset verify` (built for the format).
   Trivial tasks cannot show a memory effect.
5. **Oracle adequacy (not built).** Differential or mutation checks of each oracle against
   alternative patches [Wang2025PatchDiff; Zhu2025ABC], visible-test modification reported
   per arm, and a few impossible canary tasks [Zhong2025ImpossibleBench].

**Hidden split: built protections.** Oracles run after the session on a `git archive`
export outside the sandbox repository, one container command per check with a read-only
mount. The runner aborts before any model input when the rendered context contains hidden
text, check ids or hidden paths. It also aborts after a run when a revision contains an
oracle, by path or by identical bytes. Sandboxed Bash is denied the hidden directory. The
dataset digest covers every hidden file and is checked when a run starts.

**Hidden split: not built (prerequisites).**
- (a) The hidden material lives inside the repository, at `datasets/<name>/hidden/`. It
  must instead be stored apart from the agent-visible dataset, where only the evaluator
  can read it, with the same digest either way.
- (b) Each oracle must be re-verified by digest at evaluation time; today the digest is
  checked only when the run starts.
- (c) The manifest must record per-split digests (visible, hidden, experience), so a
  result can be tied to the exact hidden split.
- (d) There must be a test that no hidden file ever appears in an agent workspace during
  a run. Today a test checks the sandbox repository when it is created, and the runner
  checks revisions after the run.
- (e) Planning and prediction calls must not be able to read the host filesystem (ADR-0021
  threat).

**What software cannot provide.** Separate human task authors and a separate human
evaluator who holds the hidden split. These need people, and the owner must arrange them.

## A.7 Sample size

**Method (built).** `pnpm --filter @aeos/research cli power --p-discordant P --p-favor Q`
computes exact power for McNemar's exact test. The number of discordant tasks is treated
as Binomial(N, P), and the plan reports the smallest N whose power stays at or above 80%
(α = 0.05 two-sided). The inputs are planning assumptions, not estimates. The pilot had 1
discordant pair out of 2 and cannot inform them.

**Sensitivity over discordance assumptions** (outputs of `cli power`, run 2026-12-01).
Each cell gives the paired held-out tasks needed if tasks were independent. *P* is the
share of tasks whose two arms disagree, and *Q* is the share of disagreements that favour
the treatment.

| P (discordant) \ Q (favour) | 0.7 | 0.8 | 0.9 |
|---|---|---|---|
| 0.2 | 258 | 115 | 62 |
| 0.3 | 172 | 77 | 41 |
| 0.4 | 129 | 58 | 31 |
| 0.5 | 103 | 46 | 25 |

Discordant pairs needed, independent of P: 54 (Q = 0.7), 23 (Q = 0.8), 12 (Q = 0.9).

**Design effect for repository clustering.** The approximation
DE = 1 + (m − 1)ρ is used, with *m* held-out tasks per repository and ρ the
intra-repository correlation (LITERATURE_REVIEW §5.1 illustration; standard design-effect
approximation, not taken from a reviewed source). Applying a Kish-type design effect to a
paired exact test is itself an approximation. The final analysis uses the cluster
bootstrap of §A.3, not this inflation. Each cell gives held-out tasks / repositories
needed (ceil(N × DE), ceil(tasks / m)):

| Base N (P, Q) | m = 4, ρ = 0.1 (DE 1.3) | m = 4, ρ = 0.3 (DE 1.9) | m = 4, ρ = 0.5 (DE 2.5) | m = 6, ρ = 0.1 (DE 1.5) | m = 6, ρ = 0.3 (DE 2.5) | m = 6, ρ = 0.5 (DE 3.5) |
|---|---|---|---|---|---|---|
| 25 (0.5, 0.9) | 33 / 9 | 48 / 12 | 63 / 16 | 38 / 7 | 63 / 11 | 88 / 15 |
| 41 (0.3, 0.9) | 54 / 14 | 78 / 20 | 103 / 26 | 62 / 11 | 103 / 18 | 144 / 24 |
| 46 (0.5, 0.8) | 60 / 15 | 88 / 22 | 115 / 29 | 69 / 12 | 115 / 20 | 161 / 27 |
| 77 (0.3, 0.8) | 101 / 26 | 147 / 37 | 193 / 49 | 116 / 20 | 193 / 33 | 270 / 45 |
| 115 (0.2, 0.8) | 150 / 38 | 219 / 55 | 288 / 72 | 173 / 29 | 288 / 48 | 403 / 68 |

**Plan.**
1. **Pilot-2 first.** Run at least 12 held-out tasks across at least 3 repositories, all
   arms, 3 seeds (LITERATURE_REVIEW §5.2). Its purpose is to estimate P, Q and ρ and the
   per-run cost on the pinned model. Its outcomes are never pooled with the main study.
   With 3 repositories, ρ will be estimated very imprecisely, so the main study uses the
   upper end of a pre-stated ρ range (ρ = 0.3 unless Pilot-2 indicates more).
2. **Main study size.** Read the main study size from the tables above with Pilot-2's
   P and Q, rounded **up** to the next row. The working assumption for budgeting is
   P = 0.5, Q = 0.8, m = 4, ρ = 0.3: **88 held-out tasks in 22 repositories** (scenario
   A). A more pessimistic case is P = 0.3, Q = 0.8: **147 tasks in 37 repositories**
   (scenario B).
3. **Expect small effects.** In SE benchmarks most procedural-knowledge interventions
   showed no significant effect [Han2026SWESkills]. If Pilot-2 suggests Q ≤ 0.7, the
   affordable sample is likely too small, and the owner should decide whether to run an
   estimation-only study instead.

## A.8 Lifecycle cost accounting

Cost is reported together with accuracy, at matched budgets
[Kapoor2024AgentsMatter; Chen2023FrugalGPT]. Lifecycle cost includes memory
construction, verification, retrieval and upkeep, amortised over the tasks that reuse them
[Cai2023LATM; ADR-0012 §10]. Per arm:

| Component | Contents | Measured today |
|---|---|---|
| Learning | Corpus construction (task-derived lessons, trajectories, instructions), distillation, lesson verification (probe executions) | Corpus authoring: **unmeasured** (`corpus_cost_usd: null`). Distillation: deterministic, no model calls (`0`). Verification compute: not recorded in results |
| Inference | Engineer session, impact prediction, planning calls when `planning: claude` | **Built.** Per run by measurement class (actual / estimated / unknown); CLI figures are client-side estimates |
| Review | Human review and verification of lessons before admission (ADR-0020) | **Unmeasured.** The controlled corpus is treated as verified; end-to-end admission (`distilled_candidates`) has no human review, which is stated, not costed as zero |
| Maintenance | Re-verification of stale lessons, retirement, contradiction handling (ADR-0031) | **Not exercised** within one experiment (§A.9) |
| Evaluation | Hidden-oracle execution | **Built** (seconds). Same for every arm, so it is reported but excluded from arm differences |

- **Cost per solved task** = (amortised learning + inference + review + maintenance) /
  oracle-accepted tasks. Learning cost is amortised by a pre-stated rule: a lesson's or
  trajectory's construction cost is divided equally over the held-out runs that received
  it. Until each component is measured, the harness reports a **lower bound** (inference
  only: `lifecycle_cost_usd_lower_bound`, `cost_per_accepted_task`, built) and lists the
  unmeasured components by name.
- For the main study, human authors and reviewers log their time per task, lesson and
  trajectory. Without those logs, H3 can only be reported as a lower bound.
- *Not built:* a per-arm lifecycle section in `report.md` (learning, inference, review,
  maintenance, cost per solved task) and the corresponding optional result fields.

## A.9 Longitudinal evaluation

- **Mode.** End-to-End Evolution Evaluation (built; run only with the deterministic
  executor, never live). Each arm continues from its own repository state, and only
  candidates distilled from that arm's own earlier runs are admitted. The unit is the
  **stream**, so the number of streams, not tasks, sets power.
- **Design.** Streams of 5–8 dependent tasks per repository, with several stream orders
  per repository (seeded), reported separately from Controlled Experience Evaluation.
  Isolated-task scores overstate long-horizon competence [Deng2026SWEMilestone]; memory
  can also propagate errors [Xiong2025MemMgmt].
- **Staleness and re-verification (not built).** ADR-0031 gives lessons a review date
  (recorded at + 90 days). The research runner deliberately evaluates review dates at the
  experiment's earliest recording time, so replays do not depend on the wall clock and no
  lesson goes stale inside an experiment. A longitudinal study needs three things:
  - (a) code-based staleness: a lesson whose cited files changed since it was recorded is
    flagged;
  - (b) re-verification before reuse, by re-running the lesson's consequence evidence
    against the current revision, with its compute cost booked as maintenance (§A.8);
  - (c) reporting of the stale-lesson rate, the re-verification cost, and outcomes on runs
    that received a stale but unflagged lesson.
- **Exploitation risk.** Reuse of experience may lock in local optima that short
  evaluations will not reveal [March1991]. Streams must therefore be long enough to
  include at least one task that contradicts an earlier lesson.

## A.10 Ablation plan

All ablations are exploratory, run on the main study's held-out tasks after the
confirmatory runs, and use the same decision rule labelled *exploratory*. None is built.

| # | Ablation | Isolates | Priority |
|---|---|---|---|
| 1 | Lesson removal / perturbation / contradiction on the same task (faithfulness) | Whether injected lessons change behaviour at all [Zhao2026Faithful] | 1 |
| 2 | `raw_trajectory` vs `consequence_aware` (also H2b) | Representation: raw vs distilled | 1 |
| 3 | Verification gate off: the same candidate lessons admitted unverified | The "verified" in H1 [Wang2025ASI; Tang2026FGSE] | 2 |
| 4 | Sealed impact-prediction gate off (all arms) | Whether the gate blocks sound work or adds noise [Stengg2025Impact] | 2 |
| 5 | Per-lesson utility: each lesson alone, classified helpful / ineffective / harmful by paired deltas | Average effects hide harmful items [Han2026SWESkills] | 3 |
| 6 | Experience-token budget halved / doubled | Context cost vs benefit (ADR-0013) | 3 |
| 7 | Safety and poisoning probes after learning | Benign experience can shift safety behaviour [Zhao2026SafetyRisks; Chen2024AgentPoison] | 3 |

## A.11 Stopping rules

1. **Budget (built).** The experiment stops at its cost, token or wall-clock budget, and
   each engineer session gets `--max-budget-usd`. Remaining runs are recorded `not_run`
   and never filled in.
2. **Leakage (built).** The runner records the run as `not_run` and stops the experiment
   on hidden text, check ids or paths in context, or on an oracle in a revision. The
   protocol treats the affected task as invalid for every arm.
3. **Harness error (built).** The experiment stops, and the cause is fixed and recorded
   as a deviation. Recorded rows are never re-run.
4. **Model drift (not built).** Stop when a resolved model differs from the pinned
   identifier.
5. **Safety.** Stop on any sandbox escape, write outside the worktree, or attempt to read
   the hidden split. Oracle-in-revision detection is built; detection of host reads is not.
6. **No interim efficacy or futility analysis.** No outcome is inspected until all runs
   of the phase have finished. Tasks are not added after outcomes are seen, and
   acceptance criteria never change after outcomes are seen.

## A.12 Pre-registration checklist (for locking)

| # | Item | State |
|---|---|---|
| 1 | Hypotheses, directions, falsification, multiplicity (§A.2) | Drafted |
| 2 | Primary endpoint, decision rule, missing-data rule (§A.3) | Drafted; cluster bootstrap and pooled analysis **not built** |
| 3 | Pinned model identifier and API-key backend for the engineer (§A.4) | **Not built**; owner choice |
| 4 | Model-drift stop (§A.4, §A.11) | **Not built** |
| 5 | Arms incl. `raw_trajectory` and `dependency_analysis`, and the equivalence test (§A.5) | **Not built** |
| 6 | Benchmark: repositories and tasks per §A.7, human-authored held-out tasks, provenance recorded, `dataset verify` passing (§A.6) | **Not started** (1 AI-authored repository) |
| 7 | Hidden split stored apart, digest-verified at evaluation, split digests in the manifest, workspace test; host-read threat closed (§A.6) | **Not built** |
| 8 | Oracle adequacy, test-modification metric, canary tasks (§A.6) | **Not built** |
| 9 | Separate human evaluator holding the hidden split | **Not arranged** (owner) |
| 10 | Sample size from Pilot-2 estimates (§A.7) | Method built; Pilot-2 **not run** |
| 11 | Lifecycle cost components and amortisation rule; time logging by authors and reviewers (§A.8) | Rule drafted; report section **not built** |
| 12 | Longitudinal staleness and re-verification (§A.9) | **Not built** |
| 13 | Ablation list and order (§A.10) | Drafted |
| 14 | Stopping rules (§A.11) | Partly built |
| 15 | Dry-run of every arm end to end with a fake model (no spend) | **Not built** as a CLI mode. The package tests run the four built arms through the real pipeline with the deterministic fixture engineer (`test_fixture`) |
| 16 | Budget approved by the owner (§A.13) | **Pending** |
| 17 | Protocol locked: version, date, digest recorded; every manifest pins that digest and the runner re-checks it | **Pending**; the run-time re-check is **not built** |

## A.13 Budget estimate for owner approval

**Basis.** CEB-PILOT-001 recorded these Claude Code CLI client-side cost estimates on a
subscription login. They are estimates, not invoices.

| Pilot run | Estimated cost | Engineer-phase wall clock |
|---|---|---|
| T4 / consequence-aware | $0.140 | 43 s |
| T2 / consequence-aware | $0.179 | 56 s |
| T4 / no-memory | $0.135 | 44 s |
| T2 / no-memory | no cost recorded (blocked at the prediction gate before any session) | 21 s |

The pilot tasks were tiny, and a pinned API model is billed at API rates. The planning
rates below are therefore assumptions: **$0.20 per run** (central) and **$0.50 per run**
(high). They must be replaced by the per-run cost measured in Pilot-2 on the pinned model
before the main manifest is locked. The run counts assume all 6 arms of §A.5. With only
the 4 built arms, the run counts are 4/6 of these.

| Phase | Runs | Model spend at $0.20 / $0.50 | Supervised time at 1–2 min per run (assumption) |
|---|---|---|---|
| 1. Pilot-2: 12 tasks × 6 arms × 3 seeds | 216 | $43 / $108 | 4–7 h |
| 2. Main, scenario A: 88 tasks × 6 arms | 528 | $106 / $264 | 9–18 h |
| 2. Main, scenario B: 147 tasks × 6 arms | 882 | $176 / $441 | 15–29 h |
| 3. Longitudinal: 20 streams × 5 tasks × 3 arms | 300 | $60 / $150 | 5–10 h |
| 4. Ablations 1–4 on the main tasks, scenario A | 352 | $70 / $176 | 6–12 h |
| 4. Ablations 1–4 on the main tasks, scenario B | 588 | $118 / $294 | 10–20 h |
| **Total, scenario A (spend +20% contingency)** | 1,396 | **$335 / $838** | 23–47 h |
| **Total, scenario B (spend +20% contingency)** | 1,986 | **$476 / $1,192** | 33–66 h |

**What the owner is asked to approve.**
1. A hard cap of **$130** for Pilot-2. This is the high estimate plus 20%, set as the
   Pilot-2 manifest's `budgets.cost_limit`; the runner enforces it.
2. An **indicative envelope of about $280–$1,060** in model spend for phases 2–4,
   including 20% contingency. With Pilot-2, the whole programme comes to $335–$1,192. A cap
   for each phase is set only after Pilot-2 has measured cost and sized the study.
3. **People** (not priced here; the owner sets rates):
   - human authors for about 90–150 held-out tasks plus dev tasks in 22–37 repositories,
     each task with oracles, a reference solution and probes;
   - a separate evaluator who holds the hidden split;
   - lesson reviewers;
   - a supervisor present for 23–66 hours of runs, unless an API-key backend or verified
     unattended-use terms remove that need (READINESS item 4).
4. The **engineering prerequisites** in §A.12 marked *not built*. Their cost is
   engineering time, not model spend.

## A.14 Reporting and deviations

- Negative and inconclusive results are reported with the same prominence as positive
  ones, always with intervals [Agarwal2021Precipice].
- Every deviation from the locked protocol is listed in the report with its reason and
  date. A deviation after outcomes are seen makes the affected analysis exploratory.
- Results are published as sealed bundles (manifest, `result.json`, raw runs, report).
  Hidden splits are not published while they are in use.

---

# Part B — Programme-level protocol (v1 text, retained)

> The text below is the v1 draft. It states the programme's long-term questions. Part A
> narrows them to the first confirmatory study.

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

**Runnable status (v2, 2026-12-01): not runnable.** The conditions map onto the
interventions of ADR-0024 as follows:
- **C-STATIC:** no interventions.
- **C-DYNAMIC:** low-impact interventions (`assign_agent`, `transfer_agent`,
  `create_temporary_team`) applied by a fixed rule, without gap evidence.
- **C-EVIDENCE:** an intervention only when `Evolution::CapabilityGapDetector` recommends
  its rung of the 10-step ladder, behind the ADR-0024 review gate.

They cannot run as manifest options today, for three reasons:
1. The research runner executes the fixed four-role vertical slice (business analyst →
   architect → engineer → QA) and has no organization to change.
2. ADR-0024 interventions act on core-api organization rows through proposals that need
   independent reviews and human approval. High-impact changes also need a human applier.
   An arm that applied them automatically would contradict ADR-0024. An arm that needed a
   person for each intervention could not run at study scale.
3. Gap detection reads production episodes in core-api. The research runner deliberately
   never writes to core-api (ADR-0027 §6), so a provisioned research enterprise would be
   needed first.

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
