# Gap register

Baseline: re-classified on 2026-11-29 against `main` at `3e8bdac`; the first version described `320dfcb`. Every requirement in [TRACEABILITY.md](TRACEABILITY.md) that is not `INTEGRATED`, `END_TO_END_VERIFIED` or `LIVE_VERIFIED` appears below (78 rows, down from 142). Rows that moved up are listed in "Closed since 320dfcb". Statuses and the terms used for strength (designed, implemented, integrated, tested, independently verified, live verified, scientifically validated) are defined in TRACEABILITY.md and IMPLEMENTATION_STATUS.md.

"Why" uses four causes: **Missing code**, **Disconnected** (code exists but nothing in the operational path uses it, or the path bypasses it), **Blocked externally**, **Deferred by Constitution**. "Smallest next step" is the least change that moves the row to `INTEGRATED` or reveals that it should not.

By status: `BLOCKED_EXTERNAL` 3, `CONTRACT_ONLY` 8, `DEFERRED_BY_CONSTITUTION` 8, `IMPLEMENTED` 18, `NOT_STARTED` 41.

## Ten most important gaps

| # | Rows | Gap |
|---|---|---|
| 1 | C-12.3-02 (human step), C-12.6-01 (production path) | The learning loop has not run live end to end through the worker. Candidates are created by code, but no lesson has been verified by an independent person with held-out evidence (ADR-0020), so the worker has never retrieved a core-api lesson in a real run. Retrieval was observed live only in the CEB pilot with an authored research-tenant corpus. |
| 2 | C-6.1-04, C-6.1-02, C-6.1-03 | One live provider. Codex (broken install), Gemini (not signed in) and every API provider (no keys) are BLOCKED_EXTERNAL; their adapters are tested against fakes only. |
| 3 | C-6.3-01 (terms), C-22.2-01 | Claude Code's unattended-use terms are unverified, so every run is supervised; a pinned model is unavailable, so the Model Capability track cannot run. An Anthropic API key would address both (decision for the owner). |
| 4 | A-12-01, C-21-01, C-22.9-01 | Research cannot yet support a claim: the pilot is n = 2 paired units and inconclusive, the model is not pinned, the protocol is a draft, there is no literature review, and the one dataset is authored, not curated. |
| 5 | C-7.3-01, C-7.3-02, C-7.3-03 | No customer principals or portal and no BA clarification loop; customer requests are entered and decided by operators. |
| 6 | C-7.5-02, C-5.2-10, C-20.2-02 | Cross-company work has never run live; no chargeback producer; no Artifact entity (revisions are git refs merged by hand). |
| 7 | C-17.5-02, C-17.1-02, C-17.3-01, C-18.3-02 | Nothing produces agent interactions; the Living World's department level is never requested and has no animation; the inspector omits backend, model, usage and learning. |
| 8 | C-5.2-11, C-20.4-02, engineering gap E1 | No OpenTelemetry, metrics or run-budget alerts; CI does not run `@aeos/research` and no GitHub CI run is recorded since `320dfcb`. |
| 9 | C-8.5-02, C-8.8-03, C-9.3-01 | Standards are delivered as prompt text, not compiled into worktrees; skill evaluators never run on live outputs; retrieved code slices are not delivered to agents. |
| 10 | C-4.1-02, C-2.1-01, C-13.1-01 | No per-agent skills or career records, and no AI Academy; agents do not develop capabilities beyond their initial stack. |

Known limits of rows already at `LIVE_VERIFIED` (not gaps in the table, but not closed either): containers share the host kernel and the engineer session runs on the host inside Claude Code's sandbox (no microVM); `--restricted` file-tool confinement, the `Edit(.git)` deny rules, Linux bubblewrap and a real `--max-budget-usd` stop were not exercised with a real session; Codex runs only with the operator's unconfined-reads opt-in.

## All gaps

