# Research readiness

Status 2026-11-29, `main` at `a04906a`. Updated 2026-12-01 at `fe71faf` for the protocol v2 draft and the release freeze
(see the section below). This document says what the research platform can run today,
reports the one pilot as an observation (no conclusions), and lists what a powered study needs. It
does not report a finding. Nothing in this repository is scientifically validated. Design intent is in
[EXPERIMENT_PROTOCOL.md](EXPERIMENT_PROTOCOL.md) (v2 draft, not locked) and ADR-0027.

## What the platform can run now

All of this is integrated and tested (`@aeos/research`, 39 tests passing on 2026-12-01; `experiment_*` tests in core-api; the Observatory page) and the
live parts are marked.

| Capability | State |
|---|---|
| Dataset format `aeos.ceb-dataset/v1`: sandbox repository, agent-visible work orders, per task a hidden oracle (`target`, `consequence`, `retention` checks), a reference solution and consequence probes; the digest covers every file | Built. One dataset: `ceb-ledger` v1, four related tasks on one JavaScript repository (changing A breaks B; a careless fix of B breaks C) |
| `dataset verify`: each consequence proved by executed checks (oracle fails at the start, passes on the reference, each probe passes the visible suite and fails exactly its declared checks), on the host and in Docker | Built and tested |
| Locked manifests: dataset digest, code revision (clean runner code), standards registry digest, protocol digest, arms, run plan; the runner refuses a manifest whose seal, dataset, registry or code changed | Built and tested |
| Arms through the real pipeline: `no_memory`, `static_instructions`, `episodic`, `consequence_aware` | Built; only `no_memory` and `consequence_aware` have run with a real model |
| Controlled Experience Evaluation (every run starts from the task's canonical state with a fixed corpus) | Built; run live once (pilot) |
| End-to-End Evolution Evaluation (each condition continues from its own revision; only candidates the deterministic distiller made from that condition's earlier episodes are admitted) | Built and tested with the deterministic executor; **not run with a real model** |
| Hidden oracles never meet an agent: oracles run on a `git archive` export outside the sandbox repository, one container command per check; the runner aborts before model input if the context contains hidden text, and after a run if a revision contains an oracle | Built and tested |
| Analysis for small n: independent unit = task (controlled) or stream (end-to-end); Clopper–Pearson 95% for rates; paired bootstrap 95% and exact two-sided sign test for Experience Gain and Transfer Gain; negative transfer, regression rate, retention, prediction precision and recall, consequence recall; tokens and cost by measurement class | Built; applied to the pilot |
| Sealed `experiment-result.v1` (one raw row per planned run; `not_run` and `harness_error` rows kept), validated and made immutable by core-api, shown in the Observatory with a `test_fixture` / `executed_live` label | Built and tested |
| Stop rules: cost, token and wall-clock budgets (remaining runs `not_run`), `--max-budget-usd` per engineer run | Built; the real budget stop was not exercised |
| Live runs require `--supervised`, a `claude_code_cli` manifest, container isolation and committed runner code | Enforced |

Not available: the Model Capability track (its manifest requires a pinned model and none is available), any Organizational-track
condition, raw-trajectory, graph-memory and dependency-analysis baselines, ablations, a second repository, hidden-split storage apart
from the repository, a dry-run CLI mode, a lifecycle-cost section in the report, a benchmark curation pipeline from real work, an
export endpoint or UI, and a locked main protocol (a v2 draft exists).
Update 2026-12-01: a literature review with verified sources now exists, [LITERATURE_REVIEW.md](LITERATURE_REVIEW.md) (draft v1, mostly abstract-level, supports no novelty claim on its own).

## Release freeze and the research-readiness workstream (2026-12-01)

The v5.1 research-readiness workstream was briefed to close gap rows A-12-01, C-22.10-01,
C-22.4-01, C-23.4-01 and C-24-02. The brief listed:
- two new benchmark repositories;
- raw-trajectory and dependency-analysis arms;
- hidden-split storage with evaluator-only access;
- runnable organizational conditions;
- ablations;
- a dry-run mode and a lifecycle-cost section in the report;
- an Observatory export of sealed bundles.

On the same day the owner put AEOS into a v1.0 release freeze and ruled that research work
is not a release prerequisite. No code had been written for the workstream by then, so
**none of those items was built**, and no gap row moves to a higher evidence level. The
workstream produced one artefact: the protocol v2 draft
([EXPERIMENT_PROTOCOL.md](EXPERIMENT_PROTOCOL.md), Part A). It is **designed, not locked**.

| Gap row | What the protocol v2 draft adds | Built |
|---|---|---|
| A-12-01 | Hypotheses with a fixed testing sequence, primary endpoint and decision rule, pinned-model requirement, arms including raw-trajectory and dependency-analysis (specified), sample-size sensitivity tables from `cli power` with a repository design effect, lifecycle cost accounting, longitudinal evaluation, ablation plan, stopping rules, pre-registration checklist, budget for owner approval | No. Locking needs the owner and the checklist prerequisites (§A.12) |
| C-22.10-01 | The hidden-split requirements: separate storage, digest check at evaluation, per-split digests in the manifest, a workspace test, a separate human evaluator (§A.6) | No |
| C-22.4-01 | Mapping of C-STATIC / C-DYNAMIC / C-EVIDENCE onto ADR-0024 interventions, and why they cannot run (Part B) | No |
| C-23.4-01 | Ordered ablation plan (§A.10) | No |
| C-24-02 | — (export endpoint skipped during the freeze) | No |

## Benchmark authorship (limitation)

The only dataset, `ceb-ledger` v1, was written by an AI agent (commit `c938150`, co-authored by
Claude). That covers its tasks, hidden oracles, reference solutions and consequence probes. The same
workstream wrote the lesson corpus the `consequence_aware` arm receives. The dataset has no provenance
field. This has three consequences:

- **No author independence.** The held-out tasks and the lessons share an author, so designer leakage
  cannot be ruled out. Genuine independence needs human task authors who did not write the corpus,
  and a separate human evaluator who holds the hidden split.
- **Shared model family.** The author and the agent under test are both Claude models. They may share
  blind spots, which can make tasks easier or harder for the agent in ways that cannot be measured.
- **Pilot use only.** AI-authored tasks, including any added later, are suitable for harness checks
  and pilots. They do not count toward a confirmatory sample (protocol §A.6).

## The pilot as an observation: CEB-PILOT-001

Bundle: `packages/research/experiments/ceb-pilot-001/` (manifest, `result.json`, `report.md`, raw runs). Recorded 2026-11-29: real Claude Code (alias
`claude-sonnet-5-5`, not pinned), commands in Docker, harness 0.1.0 at code revision `c938150`, dataset `ceb-ledger@1.0.0`, planning held fixed from the dataset,
2 held-out tasks (T2, T4) × 2 conditions × 1 seed, 4 of 4 runs executed.

| Condition | Runs | Oracle accepted | Estimated cost | Notes |
|---|---|---|---|---|
| no-memory | 2 | 1 of 2 | $0.1349 | T4 passed; T2 was **blocked at the impact-prediction gate before any change**, so its oracle failure reflects the gate, not an engineering outcome (harness 0.1.0 did not record the predictor's error; fixed afterwards) |
| consequence-aware (two authored lessons from dev tasks T1 and T3) | 2 | 2 of 2 | $0.3188 | T2 and T4 passed; no regressions |

Total estimated cost $0.4537 (the Claude Code CLI's client-side estimates on a subscription login, not invoices). No run had regressions.

What this shows: the harness executes end to end (dataset → locked manifest → real pipeline → hidden oracles → sealed result → core-api →
Observatory); runs cost roughly $0.13–0.18 each and 43–56 seconds of wall clock; retrieval and context supply happened in the real runs.
What it does not show: any effect of experience. The computed gain (0.5, bootstrap 95% CI [0, 1], exact sign test p = 1 on 2 paired units) is
driven by the one blocked run, and fewer than 6 paired units can never reach p < 0.05 with an exact two-sided sign test. The recorded status is
**inconclusive**, and that is the only supported reading. The corpus was authored from dev-task consequence probes, so even a positive result
would test whether supplying such experience helps, not whether AEOS can distil it. I could not verify that the bundle was imported into a
core-api database.

## What a powered study needs

1. **Sample size (independent units).** The unit is the task (or stream), not the repeat of a run: more seeds on the same two tasks do not add units.
   Illustrative exact-test arithmetic (not a recommendation of an effect size): the exact two-sided sign test needs at least 6 discordant paired units, all in one direction, to
   reach p < 0.05 (6 gives p = 0.031, 5 gives 0.0625). Exact power is a sawtooth in n, so `pnpm --filter @aeos/research cli power` reports both the
   first n that reaches the target and the smallest n that stays at or above it. For 80% power at α = 0.05: 12 discordant pairs if 90% of discordant
   pairs favour the treatment; 23 if 80% do (20 reaches 80% once, but 21 falls back below it); 54 if 70% do (first reached at 49). The earlier
   figures of 20 and 49 were first-reached values. Only discordant pairs count. Treating the number of discordant pairs as binomial over tasks,
   46 paired tasks are needed if half the tasks are discordant and 80% of those favour the treatment, and 77 if 30% are discordant (`cli power
   --p-discordant 0.5 --p-favor 0.8`). These are planning assumptions, not estimates: the pilot had 1 discordant pair out of 2. Size the main experiment from pilot variance, which needs a pilot with more than 2 units first; the current dataset has
   only 2 held-out tasks, so **new tasks are the bottleneck**, and they need hidden oracles, consequence probes and `dataset verify`.
   Protocol v2 §A.7 has the full sensitivity table (discordance 0.2–0.5 × direction 0.7–0.9: 25–258 independent tasks). It also has
   a design-effect table for repository clustering: with 4 held-out tasks per repository and intra-repository correlation 0.3,
   46 independent tasks become 88 tasks in 22 repositories, and 77 become 147 tasks in 37 repositories. Its plan is a Pilot-2 of
   at least 12 held-out tasks in at least 3 repositories, which estimates these inputs before the main study is sized.
2. **Model pinning.** Pinned models are required by the Model Capability track and for any reproducibility claim. The subscription CLI alias can change silently. This needs
   an API key or a dated model id (see [../PROVIDER_VERIFICATION.md](../PROVIDER_VERIFICATION.md)). The worker can now route supervised planning calls to the Anthropic Messages API (ADR-0022 amendment of 2026-12-01), but the research runner and the engineer session do not use it yet.
3. **Budget.** The pilot's estimated cost per run was about $0.13–0.18 on subscription pricing. Cost scales with tasks × conditions × seeds; for illustration, 30 tasks × 2 conditions at that rate is
   roughly $8–11 of CLI-estimated cost per pass, before dataset authoring effort and any re-runs. API-key runs would be billed at real rates and need an owner-set spending limit; the
   runner's cost, token and wall-clock stop and `--max-budget-usd` must be set from it.
   **Owner decision pending (protocol v2 §A.13):**
   - a $130 hard cap for Pilot-2;
   - an indicative envelope of about $280–$1,060 in model spend for the main study, longitudinal streams and ablations, at
     assumed rates of $0.20 to $0.50 per run plus 20% contingency ($335–$1,192 including Pilot-2);
   - 23–66 hours of supervised run time;
   - human authors for about 90–150 held-out tasks, a separate evaluator and lesson reviewers (not priced).

   The per-run rate must be re-measured on the pinned model in Pilot-2 before the main study is approved.
4. **Unattended terms.** Live runs are supervised because Claude Code's unattended-use terms are unverified. A study of tens of runs either needs a person present for the whole session, or an API-key
   backend, or verified terms. This is the owner's decision.
5. **Locked protocol and pre-registration.** Lock `EXPERIMENT_PROTOCOL.md` (versioned, dated, hashed) before the main run, fix the primary metric and the analysis rule (the platform
   already calls a comparison positive or negative only when the interval excludes 0 and p < 0.05), and record the predictions before running.
   Protocol v2 (2026-12-01) drafts all of this and adds a 17-item pre-registration checklist (§A.12). Most items are *not built*. Two
   gaps the draft found in the code: the runner does not re-check the protocol digest at run time, and it does not stop when the
   resolved model differs from the pinned one.
6. **Supporting work.** A first literature review exists ([LITERATURE_REVIEW.md](LITERATURE_REVIEW.md), draft v1, mostly abstract-level, no novelty claim); a curated dataset with rights review; the end-to-end evolution mode run live (it has only run with the
   deterministic executor); ablations; and, for experience that is distilled rather than authored, lessons verified by an independent person (human step) instead of an authored corpus.
7. **Known threats to validity to resolve or state.** Planning and prediction calls read the host filesystem without a sandbox (a determined agent could look for the dataset directory); the
   visible QA verdict accepted runs the hidden oracle would reject, so the QA verdict is not the outcome measure; one repository and one language; CLI cost figures are estimates.
8. **Design changes the literature review calls for (2026-12-01).** Protocol v2 now states these as prerequisites or ablations. None of them
   is built:
   - **Clustering.** Tasks that share a repository are clustered. All `ceb-ledger` v1 tasks are in one repository, so it is effectively one cluster. Use tasks from several repositories and report clustered uncertainty.
   - **Raw-trajectory arm.** Agents were reported to ignore or misread distilled experience (arXiv:2601.22436). Add an arm that supplies raw recorded experience, and a perturbation test that changes or removes a lesson and checks whether behaviour changes.
   - **Stronger H2 baseline.** Compare consequence-aware memory with a deterministic dependency-analysis or regression-test-selection baseline that uses no memory, not only with episodic memory (TDAD preprint).
   - **Expect small or null effects.** In one skill benchmark most skills had no significant effect and some harmed (SWE-Skills-Bench). Report results per lesson. Treat static instructions as an intervention, not a neutral control.
   - **Oracle adequacy.** Detect when an agent modifies tests, check that the oracle is adequate, and run leakage checks that survive paraphrase. The current hidden-text check is string matching.
   - **Transfer (H4).** Report a negative-transfer rate for each recipient backend. Memory moved across model backbones was reported to degrade performance (MemCollab preprint).
   - **Cost.** Report cost with quality at matched budgets, with the harness pinned. ADR-0030 now enforces a workflow-wide token and USD budget that a manifest can set.
