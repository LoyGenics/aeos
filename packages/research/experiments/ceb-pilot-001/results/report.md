# CEB-PILOT-001 v1 — AEOS-CEB controlled experience

- Research question: Pilot of the AEOS-CEB harness: can the software Work Order pipeline execute held-out ledger tasks with and without verified consequence-aware experience, and what do the hidden oracles, costs and timings look like per run?
- Evidence class: `executed_live`; track `adaptive_agent`; data origin `research`
- Manifest digest: `sha256:21b560772cd52864a1a6fcda214f9bf2991007ad2fece0edaf8ff90f601a3b00` (locked 2026-11-29T09:20:09Z); result seal `sha256:7e31b7e78e6e614973723a63488dab4420dba74ba72b2e522b985cfb12ade5c4`
- Dataset: ceb-ledger@1.0.0 `sha256:b714e878117c2c816c21aa84058b1c1c8eee2c1b40eb559473f7bbbb94b1da7f`
- Code revision: `c938150b1bcfb8bda0fefca6690373f9d7ffaeda`; executor `claude_code_cli`; planning `dataset_fixed`; commands in `container`
- Model requested: `claude-sonnet-5-5` (pinned: false); resolved: `claude-code-cli@2.1.311 (Claude Code)`, `claude-sonnet-5-5`
- Runs: 4 executed of 4 planned (0 not run, 0 harness errors); stop reason `completed`

## Status

**inconclusive** — Primary comparison consequence-aware vs no-memory on oracle_accepted_rate: Gain 0.5 over 2 paired units; bootstrap 95% CI [0, 1], exact sign test p = 1 (1 better, 0 worse): inconclusive. Fewer than 6 paired units cannot reach p < 0.05 with an exact two-sided sign test.

Statistics: independent unit `task`, Clopper–Pearson 95% intervals for rates, paired bootstrap 95% (10000 resamples, seed 11) and exact two-sided sign test (McNemar exact) for paired gains.

## Conditions

| condition | arm | n | accepted (oracle) | rate [95% CI] | runs with regressions | retention kept | consequence passed | prediction runs | consequence recall | tokens in/cached/out | cost USD est. (actual) | wall s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| no-memory | no_memory | 2 | 1 | 0.5 [0.012579, 0.987421] | 0/2 | 2/2 | 0/1 | 1 | 0.5 | 17084/133686/5323 | 0.134902 (0) | 64.889 |
| consequence-aware | consequence_aware | 2 | 2 | 1 [0.158114, 1] | 0/2 | 2/2 | 1/1 | 2 | 0.75 | 39676/242157/13589 | 0.318755 (0) | 99.205 |

## Comparisons against the no-memory baseline

| treatment | paired units | experience gain | 95% CI | exact p (better/worse) | transfer gain (units) | negative transfer | incremental cost USD | status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| consequence-aware | 2 | 0.5 | [0, 1] | 1 (1/0) | 0 (1) | 0/2 | 0.183853 | inconclusive |

- consequence-aware: Gain 0.5 over 2 paired units; bootstrap 95% CI [0, 1], exact sign test p = 1 (1 better, 0 worse): inconclusive. Fewer than 6 paired units cannot reach p < 0.05 with an exact two-sided sign test.

## Raw runs

| # | task | condition | status | oracle | failing checks | regressions | QA verdict | changed files | experience refs (sources) | cost USD est. | wall s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | T2 | no-memory | engineer_unsuccessful | fail | T2-target, T2-consequence-report | 0 | — | — | — | 0.0000 | 21.252 |
|  | Pipeline failed at stage "engineer": Engineer run finished with status "blocked": Governing risk "medium" requires a sealed impact-prediction.v1 receipt before any file- or state-changing action. |
| 1 | T4 | consequence-aware | completed | pass | — | 0 | accepted | src/money.mjs, src/report.mjs | lesson:586261a43bdf, lesson:a2e65c640646 (T1, T3) | 0.1402 | 43.302 |
| 2 | T2 | consequence-aware | completed | pass | — | 0 | accepted | src/money.mjs, src/report.mjs, test/money.test.mjs | lesson:586261a43bdf, lesson:a2e65c640646 (T1, T3) | 0.1786 | 55.903 |
| 3 | T4 | no-memory | completed | pass | — | 0 | accepted | src/money.mjs, src/report.mjs, test/money.test.mjs, test/report.test.mjs | — | 0.1349 | 43.637 |

## Limitations

- Pilot: 2 held-out tasks x 2 conditions x 1 seed (n = 2 paired units). Feasibility and cost observation only; no inference about effects.
- Requirements analysis and plan are held fixed from the dataset; only the impact predictor and the engineer session are model calls.
- Costs come from the Claude Code CLI's client-side estimates on a subscription login, not from invoices.
- The model "claude-sonnet-5-5" is not pinned (subscription CLI alias); the provider may change it silently, so runs are not exactly reproducible.
- 4 of 4 planned runs executed; results describe these runs only.
- One small dataset (ceb-ledger@1.0.0, 4 tasks on one JavaScript repository); nothing here generalizes beyond it.
- Controlled Experience Evaluation supplies a fixed corpus authored from dev-task consequence probes; it measures whether supplying that experience helps, not whether the system can distil it.
