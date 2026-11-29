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
| W1 | Learning loop: memory selection, context delivery to the model input, candidate lessons, usefulness | 0019 | running | — | — |
| W2 | Learning integrity: evidence-checked promotion L0–L3, independent evaluator, registry refs, adversarial tests (Ruby + TS) | 0020 | running | — | — |
| W3 | Execution isolation: Docker boundary for agent-written code, Claude Code sandbox, budgets, negative tests | 0021 | running | — | — |
| W4 | Universal AI gateway: capability router, connections, Codex / Gemini / HTTP adapters, probes | 0022 | running | — | — |
| W5 | Scheduled operations and Technology Radar (live public-registry scan), UI | 0023 | running | — | — |
| W7 | Organizational evolution: applying approved changes, gap detection, verified performance | 0024 | running | — | — |
| W9 | Traceability matrix and gap register at `320dfcb` | — | running | — | — |

## Next (after wave 1 integrates)

- W8 Research pilot: AEOS-CEB pilot task stream, arms no-memory / static / episodic /
  verified experience, run on the real learning loop (depends on W1, W2).
- AI Academy: learning materials from verified radar findings and lessons (depends on W2, W5).
- Customer request intake, decomposition and replanning (Enterprise operations).
- Operations Network graphs: work dependency, experience graph, replay.
- README, IMPLEMENTATION_STATUS, provider verification matrix, research readiness.

## Human-only steps (batched)

- Approvals and acceptance of Work Orders stay with a person (Claude Code's oversight
  check refused delegate acceptance on 2026-11-29).
- Provider credentials or logins the user has not set up.
