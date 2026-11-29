# Execution ledger — Implementation Directive v4.0

Recovery checkpoint for the directive received on 2026-11-29 (see `docs/requirements/` for the
specification it supplements). Each workstream ran in its own git worktree and branch; the
integration lead merged verified branches into `main`, ran `bin/check`, and pushed.

Base: `main` @ `320dfcb` (adds `AEOS_TEST_DATABASE` so worktrees use separate test databases).
State recorded here: `main` @ `a04906a` (W11 merged), plus the W13 documentation branch.
`bin/check` on `a04906a` (recorded by the integration lead): core-api 446 runs / 3436 assertions,
contracts 152, standards 50, context-intelligence 26, execution 84 (+12 opt-in), intelligence 148,
research 31, workflow-worker 63 (+2 opt-in), manager-web 97 — all passed. Terms (designed,
implemented, integrated, tested, independently verified, live verified, scientifically validated)
are defined in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Workstreams

| ID | Scope | ADR | Status | Merge commit | Evidence |
|---|---|---|---|---|---|
| W1 | Learning loop: memory selection, context delivery to the model input, candidate lessons, usefulness | 0019 | merged | `51219a2` | `learningLoop.test.ts` (fake core-api and fake CLI capturing real argv and stdin); not live |
| W2 | Learning integrity: evidence-checked promotion L0–L3, independent evaluator, registry refs, adversarial tests (Ruby and TypeScript) | 0020 | merged | `534999e` | 104 shared gate vectors (Ruby and TypeScript), 13 adversarial model tests |
| W3 | Execution isolation: Docker boundary for agent-written commands, Claude Code sandbox, enforced budgets, negative tests | 0021 | merged | `e87a9c9` | Real Docker negative tests 11/11; real Claude sandbox session: curl exit 56, `$HOME` write refused |
| W4 | Universal AI gateway: capability router, AI connections, Codex / Gemini / HTTP adapters, probes | 0022 | merged | `c81b2b6` | Fake CLIs and servers; live probes: Claude Code logged in, Codex install broken, Gemini not signed in, no API keys (BLOCKED_EXTERNAL) |
| W5 | Scheduled operations and Technology Radar (live public-registry scan), UI | 0023 | merged | `f7b348f` | Live scan: 50 dependencies, 0 errors, adopt 47 / trial 2 / hold 1 |
| W6 | Enterprise operations: customer requests, dependency-aware plans, blockers, replanning, delivery | 0025 | merged | `2ada50e` | `customer_requests_api_test.rb`, `work_order_dependencies_api_test.rb`; not live |
| W7 | Organizational evolution: applying approved changes, gap detection, verified performance | 0024 | merged | `6c36b0b` | `intervention_applier_test.rb`, `capability_gap_detector_test.rb`, `performance_report_test.rb`, `evolution_api_test.rb`; not applied to the real organization |
| W8 | Executable AEOS-CEB research platform and tiny real pilot | 0027 | merged | `53a3a96` | 31 research tests; pilot CEB-PILOT-001: n = 2 paired units, inconclusive, gain driven by one blocked prediction, $0.4537 estimated |
| W9 | Traceability matrix and gap register at `320dfcb` | — | merged (commit) | `bdfb444` | Superseded by the W13 re-classification |
| W10 | Operations Network: graphs, live trace, replay, root-cause view | 0026 | merged | `5caf409` | `operations_network_api_test.rb`, `operationsNetwork.test.tsx` |
| W1b | Learning-loop fixes against the real lesson API: served digests, outcomes, recommendations, abandoned episodes, `skip_experience` in the UI | 0019 amendment | merged | `b847ee2` | `workflow_worker_lessons_api_test.rb` replaying `workflow-worker-lesson-requests.json` |
| QA1 | Independent adversarial review; failing tests first, then fixes | amendments to 0018, 0020, 0021, 0023–0026 | merged as FIX-A and FIX-B | `a291732` (governance, tenancy, scheduler), `906bc34` (execution and prompt) | `qa1_*` tests in core-api, execution and context-intelligence |
| W12 | Lesson management UI, scheduled expiry sweep, run heartbeat | amendments to 0016, 0020, 0023, 0024 | merged | `3e8bdac` | `lessonManagement.test.tsx`, `scheduled_expiry_sweep_api_test.rb`, `agent_run_heartbeat_api_test.rb`, `runHeartbeat.test.ts`; not live |
| W11 | Security advisories (OSV), relevance assessment, AI Academy briefs and study queues | 0028 | merged | `a04906a` | `radar_advisories_and_academy_api_test.rb`, `advisory_evaluation_test.rb`, `academy.test.tsx`; live: repo `aeos` 47 advisory checks / 0 advisories, fixture repo 40 real OSV advisories, 44 briefs |
| W13 | Documentation engineering: README, status, traceability, gap register, provider and research readiness, architecture docs | — | branch `worktree-agent-a490fe7dad19a7446`, not merged | — | Test suites and `scan:secrets`, `check:snapshot`, `check:repo` re-run at `a04906a`; every cited path checked to exist |

