# ADR-0027: Executable AEOS-CEB research platform

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect
- Extends: [ADR-0012](0012-continual-experiential-intelligence.md) (experience), [ADR-0019](0019-operational-learning-loop.md) (memory policy), [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) (command isolation)

## Context

Verified facts (repository, 2026-11-29, main `51219a2` → `2ada50e`):

- `@aeos/intelligence` `researchLab.ts` computes metrics over supplied run records; nothing
  produced those records. No dataset, oracle, runner or baseline existed (GAP_REGISTER #9,
  C-22.2-01, C-23.5-01, C-24-02, A-12-01).
- `research_experiments.results` was a caller-supplied hash with no schema; the Observatory
  printed whatever keys it held.
- The software Work Order pipeline (`runSoftwareCompanyVerticalSlice`), the worker memory
  policy (`decideMemory`), context assembly/supply and the Docker command sandbox all exist
  and are tested; a live Claude Code login is available on this host (`claude auth status`:
  logged in, subscription, not pinned to a dated model).
- `experiment-manifest.v1` had no field for a dataset digest, memory sources or arms, and
  canonical JSON forbids floats.

## Decision

1. **Package `@aeos/research`** owns datasets, manifests, the runner, analysis and export.
   It depends on `@aeos/execution`, `@aeos/context-intelligence`, `@aeos/intelligence`
   (split-leakage detector, paired bootstrap) and the worker's memory policy, which the
   worker now exports as `@aeos/workflow-worker/memory-policy` (no copy, no fork).
2. **Datasets are versioned directories** (`aeos.ceb-dataset/v1`): sandbox repository,
   agent-visible work orders, and per task a hidden directory with oracle checks
   (`target` / `consequence` / `retention`), a reference solution and consequence probes.
   The digest covers every file. `ceb-ledger` v1 has four related tasks on one repository
   where changing A breaks B and a careless fix of B breaks C; `dataset verify` proves each
   consequence with executed checks (oracle fails at the start state, passes on the
   reference, each probe passes the visible suite and fails exactly its declared checks),
   on the host and in Docker.
3. **Hidden oracles never meet an agent.** Oracles run on a `git archive` export of the
   revision outside the sandbox repository, one container command per check (read-only
   mount), after the session. The runner aborts before any model input when the rendered
   context contains hidden text, check ids or hidden paths, and after a run when a revision
   contains an oracle (by path or identical bytes). Sandboxed Bash is denied the hidden
   directory. Controlled experience may come only from manifest memory-source (dev) tasks;
   stream experience only from earlier tasks of the same stream.
4. **Manifests lock** dataset digest, code revision (HEAD with clean runner code), standards
   registry digest and protocol digest under the canonical seal. `experiment-manifest.v1`
   gains optional `run_plan`, `dataset.digest`, `memory_source_task_ids`,
   `transfer_task_ids` and condition `arm` (required together when `run_plan` exists). The
   runner refuses a manifest whose seal, dataset, registry or code no longer match, and an
   engineer backend that differs from the declared executor.
5. **Arms** run through the real pipeline: `no_memory` (memory policy with
   `skip_experience`), `static_instructions` (fixed generic constraints in the work order,
   never experience), `episodic` (recorded episodes by term overlap, `data_only`), and
   `consequence_aware` (verified lessons via `decideMemory`). **Controlled Experience
   Evaluation** starts every run from the task's canonical state with the fixed corpus.
   **End-to-End Evolution Evaluation** continues each condition from its own revision and
   admits only candidates the deterministic distiller produced from that condition's own
   earlier episodes (`e2e_admission_rule: distilled_candidates`, evidence level unchanged,
   in memory in the research tenant, never core-api). Requirements analysis and plan may be
   held fixed from the dataset (`planning: dataset_fixed`) so arms differ only in context.
