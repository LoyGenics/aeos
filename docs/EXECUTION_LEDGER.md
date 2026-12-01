# Execution ledger — AEOS implementation directives

## v5 checkpoint (2026-12-01)

Integration branch `codex/aeos-v5` starts from `0cb729b5040106c6b4a40fd1236ddd1989c0939f`.
Local and remote `main` matched that commit at preflight. Its [GitHub CI run](https://github.com/LoyGenics/aeos/actions/runs/46280666478)
passed all four jobs, including research lint, types and tests. The integration branch is local.
The baseline matrix tracks 271 requirement rows, of which 196 are integrated or stronger.
The read-only development database preflight counted 347 agents, 12 subsidiaries plus
the holding, 109 departments and 55 application tables. The new Academy table is a
branch migration, verified separately from that development database.

| v5 workstream | Checkpoint and evidence | Remaining work or blocker |
|---|---|---|
| W1 Operational learning (`C-12.3-02`, `C-12.6-01`, `C-12.7-01`, `C-12.8-01`) | `8e2b06f` worker pre-disclosure check, version authorship and monitoring; `9f6fc43` tests abandonment on a real Temporal server with fake core-api and CLI. Rails and TypeScript shared gate vectors, worker pin/delivery tests, and independent AI review passed. [ADR-0019](adr/0019-operational-learning-loop.md), [ADR-0020](adr/0020-evidence-gated-lesson-lifecycle.md) | WO-0003 awaits independent human approval. No candidate is recorded in the development database. Independent human lesson verification and a later supervised Work Order are required. Expiration, later-stage revocation, demonstrated held-out application and effect estimation remain open. [Acceptance runbook](runbooks/LOCAL_DEVELOPMENT.md#supervised-learning-loop-acceptance) |
| W2 AI Academy (`C-13.1-01`, `C-4.2-01`, `M-8.3-01`) | `1bd865d` pins a fresh brief to a learner and draft Work Order; `42ee3d2` binds each workflow launch to the active assigned learner. Core API, worker, migration and contract tests; independent AI review of the launch binding. [ADR-0028](adr/0028-security-advisories-relevance-and-ai-academy.md) | Isolated exercise repository, human approval and budget for a live practice run. Held-out tasks, evaluated candidate skill, promotion and monitoring still need a capability workflow. |
| W3 Capability transfer (`C-2.1-01`, `C-4.1-02`, `C-12.5-01`) | W2 adds attributable practice provenance. Existing Standards registry and Work Order approvals are available dependencies. | No per-agent verified skill or portable package; implement recipient-side evaluation before recognition. Live acceptance needs a verified source capability and two authorized identities or environments. |
| W4 Execution gateway (`C-6.1-02`, `C-6.1-04`, `C-19.2-01`) | `4611db0`, `b3b1201` constrain Claude structured calls and add explicit supervised, tool-free Anthropic HTTP planning to the worker. Loopback transport tests and fake-provider workflow tests exercise redirects, timeouts, revoked connections, missing credentials and provider errors. CLI login/version probes ran locally. [ADR-0021](adr/0021-execution-isolation-and-enforced-budgets.md), [ADR-0022](adr/0022-universal-ai-integration-gateway.md) | No new live model calls. Anthropic HTTP needs a dedicated key, connection, model and spending approval. Codex starts and is authenticated but still needs an acceptable read boundary and supervised execution evidence. [Provider matrix](PROVIDER_VERIFICATION.md) |
| W5 Context and economics (`C-9.3-01`, `C-9.4-01`, `C-9.7-01`) | The new HTTP route bounds prompt/schema bytes and output tokens and records actual provider token telemetry with unknown monetary cost. | Per-model context planning, role-specific budgets, compacted handoffs and equivalent strategy comparisons remain open. |
| W6 Governance and FinOps (`C-19.5-03`, `C-20.4-02`, `C-28-01`) | `1a2b97c` makes local package gate failures stop `bin/check`. An isolated harness forced exit 42 in lint, typecheck and test and confirmed each stopped the gate. | Turn, time and prompt limits do not establish a shared workflow spend cap. Standards lock deployment, evaluator results on live outputs and OpenTelemetry remain open. |
| W7 Consequence intelligence (`C-11.1-01`, `C-11.7-02`, `C-12.4-01`) | W1 keeps observed regression outcomes with the pinned version. Existing before/after reports and prediction receipts remain the evidence inputs. | Multi-step, evidence-linked consequence chains and controlled patch reversal in operations remain open. |
| W8 Enterprise operations (`C-7.3-03`, `C-7.5-02`, `C-17.5-02`, `C-20.2-02`) | Existing customer intake, plans, delivery and operational projections remain available; this checkpoint does not add an end-to-end delivery. | BA clarification, artifact identity, runtime interactions, cross-company attribution and measured organizational interventions remain open. |
| W9 Research (`C-21-01`, `C-22.2-01`, `C-22.9-01`, `A-12-01`) | Baseline CI runs research tests. W4 restricts Claude planning and prediction discovery; the existing pilot stays inconclusive. [Readiness](research/READINESS.md) | Main protocol, powered study, dataset expansion, pinned run environment and systematic literature review remain open. Live study requires research authorization and budget. |

Reproduce the local checks with `bin/check`; set `AEOS_TEMPORAL_E2E=1` with a running
Temporal dev server, `AEOS_DOCKER_E2E=1` for container tests, and `AEOS_E2E=1` for the
golden path. The real Claude model smoke test is a separately authorized opt-in.

## v4 historical record

Recovery checkpoint for the directive received on 2026-11-29 (see `docs/requirements/` for the
specification it supplements). Each workstream ran in its own git worktree and branch; the
integration lead merged verified branches into `main`, ran `bin/check`, and pushed.

Base: `main` @ `320dfcb` (adds `AEOS_TEST_DATABASE` so worktrees use separate test databases).
Historical state: `main` @ `a04906a` with W11. W13 documentation merged later in `bb139c1`.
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
| W13 | Documentation engineering: README, status, traceability, gap register, provider and research readiness, architecture docs | — | merged | `bb139c1` | Test suites and `scan:secrets`, `check:snapshot`, `check:repo` re-run at `a04906a`; every cited path checked to exist |

### v4 remaining-work snapshot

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

### v4 human steps snapshot

Approvals, acceptance and lesson verification are never done by agents or services (Claude Code's oversight
check refused delegate acceptance on 2026-11-29; the QA1 fixes made it a rule in core-api).

1. **Approve WO-0003** (prepared, low risk, ready) in the Approvals page, then request its run from the UI ("Run with AI agents"), supervised, with the worker, Temporal and Docker running. Accept or reject the result as an independent reviewer.
2. **Verify a candidate lesson as an independent person** with held-out evidence (ADR-0020): add a recommendation by revising the candidate, evaluate it on recorded episodes of other Work Orders, then verify. This is needed for the live learning-loop acceptance: until a lesson is verified the worker has nothing to retrieve.
3. **Optional:** create a standing approval policy (low risk, one company, at most 90 days) on the Approvals page, and, as an enterprise admin, the daily expiry-sweep schedule (steps in `docs/runbooks/LOCAL_DEVELOPMENT.md`). Nothing is scheduled by default.
4. **If those providers are wanted:** fix the Codex install and sign in; sign in to the Gemini CLI (or set `GEMINI_API_KEY`); provide API keys. Exact steps: [PROVIDER_VERIFICATION.md](PROVIDER_VERIFICATION.md).
5. **Decide on unattended use:** Claude Code's unattended-use terms are unverified, so every run is supervised. Unsupervised runs need an Anthropic API key (and the HTTP-adapter routing above) or verified terms.
6. **Optional:** accept or amend ADR-0010, 0023, 0024 and 0028 (still `Proposed`); import the pilot bundle into core-api if the Observatory should show it; supply the canonical `ai_enterprise_org_blueprint_v0_3.json` if it exists (ADR-0006).
7. **Before any main experiment** ([research/READINESS.md](research/READINESS.md)): budget, a pinned model, and permission for unattended runs.
