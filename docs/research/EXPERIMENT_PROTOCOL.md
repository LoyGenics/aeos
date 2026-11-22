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

## Conditions
- **A — Static Organization:** fixed roles and structure for the whole stream.
- **B — Dynamic Adaptation:** may create/reconfigure agents with limited
  organizational optimization; mandatory safety controls still apply.
- **C — Evidence-Guided Evolution:** capability-gap analysis, alternative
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
  versions, budgets, code commit), full traces, artifacts, evaluations.
- Negative and inconclusive results are reported.

## Infrastructure dependencies
Research Lab uses the production execution interfaces with isolated
experimental state (separate enterprise/tenant), so it depends on Milestones 3–5.
Experiment manifests and result exports will get JSON Schemas in
`packages/contracts` before the first pilot.
