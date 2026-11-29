# Execution ledger — Implementation Directive v4.0

Recovery checkpoint for the directive received on 2026-11-29 (see
`docs/requirements/` for the specification it supplements). Each workstream runs in
its own git worktree and branch; the integration lead merges verified branches
into `main`, runs `bin/check`, and pushes.

Base: `main` @ `320dfcb` (adds `AEOS_TEST_DATABASE` so worktrees use separate test
databases).

## Workstreams

| ID | Scope | ADR | Status | Branch | Evidence |
|---|---|---|---|---|---|
| W1 | Learning loop: memory selection, context delivery to the model input, candidate lessons, usefulness | 0019 | merged `51219a2` | worktree-agent-a45e00b3095b62dd5 | `learningLoop.test.ts` (fake core-api + fake CLI capturing real argv/stdin); not live |
| W2 | Learning integrity: evidence-checked promotion L0–L3, independent evaluator, registry refs, adversarial tests (Ruby + TS) | 0020 | merged `534999e` | worktree-agent-ac538eff4aa787dfc | 104 shared gate vectors (Ruby + TS), 13 adversarial model tests |
| W3 | Execution isolation: Docker boundary for agent-written code, Claude Code sandbox, budgets, negative tests | 0021 | merged `e87a9c9` | worktree-agent-a97b20f290b18eada | real Docker e2e 11/11; real Claude sandbox: curl exit 56, $HOME write refused |
| W4 | Universal AI gateway: capability router, connections, Codex / Gemini / HTTP adapters, probes | 0022 | merged `c81b2b6` | worktree-agent-a95338a3b5e4252ca | fake CLIs/servers; live: Codex install broken, Gemini not signed in, no API keys (BLOCKED_EXTERNAL) |
| W5 | Scheduled operations and Technology Radar (live public-registry scan), UI | 0023 | running | — | — |
| W6 | Enterprise operations: customer requests, dependency-aware plans, blockers, replanning | 0025 | running | — | — |
| W7 | Organizational evolution: applying approved changes, gap detection, verified performance | 0024 | merged `6c36b0b` | worktree-agent-a7dcd5b372b352035 | applier 13 runs, gap detector 6, performance 2, API 3 |
| W8 | Research platform: pilot task stream, experiment runner, analysis, tiny real pilot | 0027 | running | — | — |
| W9 | Traceability matrix and gap register at `320dfcb` | — | merged `bdfb444` | worktree-agent-a5a67c8dcacda7afa | docs/TRACEABILITY.md (264 rows), docs/GAP_REGISTER.md |

| W10 | Operations Network: graphs, live trace, replay, root-cause view | 0026 | running | — | — |
| W1b | Learning-loop contract fixes: served digests, outcomes, recommendations, failure episodes, skip_experience in UI | 0019 amendment | running | — | — |

## Next (after wave 1 integrates)

- AI Academy: learning materials from verified radar findings and lessons (depends on W2, W5).
- Lesson management UI (revise, rollback, outcomes); schedule the evolution expiry sweeper.
- Live learning-loop run on the sandbox repository; independent adversarial review of the integrated main.
- README, IMPLEMENTATION_STATUS, provider verification matrix, research readiness.

## Human-only steps (batched)

- Approvals and acceptance of Work Orders stay with a person (Claude Code's oversight
  check refused delegate acceptance on 2026-11-29).
- Provider credentials or logins the user has not set up.