## Remaining work (code)

Ordered by what the gap register ranks highest ([GAP_REGISTER.md](GAP_REGISTER.md)):

- Live acceptance of the learning loop through the worker (needs the human step below), then a controlled comparison sized from pilot variance.
- A second live provider: Codex or Gemini once the owner fixes the install or login; an API-key backend, which also gives a pinned model and an unattended route.
- Route `structured_text` through an HTTP adapter (none is wired into the worker).
- Compile the standards lock and `AGENTS.md` into agent worktrees (`pinStandards` is unused); run skill evaluators on live outputs; render retrieved code slices into the supplied context.
- A producer of `agent_interactions`; the Living World department level and animation; richer Agent Inspector.
- OpenTelemetry and run-budget alerts; add `@aeos/research` to `.github/workflows/ci.yml` and run CI on the current tree (GAP_REGISTER E1).
- Customer principals and a portal; a BA clarification loop; cross-company chargeback producer; an Artifact entity.
- Research: lock the main protocol, literature review, end-to-end evolution mode, a curated dataset, Organizational track conditions.
- AI Academy practice, capability evaluation and training workflow (ADR-0028 delivers briefs and study queues only).
- Decide whether `@aeos/intelligence` modules without an importer should be deleted or held to shared vectors (GAP_REGISTER E5).

## Human-only steps (batched)

Approvals, acceptance and lesson verification are never done by agents or services (Claude Code's oversight
check refused delegate acceptance on 2026-11-29; the QA1 fixes made it a rule in core-api).

1. **Approve WO-0003** (prepared, low risk, ready) in the Approvals page, then request its run from the UI ("Run with AI agents"), supervised, with the worker, Temporal and Docker running. Accept or reject the result as an independent reviewer.
2. **Verify a candidate lesson as an independent person** with held-out evidence (ADR-0020): add a recommendation by revising the candidate, evaluate it on recorded episodes of other Work Orders, then verify. This is needed for the live learning-loop acceptance: until a lesson is verified the worker has nothing to retrieve.
3. **Optional:** create a standing approval policy (low risk, one company, at most 90 days) on the Approvals page, and, as an enterprise admin, the daily expiry-sweep schedule (steps in `docs/runbooks/LOCAL_DEVELOPMENT.md`). Nothing is scheduled by default.
4. **If those providers are wanted:** fix the Codex install and sign in; sign in to the Gemini CLI (or set `GEMINI_API_KEY`); provide API keys. Exact steps: [PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md).
5. **Decide on unattended use:** Claude Code's unattended-use terms are unverified, so every run is supervised. Unsupervised runs need an Anthropic API key (and the HTTP-adapter routing above) or verified terms.
6. **Optional:** accept or amend ADR-0010, 0023, 0024 and 0028 (still `Proposed`); import the pilot bundle into core-api if the Observatory should show it; supply the canonical `ai_enterprise_org_blueprint_v0_3.json` if it exists (ADR-0006).
7. **Before any main experiment** ([research/READINESS.md](research/READINESS.md)): budget, a pinned model, and permission for unattended runs.