| ID | Status | Gap | Why | Smallest next step | Dependency |
|---|---|---|---|---|---|
| C-2.1-01 | `NOT_STARTED` | No per-agent capability development workflow or evidence store | Missing code | Add an agent_capability_evidence table fed by verified episodes (read-only first); no promotion automation | Verified lessons exist (human step, C-12.3-02) |
| C-3.2-02 | `BLOCKED_EXTERNAL` | Canonical blueprint v0.3 JSON not supplied | Blocked externally (owner must supply the file) | When supplied, run the importer against it and diff against the derived YAML | Project owner |
| C-3.3-02 | `NOT_STARTED` | Project assignments, partnerships, resource ownership and approval-authority relations are not modelled (temporary teams are: C-3.3-04) | Missing code | Model each only with the first feature that needs it | None |
| C-4.1-02 | `NOT_STARTED` | Agents carry no skills, verified-experience or career records (verified performance is derived on request: C-4.3-01) | Missing code | Add an agent_capability_evidence table fed by verified episodes (read-only first); no promotion automation | C-2.1-01 |
| C-4.2-01 | `NOT_STARTED` | No professional-development workflow | Missing code | Build on the performance report (C-4.3-01); promotions must cite its metrics | None |
| C-5.2-04 | `NOT_STARTED` | Sprite/Rive evaluation never done | Missing code | Time-boxed spike recorded as an ADR before any animation asset work | C-17.3-01 |
| C-5.2-06 | `DEFERRED_BY_CONSTITUTION` | pgvector when justified | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-5.2-09 | `NOT_STARTED` | No Python or Rust workload exists | Missing code (no workload justifies it yet) | Wait for the first measured workload (e.g. benchmark statistics); do not scaffold | A measured Python workload (the AEOS-CEB analysis is TypeScript) |
| C-5.2-10 | `NOT_STARTED` | No artifact store or Artifact entity | Missing code | Introduce an Artifact table referencing git refs and digests before any object storage | None |
| C-5.2-11 | `NOT_STARTED` | No traces or metrics | Missing code | Add OTel to core-api request handling and the worker's activities | None |
| C-5.3-04 | `NOT_STARTED` | Knowledge Registry and Federation contexts absent | Missing code (Federation also deferred) | Add Knowledge only with its first source-grounded document; Federation after measurements (C-7.7-01) | None |
| C-5.6-01 | `IMPLEMENTED` | Python/Rust standards are only `proposed`; no golden paths | Missing code | Promote STD-PY-001/RUST-001 only when a real workload exists; otherwise leave proposed | C-5.2-09 |
| C-6.1-02 | `IMPLEMENTED` | HTTP model adapters are implemented but unused by the worker and never run with a real key | Blocked externally (no API key on this host) and disconnected (the worker drives only the three CLI backends) | Provide a key, run one supervised, budgeted call through AnthropicMessagesAdapter with a pinned model, then route structured_text through it | Operator provides an API key |
| C-6.1-03 | `IMPLEMENTED` | Direct-model adapters (Anthropic, OpenAI-compatible, Gemini, speech, image) exist against fake servers only; no local-inference adapter | Blocked externally (no keys; spending not authorized) | Provide keys for the providers wanted; add a local-model adapter only when a local model is installed | API keys or a local model |
| C-6.1-04 | `BLOCKED_EXTERNAL` | Codex and Gemini adapters are implemented and routed but cannot run here; Antigravity and an AEOS-native runtime have no adapter | Blocked externally (Codex install broken: missing platform binary; Gemini CLI exit 41, not signed in) | Reinstall Codex and run `codex login`; sign in to Gemini CLI or set GEMINI_API_KEY; then `cli smoke-backend --backend <key> --supervised` and `probe-backends --verified-run` | Operator environment |
| C-6.5-02 | `CONTRACT_ONLY` | Handoff never exercised | Missing code | Exercise after a second backend exists (C-6.1-04) | C-6.1-04 |
| C-7.1-02 | `CONTRACT_ONLY` | Deadline and deliverables are inert columns (dependencies are enforced since ADR-0025) | Missing code | Add a deadline-overdue flag to the serializer; link deliverables to Artifact once it exists | C-5.2-10 |
| C-7.2-03 | `IMPLEMENTED` | Transition requests are not idempotent | Missing code | Accept an optional idempotency key on POST transitions and return the stored result | None |
| C-7.3-01 | `NOT_STARTED` | No customer portal or customer principal (customer requests exist, entered by operators) | Missing code | Define a Customer principal kind and a read-only status page for one customer request | C-19.1-01 external principals |
| C-7.3-02 | `NOT_STARTED` | No interactive clarification | Missing code | Let the BA return `needs_clarification` and move the Work Order to `clarifying` | C-7.3-01 |
| C-7.3-03 | `NOT_STARTED` | No customer scope in authorization | Missing code | Add after the Customer entity | C-7.3-01 |
| C-7.4-02 | `NOT_STARTED` | No Planner | Missing code | Decide in an ADR whether customer-request plans (ADR-0025) and the Architect's plan subsume a Planner stage | None |
| C-7.5-02 | `CONTRACT_ONLY` | Chargebacks are never produced and there is no artifact handoff between companies | Missing code | Run one real cross-company Work Order (a person approves and runs it) and record the chargeback rows | A person running a cross-company Work Order |
| C-7.7-01 | `DEFERRED_BY_CONSTITUTION` | Federation not needed before measured evidence | Deferred by Constitution | None | M12 |
| C-8.2-02 | `NOT_STARTED` | No Knowledge category | Missing code | Add only when the first source-grounded document is needed by an agent | None |
| C-8.5-02 | `IMPLEMENTED` | No lock or AGENTS.md is compiled into agent worktrees (policy, rule and skill text does reach agents through the supplied context) | Disconnected | Pass pinStandards: {registryRoot, role, riskLevel} from executeVerticalSlice and assert AGENTS.md exists in the worktree in an activities test | None |
| C-8.6-02 | `CONTRACT_ONLY` | Three technology areas have only proposed/documented standards | Missing code | Verify against official docs and enforce one gate each when a workload exists | C-5.2-09 |
| C-8.7-01 | `DEFERRED_BY_CONSTITUTION` | No non-software standards | Deferred by Constitution | None until a non-software subsidiary does real work | M12 |
| C-8.8-01 | `IMPLEMENTED` | The registry change after a lesson promotion is still manual git editing (version bump, snapshot) | Missing code | Keep manual; show the registry diff a promotion needs on the lesson page | None |
| C-8.8-03 | `IMPLEMENTED` | Skill evaluators run only on fixtures | Disconnected | Run evaluateOutput on BA and QA outputs inside the pipeline and store the result in the episode | None |
| C-9.3-01 | `IMPLEMENTED` | Code slices retrieved into the packet are not rendered into agent prompts | Disconnected | Render selected code items as data_only in the supplied block, with a budget and tests | None |
| C-9.3-02 | `DEFERRED_BY_CONSTITUTION` | Semantic retrieval and reranking only when measured benefit justifies | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-9.4-01 | `IMPLEMENTED` | Context window and output reserve are constants (200k / 16k), not per-model | Disconnected | Derive them from the routed backend descriptor | None |
| C-9.5-02 | `IMPLEMENTED` | Cache hint is computed but unused | Disconnected | Only worthwhile once a ModelExecutionAdapter with explicit prompt caching exists | C-6.1-02 |
| C-9.6-01 | `IMPLEMENTED` | Compaction never used | Disconnected | Use when the first multi-checkpoint (rework) run exists | Rework loop |
| C-9.8-01 | `NOT_STARTED` | No shared-learning deduplication | Missing code | Defer until lessons exist in volume | Lessons exist in volume (C-12.3-02) |
| C-10.2-02 | `DEFERRED_BY_CONSTITUTION` | Out of scope before system-level evidence | Deferred by Constitution | None | M12 |
| C-11.4-02 | `NOT_STARTED` | No causal isolation beyond before/after | Missing code | Patch-reversal rerun of failing tests at the base plus reverted patch | None |
| C-11.6-02 | `NOT_STARTED` | No relational graph structures | Missing code | Defer; ADR-0026 projects the graph from jsonb and foreign keys. Add edge tables only when query needs are measured | None |
| C-11.8-01 | `NOT_STARTED` | No counterfactual comparison | Missing code | Defer; needs C-11.4-02 first | C-11.4-02 |
| C-12.2-02 | `NOT_STARTED` | No L3 conversion (L3 only requires a registry skill or golden path version) | Missing code | Defer until a verified L2 procedure exists | A verified L2 procedure |
| C-12.2-03 | `DEFERRED_BY_CONSTITUTION` | L4 model adaptation | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-12.5-01 | `NOT_STARTED` | No transfer mechanism | Missing code | Defer until verified lessons exist | Verified lessons (C-12.3-02) |
| C-13.1-01 | `NOT_STARTED` | AI Academy absent | Missing code | Defer; build on lessons and registry skills after C-12.3-01 | C-12.3-01 |
| C-13.2-02 | `NOT_STARTED` | Technology Radar has no security-advisory, research-feed, relevance or cost evaluation | Missing code | Authorize advisory feeds as new source kinds and add relevance inputs; keep rings derived server-side | None |
| C-13.3-01 | `IMPLEMENTED` | Learning ROI over future performance is not computed from recorded data (learning cost is recorded per evaluation) | Disconnected | Compute ROI from evaluation cost and later outcomes once a lesson is verified | Verified lessons (C-12.3-02) |
| C-14.5-01 | `IMPLEMENTED` | Sprawl report never produced | Disconnected | Expose detectSprawl results from a read endpoint over org tables | None |
| C-14.6-03 | `NOT_STARTED` | No delegated-budget model for organization changes | Missing code | Decide in an ADR whether delegated budgets are needed before more low-impact intervention kinds are used | None |
| C-17.1-02 | `CONTRACT_ONLY` | Department level exists in the API only | Disconnected | Add a department drill-down using the existing scene level | None |
| C-17.3-01 | `NOT_STARTED` | No sprites or animation | Missing code | Defer until C-5.2-04 evaluation | C-5.2-04 |
| C-17.4-01 | `IMPLEMENTED` | Environment assets are two static images | Missing code | Add template pieces only when a department scene is built | C-17.1-02 |
| C-17.5-02 | `CONTRACT_ONLY` | No producer of agent interactions; the Interaction graph shows run order and verifications only | Missing code | Record a handoff interaction when the pipeline passes BA output to the Architect and Architect to Engineer | None |
| C-17.10-02 | `NOT_STARTED` | Measurement not reproducible | Missing code | Commit the profiling script with the ADR numbers | None |
| C-18.3-02 | `NOT_STARTED` | Inspector omits execution and learning detail | Missing code | Show the latest run's backend, model, tools, usage and cost from agent_runs (data already stored) | None |
| C-18.4-03 | `NOT_STARTED` | No Settings page | Missing code (correctly not created empty) | Create it only with its first real setting | None |
| C-19.1-01 | `CONTRACT_ONLY` | AI and external-partner principals unused or absent | Missing code | Create ai principals for agents only when agents call the API themselves; external kind with C-7.3-01 | C-7.3-01 |
| C-19.1-03 | `NOT_STARTED` | Fine-grained authorization absent | Missing code | Add a data_classification field to Work Orders and use it in routing and episode policy | None |
| C-19.5-03 | `NOT_STARTED` | No sub-agent, learning or organization-change budgets; no cancel of a running workflow from core-api or the UI | Missing code | Add a cancel action that signals the workflow; add a budget on learning evaluation runs | None |
| C-19.6-02 | `NOT_STARTED` | No retention enforcement or consent workflow | Missing code | Add retention expiry check and a consent flag before any retrieval or benchmark export | Before any benchmark export or retrieval of real customer data |
| C-20.1-02 | `NOT_STARTED` | Six listed events have no schema or producer | Missing code | Add each with its producer (interaction events with C-17.5-02) | C-17.5-02 |
| C-20.2-02 | `NOT_STARTED` | Not queryable as entities | Missing code | Artifact table first (C-5.2-10) | C-5.2-10 |
| C-20.3-02 | `CONTRACT_ONLY` | No department/agent breakdowns; missing cost kinds have no producers | Missing code | Group by org_unit_id and agent_id (columns exist) | None |
| C-20.3-03 | `IMPLEMENTED` | Exclusion untested against real cross-company work | Disconnected | See C-7.5-02 | C-7.5-02 |
| C-20.4-02 | `NOT_STARTED` | No metrics/alerts | Missing code | As C-5.2-11, plus alerts on run and schedule budgets | C-5.2-11 |
| C-21-01 | `NOT_STARTED` | No literature review | Missing code (documentation) | Write the review before any publication claim | None |
| C-21.4-01 | `DEFERRED_BY_CONSTITUTION` | Direction D: model adaptation research | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-22.2-01 | `BLOCKED_EXTERNAL` | The Model Capability track cannot run: its manifest requires a pinned model and none is available | Blocked externally (subscription CLI alias is not pinned; no API key) | Provide an API key or a dated model id that can be pinned, then lock a Model Capability manifest | Operator provides a pinnable model |
| C-22.4-01 | `IMPLEMENTED` | No runnable organizational condition (the runner's arms are memory arms only) | Missing code | Define C-STATIC / C-DYNAMIC / C-EVIDENCE as arms over ADR-0024 interventions once the protocol is locked | Protocol lock (A-12-01) |
| C-22.9-01 | `NOT_STARTED` | No curation pipeline | Missing code | Defer until C-19.6-02 and real episodes | C-19.6-02 |
| C-22.10-01 | `IMPLEMENTED` | No separate author, developer and evaluator roles; hidden oracles are protected by the runner only | Missing code | Hidden-split storage with evaluator-only access | C-22.9-01 |
| C-23.4-01 | `NOT_STARTED` | No ablations | Missing code | After C-23.3-01 | A powered study design (C-23.3-01 arms exist) |
| C-24-02 | `NOT_STARTED` | Observatory is read-only: no creating experiments, choosing datasets or baselines, or export | Missing code | Add an export endpoint for the sealed bundle and a manifest draft form | None |
| C-27.12-01 | `DEFERRED_BY_CONSTITUTION` | Phase 12: scaling decisions backed by measurements | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| A-12-01 | `IMPLEMENTED` | Protocol drafted, not locked; arms for A and B exist and ran in a pilot, C needs the end-to-end mode | Missing code | Size a main experiment from pilot variance (at least 6 paired units per comparison), lock the protocol, run Experiment A | Budget and a pinned model (C-22.2-01) |
| M-8.2-01 | `NOT_STARTED` | No agent/project/department memory scopes or memory types | Missing code | Decide in an ADR whether episodes plus lessons are the whole memory model | None |
| M-8.3-01 | `NOT_STARTED` | No agent learning pipeline | Missing code | As C-2.1-01 | C-2.1-01 |
| M-10.4-01 | `NOT_STARTED` | No agent or company budgets | Missing code | Add a company monthly budget and block execution requests over it | None |
| M-12.1-01 | `NOT_STARTED` | Five listed entities have no table (AgentVersion, AgentSkill, Task, Runner, Artifact); TaskDependency, Evaluation and LearningExperiment have substitutes | Missing code (the master prompt says not every entity needs CRUD immediately) | Add each with its first consumer | Respective features |

Total gap rows: 78.

## Closed since 320dfcb

69 rows moved to `INTEGRATED`, `END_TO_END_VERIFIED` or `LIVE_VERIFIED` (the evidence is in TRACEABILITY.md): C-1.2-03, C-4.3-01, C-4.3-02, C-5.2-02, C-5.3-02, C-5.4-01, C-5.4-09, C-5.7-03, C-6.4-04, C-6.4-06, C-6.6-01, C-6.6-02, C-7.1-03, C-7.1-04, C-7.4-03, C-7.6-01, C-7.6-02, C-9.2-02, C-9.9-02, C-11.1-01, C-11.6-01, C-11.7-02, C-12.2-01, C-12.3-01, C-12.3-02, C-12.3-03, C-12.4-01, C-12.6-01, C-12.7-01, C-12.8-01, C-13.2-01, C-13.4-01, C-14.1-01, C-14.3-01, C-14.4-02, C-14.6-02, C-17.6-02, C-17.7-01, C-17.8-01, C-18.1-02, C-18.2-02, C-18.4-02, C-19.2-01, C-19.4-01, C-19.5-02, C-22.3-01, C-22.5-01, C-22.6-01, C-22.7-01, C-23.3-01, C-23.5-01, C-23.6-01, C-23.7-01, C-24-03, C-27.6-01, C-27.8-01, C-27.9-01, C-27.10-01, C-27.11-01, C-31-02, C-31-03, C-31-04, A-8-02, A-9-01, A-9-02, A-11-01, A-13-01, M-9.4-01, M-11.6-01.

## Documentation claims found to be inaccurate

Checked against the code at `320dfcb`; the last column records the state at `3e8bdac`. These are statements in documentation or comments, not requirements.

| Claim | File | What the code showed at 320dfcb | Status at 3e8bdac |
|---|---|---|---|
| "Current state: Milestones 0-2 + foundational contracts"; Work Orders, AI execution, runners, realtime activity network and the Living World renderer "are not built yet" | README.md | Milestones 3-11 were built (Work Order lifecycle, workflow worker, Claude Code adapter, SSE world stream, 14 manager pages) | **Resolved**: README rewritten against `3e8bdac` |
| Experience, context and Living World are "contract-level only"; runtime "start[s] in Milestones 3-7" | README.md | Episode recording, prediction receipts, context assembly and the world projection all ran | **Resolved** |
| EVENT_CATALOG lists only 2 implemented events and says of the planned list "none implemented yet" | docs/architecture/EVENT_CATALOG.md | 15 event schemas existed and all were published | **Resolved**: now 25 schemas, each with its producer |
| DOMAIN_MODEL: WorkOrder, AgentRun, AgentInteraction, ExecutionBackend, OrganizationChangeProposal, Approval, UsageEvent "planned: tables do not exist" | docs/architecture/DOMAIN_MODEL.md | All of those tables existed | **Resolved**: 53 tables described |
| EXECUTION_CONTRACTS: agent run contracts "contract-only (no runtime runner yet)" | docs/architecture/EXECUTION_CONTRACTS.md | LocalRunner and ClaudeCodeSessionAdapter existed and ran real Work Orders | **Resolved** |
| OVERVIEW: "Built today (Milestones 0-2)"; Work Management, Finance, Experience, Evolution "planned" | docs/architecture/OVERVIEW.md | Those namespaces existed | **Resolved** |
| MODULE_BOUNDARIES: Work Management, Finance, Evolution, Experience "planned contexts (not yet created)" | docs/architecture/MODULE_BOUNDARIES.md | Same | **Resolved**: only Knowledge Registry and Federation remain uncreated |
| CONSTITUTION_V3_GAP_ANALYSIS: projector, SSE, Operations Network and Living World "Not started"; contracts "contract-level only" | docs/architecture/CONSTITUTION_V3_GAP_ANALYSIS.md | All existed and were tested | **Resolved**: document marked historical; rows re-checked or tagged with their snapshot date |
| THREAT_MODEL header "Milestones 1-2 scope"; E3 runtime "not implemented (M4)"; X1 "no store or retrieval exists"; X6/X7 runtime "not implemented (M3)" | docs/security/THREAT_MODEL.md | Episodes were stored, the prediction trust anchor was implemented, limits were enforced | **Resolved**: header, E3, X1-X3, X5-X7, W1, T2 updated; G1-G4 added |
| ROADMAP: "Contracts already prepared (contract-level only, no runtime producers yet)" and "Experience (NEXT)" | docs/ROADMAP.md | Producers existed | **Resolved**: status line per milestone; plan text kept as written |
| IMPLEMENTATION_STATUS: isolated worktree manager includes "@aeos/standards lock pinning"; context packet "pinned in execution metadata" | docs/IMPLEMENTATION_STATUS.md | Pinning existed only behind `pinStandards`, set only in a test; the packet was never given to an agent | **Resolved** in the text. The code fact remains: `pinStandards` is still unused by the worker (C-8.5-02); the packet's policy, rule, skill, Work Order and experience content is now delivered (ADR-0019) |
| IMPLEMENTATION_STATUS: "Parent/child & cross-company Work Orders + FinOps" and "Multi-Company Attribution" done | docs/IMPLEMENTATION_STATUS.md | No test or UI path exercised `requesting_company`; chargebacks never produced | **Resolved** in the text: cross-company plans are tested through the API (ADR-0025); chargebacks are still never produced (C-7.5-02) |
| IMPLEMENTATION_STATUS: Milestones 8-11 "engine + control plane + UI" done, only datasets await | docs/IMPLEMENTATION_STATUS.md | The TypeScript engines were invoked by no runtime | **Resolved**: rewritten per capability with evidence; core-api is now the lifecycle owner |
| IMPLEMENTATION_STATUS: Living World "Level 2-3 Interior" | docs/IMPLEMENTATION_STATUS.md | The UI used only `enterprise_world` and `company_interior` | **Resolved** in the text; the department scene is still never requested (C-17.1-02) |
| IMPLEMENTATION_STATUS: test counts (`pipeline.test.ts` "21/21", "9 activity tests", 166 runs) | docs/IMPLEMENTATION_STATUS.md | Counts were stale | **Resolved**: replaced with the counts re-run at `3e8bdac` |
| `network_egress: 'denied'` on the engineer run request | packages/execution/src/pipeline.ts | Only WebFetch and WebSearch were disallowed; Bash could reach the network | **Resolved in code** by ADR-0021: agent-written commands run with `--network none` and the engineer's Bash runs in Claude Code's native sandbox (real session: curl denied) |
| Worker comment: "One agent session at a time per worker" | services/workflow-worker/src/worker.ts | `maxConcurrentActivityTaskExecutions` is 2 | **Still open**: the comment and the value still disagree (not edited here; this task changes documents only) |
| DECISIONS/ADR-0013: Context Intelligence "Accepted (contract-level; runtime M3-M5)" | docs/DECISIONS.md | Runtime assembly existed but its output had no effect on agents | **Resolved**: DECISIONS row updated |
| docs/research/EXPERIMENT_PROTOCOL.md: "No experiments have been run" | docs/research/EXPERIMENT_PROTOCOL.md | (found in W13) a pilot ran on 2026-11-29 | **Resolved**: header states the pilot and that the protocol is still unlocked |
| docs/EXECUTION_LEDGER.md: W5, W6, W8, W10 and W1b "running" with no evidence | docs/EXECUTION_LEDGER.md | (found in W13) all had merged | **Resolved**: every workstream carries its merge commit |

## Engineering gaps found while writing this register (not requirement rows)

| ID | Gap | Evidence | Smallest next step |
|---|---|---|---|
| E1 | `.github/workflows/ci.yml` does not run `@aeos/research` lint, typecheck or tests (`bin/check` does), and the last recorded green GitHub run is PR #1 on 2026-11-28, before the v4.0 work | `.github/workflows/ci.yml`, `bin/check` | Add a research step to ci.yml and push the branch so CI runs on the current tree |
| E2 | The workflow worker, scheduler and dispatcher are not started by `bin/dev`; they run as a separate process (`pnpm --filter @aeos/workflow-worker worker`) | `bin/dev`, docs/runbooks/LOCAL_DEVELOPMENT.md | Document only (done in README); add to `bin/dev` if wanted |
| E3 | The CEB pilot bundle is committed under `packages/research/experiments/ceb-pilot-001/`; I could not verify that it was imported into a core-api database (`aeos:research:import[bundle]`), so the Observatory may not show it | `packages/research/experiments/ceb-pilot-001/results` | Run the import against the development database if the Observatory should show it |
| E4 | ADR-0023, ADR-0024 and ADR-0010 are still `Proposed` although their decisions are built and tested | docs/DECISIONS.md | Integration lead decides whether to accept them |
| E5 | `@aeos/intelligence` `cee.ts`, `ved.ts` and `orgEvolution.ts` have no importer in core-api, the worker or the UI, and core-api and the worker re-implement their rules; only the lesson gates are held to shared vectors | packages/intelligence, packages/contracts/test-vectors | Decide per module: delete, or add shared vectors like `lesson-gates.json` |
| E6 | The worker's planning and prediction calls have no filesystem sandbox and no cost cap (turn-capped only) | docs/adr/0021 Consequences | Cap cost with `--max-budget-usd` on those calls; sandbox their reads |