6. **Research tenant.** Every run, packet and episode carries the manifest's research
   tenant ids and `data_origin: research`; research episodes and lessons are never written
   to production experience tables. Experiment records (manifest + results) live in the
   commissioning enterprise so the Observatory can show them.
7. **Results contract** `experiment-result.v1`: one raw row per planned run (`not_run` and
   `harness_error` rows are kept, never filled in), analysis, limitations, canonical seal;
   fractions are decimal strings. `evidence_class` is `test_fixture` for the deterministic
   test executor and `executed_live` otherwise. core-api validates it on write (schema,
   seal, binding to manifest digest/version/track/mode/dataset, executor consistency,
   declared conditions and tasks, counts and oracle outcomes only from executed runs) and
   makes it immutable; `POST /api/v1/research/experiments/:id/results` and
   `aeos:research:import[bundle]` record it.
8. **Analysis for small n.** Independent unit = task (controlled) or stream (end-to-end).
   Clopper–Pearson 95% for rates; paired bootstrap 95% (Research Lab) and the exact
   two-sided sign test (McNemar exact) for Experience Gain and Transfer Gain; negative
   transfer, regression rate, retention, prediction file precision/recall and consequence
   recall; tokens and cost by measurement kind; lifecycle cost as a lower bound (authored
   corpus cost is reported as unmeasured). A comparison is positive or negative only when
   the interval excludes 0 **and** p < 0.05, so fewer than six paired units are always
   inconclusive.
9. **Live runs** require `--supervised`, a `claude_code_cli` manifest, container isolation
   and committed runner code; the engineer gets `--max-budget-usd` from the run plan and the
   experiment stops (remaining runs `not_run`) at its cost, token or wall-clock budget.

## Alternatives considered

- **Drive experiments through the Temporal worker and core-api Work Orders:** every run
  would need a person's approval and a provisioned research enterprise; it adds no evidence
  the vertical slice does not already produce. Deferred until research runs need storage of
  episodes in core-api.
- **Extend `researchLab.ts` `runBenchmarkEvaluation`:** it is two-arm and float-based, and
  W2 edits the neighbouring module; the new analysis reuses its bootstrap and leakage
  detector instead.
- **A separate `research_runs` table:** per-run rows live inside the sealed result document;
  a table adds a migration without a current query need.
- **Verifying stream lessons with the hidden oracle:** would leak benchmark answers into
  learning; rejected.
- **A JSON-Schema-free results hash with UI-side checks:** the gap this ADR closes.

## Consequences

- The research loop executes end to end: dataset → locked manifest → runner over the real
  pipeline with Docker-isolated commands → hidden oracles → sealed result → core-api
  validation → Observatory.
- **Pilot observation (CEB-PILOT-001, n = 2 paired units, not a finding):** 4 of 4 runs
  executed (claude-sonnet-5-5, 2026-11-29). Consequence-aware: T2 pass, T4 pass. No-memory:
  T4 pass; T2 was blocked at the impact-prediction gate before any change, so its oracle
  failure reflects the gate, not an engineering outcome (harness 0.1.0 did not record the
  predictor's error; fixed afterwards). Estimated CLI cost $0.454 in total; no regressions
  in any run. Status inconclusive.
- The fixed corpus is authored from dev-task probes, so Controlled Experience Evaluation
  measures whether supplying verified experience helps, not whether AEOS can distil it.
- Visible QA accepted runs that the hidden oracle would reject (shown by the fixture
  probes): the pipeline's own verdict is not the outcome measure.
- Planning and prediction calls' read tools are not confined to the worktree (ADR-0021);
  a determined agent could look for the dataset directory on the host.

## Revisit when

- A main experiment is sized from pilot variance (needs ≥ 6 paired units per comparison).
- Research episodes must be stored or queried in core-api (provision a research enterprise).
- A pinned (dated) model or API-key backend is available for the Model Capability track.
- The distiller produces richer candidates (end-to-end consequence-aware arms depend on it).
