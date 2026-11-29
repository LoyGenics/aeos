# Gap register

Baseline: commit `320dfcb`. Every requirement in [TRACEABILITY.md](TRACEABILITY.md) that is not `INTEGRATED`, `END_TO_END_VERIFIED` or `LIVE_VERIFIED` appears below. The state recorded here is the state at 320dfcb; other workstreams (learning loop, learning integrity, execution isolation, AI gateway, scheduling and technology radar, organizational evolution) are changing it in parallel.

"Why" uses four causes: **Missing code**, **Disconnected** (code exists but nothing in the operational path uses it, or the path bypasses it), **Blocked externally**, **Deferred by Constitution**. "Smallest next step" is the least change that moves the row to `INTEGRATED` or reveals that it should not.

## Ten most important gaps

| # | Rows | Gap |
|---|---|---|
| 1 | C-12.6-01 / C-12.3-01 / C-11.1-01 | The learning loop is disconnected end to end: `@aeos/intelligence` is imported by no runtime, every run uses `memoryMode: 'none'` (services/workflow-worker/src/activities.ts:210), and `candidate_lessons` is always `[]` (packages/execution/src/pipeline.ts:1076). No run has ever used prior experience. |
| 2 | C-8.5-02 / C-9.2-02 | Standards, skills and the assembled context packet never reach any agent. `pinStandards` is never set in the live path and the engineer prompt contains only the architect summary plus requirement IDs (packages/execution/src/claudeCode.ts:156-186). The recorded `standards_lock_digest` is the registry digest, not a lock applied in the workspace. |
| 3 | C-6.4-06 / C-19.2-01 | No hostile-code boundary: agent sessions run on the host with unrestricted `Bash`; `network_egress: 'denied'` only removes WebFetch/WebSearch tools. |
| 4 | C-5.4-09 / C-19.5-02 | Cost, token and tool-call budgets are recorded but not enforced, and Work Order budgets never reach the run (hard-coded USD 5 / 30 min in pipeline.ts:473-480). |
| 5 | C-14.4-02 / C-14.3-01 | Organization change proposals change only proposal state: approved `pilot`/`active` apply nothing to org units, positions or assignments, and no independent reviews are required by core-api. |
| 6 | C-12.3-02 / C-12.3-03 | Lesson verification in the Rails API is self-attestable (caller supplies the held-out evidence; no evaluator identity or stored report) and promotion only records a registry key string, while a stricter TypeScript lifecycle sits unused. |
| 7 | C-6.1-02 / C-6.1-04 / C-6.6-01 | One real backend only (Claude Code CLI). `ModelExecutionAdapter` has no implementation, Codex/Antigravity have none, and the deterministic router is never called by the worker. |
| 8 | C-7.6-01 / C-13.2-01 / C-13.1-01 | No scheduling, Technology Radar or AI Academy exists; there is no job or scheduler code at all. |
| 9 | C-22.2-01 / C-23.3-01 / C-23.5-01 / C-24-02 | The Research Lab has no executable harness, no baselines, no datasets; experiment `results` is an unvalidated caller-supplied hash and the Observatory is read-only. |
| 10 | C-7.3-01 / C-7.5-02 / C-27.6-01 / C-6.4-04 / C-17.5-02 | No customer portal, no real cross-company collaboration (untested `requesting_company`, chargebacks never produced), no worker liveness heartbeat (long runs project as `stale`), and nothing produces agent interactions, so the Interaction Graph is empty in real use. |

## All gaps

| ID | Status | Gap | Why | Smallest next step | Dependency |
|---|---|---|---|---|---|
| C-1.2-03 | `IMPLEMENTED` | Several architecture/security/README docs still describe M0-M2 state | Missing code (documentation not updated with M3-M11) | Update the listed docs to match IMPLEMENTATION_STATUS; add a docs check that fails when EVENT_CATALOG omits a schema in packages/contracts/schemas/events | None |
| C-2.1-01 | `NOT_STARTED` | No per-agent capability development workflow or evidence store | Missing code | Add an agent_capability_evidence table fed by verified episodes (read-only first); no promotion automation | Learning loop wiring (C-12.3-01) |
| C-3.2-02 | `BLOCKED_EXTERNAL` | Canonical blueprint v0.3 JSON not supplied | Blocked externally (owner must supply the file) | When supplied, run the importer against it and diff against the derived YAML | Project owner |
| C-3.3-02 | `NOT_STARTED` | Organizational relationships beyond reporting/position/capability are not modelled | Missing code | Add a temporary_team model only when the first temporary-specialist pilot needs it (C-14.6-02) | Organizational evolution execution (C-14.4-02) |
| C-4.1-02 | `NOT_STARTED` | Agents have no skills, verified-experience, performance or career records | Missing code | Expose accepted/rejected run counts per agent derived from agent_runs and episodes (read-only) | Experience capture (exists); learning loop for skills |
| C-4.2-01 | `NOT_STARTED` | No professional-development workflow | Missing code | Defer until C-4.3-01 metrics exist; promotions must cite them | C-4.3-01 |
| C-4.3-01 | `NOT_STARTED` | No per-agent performance metrics | Missing code | Aggregate agent_runs and episodes into an agent performance endpoint | None |
| C-4.3-02 | `NOT_STARTED` | No recognition model | Missing code | Only after C-4.3-01; record design constraints in an ADR first | C-4.3-01 |
| C-5.2-02 | `NOT_STARTED` | Operations Network is a custom list/tree, no pan/zoom graph canvas | Missing code (never adopted) | Record in an ADR whether React Flow/ELK is still wanted; if yes, replace the Organization tab only | None |
| C-5.2-04 | `NOT_STARTED` | Sprite/Rive evaluation never done | Missing code | Time-boxed spike recorded as an ADR before any animation asset work | C-17.3-01 |
| C-5.2-06 | `DEFERRED_BY_CONSTITUTION` | pgvector when justified | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-5.2-09 | `NOT_STARTED` | No Python or Rust workload exists | Missing code (no workload justifies it yet) | Wait for the first measured workload (e.g. benchmark statistics); do not scaffold | C-22.x harness |
| C-5.2-10 | `NOT_STARTED` | No artifact store or Artifact entity | Missing code | Introduce an Artifact table referencing git refs and digests before any object storage | None |
| C-5.2-11 | `NOT_STARTED` | No traces or metrics | Missing code | Add OTel to core-api request handling and the worker's activities | None |
| C-5.3-02 | `NOT_STARTED` | Four bounded contexts absent | Missing code | Create each only with its first feature (see C-7.3-01, C-8.2-02, C-7.4-03, C-7.7-01) | Respective features |
| C-5.4-01 | `CONTRACT_ONLY` | Dependencies are stored but never evaluated; no Task/TaskDependency | Missing code | Block `queued -> running` while a listed dependency Work Order is not accepted; add a lifecycle test | None |
| C-5.4-09 | `CONTRACT_ONLY` | Cost/token/tool-call budgets are not enforced and Work Order budgets are not propagated to runs | Disconnected (fields exist, no enforcement) | Pass work_order.budget into the run request and abort on exceeded max_tool_calls and measured token usage; add a runner test | None |
| C-5.6-01 | `IMPLEMENTED` | Python/Rust standards are only `proposed`; no golden paths | Missing code | Promote STD-PY-001/RUST-001 only when a real workload exists; otherwise leave proposed | C-5.2-09 |
| C-5.7-03 | `IMPLEMENTED` | Outbox relay never runs and has no subscribers | Disconnected | Wire a relay job only when a real subscriber exists (e.g. replay API, C-17.6-02) | A subscriber |
| C-6.1-02 | `CONTRACT_ONLY` | No ModelExecutionAdapter implementation | Missing code | Implement one adapter (Anthropic API, pinned model) behind the existing interface | API key available to operator |
| C-6.1-03 | `NOT_STARTED` | No direct-model backend | Missing code | Same as C-6.1-02; others follow demand | C-6.1-02 |
| C-6.1-04 | `NOT_STARTED` | Single agent backend | Missing code (Codex also blocked by a broken local install) | Fix the local Codex install, then write a CodexSessionAdapter against the same contract | Operator environment |
| C-6.4-04 | `CONTRACT_ONLY` | No worker-to-core-api liveness heartbeat; long runs project as stale | Missing code | Add POST agent_runs/:id/heartbeat, call it from executeVerticalSlice's heartbeat timer, test staleness in projection_builder_test | None |
| C-6.4-06 | `NOT_STARTED` | Agent sessions run on the host with unrestricted Bash and network | Missing code | Run the engineer session in a container/VM with no network and a read-only host mount (execution-isolation workstream) | Container runtime on the operator host |
| C-6.5-02 | `CONTRACT_ONLY` | Handoff never exercised | Missing code | Exercise after a second backend exists (C-6.1-04) | C-6.1-04 |
| C-6.6-01 | `IMPLEMENTED` | Router is not used by the worker | Disconnected | Have prepareSoftwareWorkOrder call selectBackend with the Work Order's required capabilities | None |
| C-6.6-02 | `DEFERRED_BY_CONSTITUTION` | Not required before measurements exist | Deferred by Constitution | None until per-backend outcome data exists | M12 |
| C-7.1-02 | `CONTRACT_ONLY` | Dependencies, deadline, deliverables are inert jsonb/columns | Missing code | Enforce dependencies (C-5.4-01); add deadline-overdue flag to the serializer; link deliverables to Artifact once it exists | C-5.2-10 |
| C-7.1-03 | `IMPLEMENTED` | Parent-child and delegation-depth behaviour is tested at model level only, not through the API or UI | Disconnected (no API-level test) | Add an API integration test creating a child Work Order and hitting the depth cap | None |
| C-7.1-04 | `CONTRACT_ONLY` | Cross-company request path is untested and has no handoff semantics | Missing code | Add an API test creating a child Work Order with requesting_company_key; then define the handoff in an ADR | None |
| C-7.2-03 | `IMPLEMENTED` | Transition requests are not idempotent | Missing code | Accept an optional idempotency key on POST transitions and return the stored result | None |
| C-7.3-01 | `NOT_STARTED` | No customer-facing portal or customer entity | Missing code | Define a Customer principal kind and a read-only status page for one Work Order | C-19.1-01 external principals |
| C-7.3-02 | `NOT_STARTED` | No interactive clarification | Missing code | Let the BA return `needs_clarification` and move the Work Order to `clarifying` | C-7.3-01 |
| C-7.3-03 | `NOT_STARTED` | No customer scope in authorization | Missing code | Add after the Customer entity | C-7.3-01 |
| C-7.4-02 | `NOT_STARTED` | No Planner | Missing code | Decide in an ADR whether the Architect's plan subsumes it; otherwise add after Task entity | C-5.4-01 |
| C-7.4-03 | `CONTRACT_ONLY` | Delivery is only a state label | Missing code | Add a `deliver` action recording the merged revision digest as the Work Order's deliverable | C-7.1-02 |
| C-7.5-02 | `CONTRACT_ONLY` | No cross-company handoff, ownership transfer or chargeback producer | Missing code | Run one real child Work Order between two companies and record the chargeback rows | C-7.1-04 |
| C-7.6-01 | `NOT_STARTED` | No scheduling | Missing code | Add Temporal Schedules creating Work Orders from a registered template (scheduling workstream) | None |
| C-7.6-02 | `NOT_STARTED` | No recurring-spend controls | Missing code | Per-schedule budget and overlap policy with the scheduler | C-7.6-01 |
| C-7.7-01 | `DEFERRED_BY_CONSTITUTION` | Federation not needed before measured evidence | Deferred by Constitution | None | M12 |
| C-8.2-02 | `NOT_STARTED` | No Knowledge category | Missing code | Add only when the first source-grounded document is needed by an agent | None |
| C-8.5-02 | `IMPLEMENTED` | Engineer and planning agents never receive AEOS standards, skills or context packet | Disconnected | Pass pinStandards: {registryRoot, role, riskLevel} from executeVerticalSlice and assert AGENTS.md exists in the worktree in an activities test | None |
| C-8.6-02 | `CONTRACT_ONLY` | Three technology areas have only proposed/documented standards | Missing code | Verify against official docs and enforce one gate each when a workload exists | C-5.2-09 |
| C-8.7-01 | `DEFERRED_BY_CONSTITUTION` | No non-software standards | Deferred by Constitution | None until a non-software subsidiary does real work | M12 |
| C-8.8-01 | `IMPLEMENTED` | Promotion workflow is manual git editing only | Missing code | Keep manual; wire lesson promotion to produce a registry diff proposal (C-12.3-03) | C-12.3-03 |
| C-8.8-03 | `IMPLEMENTED` | Skill evaluators run only on fixtures | Disconnected | Run evaluateOutput on BA and QA outputs inside the pipeline and store the result in the episode | None |
| C-9.2-02 | `IMPLEMENTED` | Assembled context is not delivered to agents | Disconnected | Render selected packet items (policies, criteria text, code slices as data_only) into the engineer and BA/Architect prompts; assert in an activities test | C-8.5-02 |
| C-9.3-01 | `IMPLEMENTED` | Retrieval results are not consumed | Disconnected | Same step as C-9.2-02 | C-9.2-02 |
| C-9.3-02 | `DEFERRED_BY_CONSTITUTION` | Semantic retrieval and reranking only when measured benefit justifies | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-9.4-01 | `IMPLEMENTED` | Budget plan has no effect on agent input; window not model-specific | Disconnected | Derive window and reserve from the backend descriptor once packet content is delivered | C-9.2-02 |
| C-9.5-02 | `IMPLEMENTED` | Cache hint is computed but unused | Disconnected | Only worthwhile once a ModelExecutionAdapter with explicit prompt caching exists | C-6.1-02 |
| C-9.6-01 | `IMPLEMENTED` | Compaction never used | Disconnected | Use when the first multi-checkpoint (rework) run exists | Rework loop |
| C-9.8-01 | `NOT_STARTED` | No shared-learning deduplication | Missing code | Defer until lessons exist in volume | C-12.3-01 |
| C-9.9-02 | `NOT_STARTED` | No cost-per-accepted-deliverable metric | Missing code | Add accepted-WO count and cost total to FinopsController summary | None |
| C-10.2-02 | `DEFERRED_BY_CONSTITUTION` | Out of scope before system-level evidence | Deferred by Constitution | None | M12 |
| C-11.1-01 | `IMPLEMENTED` | CEE, VED, org-evolution and research-lab code is never invoked by any runtime | Disconnected | Pick the smallest consumer: the worker calls retrieveExperience before prepare and records usage (learning-loop workstream) | C-12.6-01 |
| C-11.4-02 | `NOT_STARTED` | No causal isolation beyond before/after | Missing code | Patch-reversal rerun of failing tests at the base plus reverted patch | C-11.2-01 |
| C-11.6-01 | `IMPLEMENTED` | Graph is not queryable through the product | Disconnected | Project episode relations into a read endpoint (no new tables) and render them in the Experience page | C-11.1-01 |
| C-11.6-02 | `NOT_STARTED` | No relational graph structures | Missing code | Defer; episode jsonb is enough until query needs are measured | C-11.6-01 |
| C-11.7-02 | `IMPLEMENTED` | No cross-episode scoring in the product | Disconnected | Score recent episodes in a read endpoint using stored predictions by execution_id | C-11.1-01 |
| C-11.8-01 | `NOT_STARTED` | No counterfactual comparison | Missing code | Defer; needs C-11.4-02 first | C-11.4-02 |
| C-12.2-01 | `IMPLEMENTED` | Distillation levels live in an in-memory TypeScript store; nothing creates L0-L3 lessons in the product | Disconnected | Make Rails the single lifecycle owner and have the TS package validate/score only | C-12.3-02 |
| C-12.2-02 | `NOT_STARTED` | No L3 conversion | Missing code | Defer until a verified L2 procedure exists | C-12.3-01 |
| C-12.2-03 | `DEFERRED_BY_CONSTITUTION` | L4 model adaptation | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-12.3-01 | `NOT_STARTED` | Nothing produces candidate lessons | Missing code | Extract candidates from episodes with observed_after relations and open regressions, stored as `candidate` only | None (learning-loop workstream) |
| C-12.3-02 | `IMPLEMENTED` | Rails lesson verification is self-attestable and duplicates the stricter TS lifecycle | Disconnected (two implementations) | Require evaluator principal != author and a stored evaluation report whose digest matches; delete the weaker duplicate rules (learning-integrity workstream) | None |
| C-12.3-03 | `CONTRACT_ONLY` | Promotion records a key string; no link to a registry version or review | Missing code | Verify the key exists in Standards::RegistryItem at a version created after the lesson was verified | C-12.3-02 |
| C-12.4-01 | `IMPLEMENTED` | Failed attempts are discarded | Disconnected | Record an episode with outcome failed/rejected for unsuccessful engineer runs | None |
| C-12.5-01 | `NOT_STARTED` | No transfer mechanism | Missing code | Defer until verified lessons exist | C-12.3-01 |
| C-12.6-01 | `IMPLEMENTED` | Retrieval is implemented and tested but every run is memoryMode none | Disconnected | Load verified same-company episodes into assembleContextPacket(memoryMode 'selective') and render them data_only; record experience_refs in metadata | C-9.2-02, C-11.1-01 |
| C-12.7-01 | `IMPLEMENTED` | Portfolio lacks usage/impact data | Disconnected | Record experience_refs per run and count usage per lesson | C-12.6-01 |
| C-12.8-01 | `IMPLEMENTED` | Separation exists in TS only; evaluator configs unprotected | Disconnected | See C-12.3-02; add evaluator-config digest to evaluation reports | C-12.3-02 |
| C-13.1-01 | `NOT_STARTED` | AI Academy absent | Missing code | Defer; build on lessons and registry skills after C-12.3-01 | C-12.3-01 |
| C-13.2-01 | `NOT_STARTED` | Technology Radar absent | Missing code | Scheduled Work Order that reads release feeds into a Radar table (scheduling plus radar workstream) | C-7.6-01 |
| C-13.3-01 | `IMPLEMENTED` | Learning ROI has no inputs | Disconnected | Record learning/evaluation cost phases in usage_events once a learning run exists | C-12.3-01 |
| C-13.4-01 | `IMPLEMENTED` | No monitoring runs | Disconnected | Wire monitoring after retrieval records usage | C-12.7-01 |
| C-14.1-01 | `IMPLEMENTED` | Gap evaluation never invoked | Disconnected | Call evaluateCapabilityGap when creating a proposal and store the ranked alternatives in the proposal payload | C-11.1-01 |
| C-14.3-01 | `IMPLEMENTED` | Reviews are not enforced in the control plane | Disconnected | Require N distinct reviewer principals (non-proposer) before `pilot`; test it | None |
| C-14.4-02 | `NOT_STARTED` | Approved proposals change no organization data | Missing code | Implement `reassignment` first (position_assignments are already temporal): apply it on `pilot`, reversible on rollback (organizational-evolution workstream) | C-14.3-01 |
| C-14.5-01 | `IMPLEMENTED` | Sprawl report never produced | Disconnected | Expose detectSprawl results from a read endpoint over org tables | C-11.1-01 |
| C-14.6-02 | `NOT_STARTED` | No pilot or temporary-specialist execution | Missing code | After C-14.4-02 | C-14.4-02 |
| C-17.1-02 | `CONTRACT_ONLY` | Department level exists in the API only | Disconnected | Add a department drill-down using the existing scene level | None |
| C-17.3-01 | `NOT_STARTED` | No sprites or animation | Missing code | Defer until C-5.2-04 evaluation | C-5.2-04 |
| C-17.4-01 | `IMPLEMENTED` | Environment assets are two static images | Missing code | Add template pieces only when a department scene is built | C-17.1-02 |
| C-17.5-02 | `CONTRACT_ONLY` | No producer of agent interactions; Interaction Graph is always empty in real use | Missing code | Record a handoff interaction when the pipeline passes BA output to the Architect and Architect to Engineer | None |
| C-17.6-02 | `NOT_STARTED` | No replay | Missing code | Replay endpoint over outbox_events by time range | C-5.7-03 |
| C-17.7-01 | `NOT_STARTED` | Dependent on organization changes being applied | Missing code | None until C-14.4-02 | C-14.4-02 |
| C-17.8-01 | `NOT_STARTED` | No learning visualization | Missing code | After C-12.6-01 produces data | C-12.6-01 |
| C-17.10-02 | `NOT_STARTED` | Measurement not reproducible | Missing code | Commit the profiling script with the ADR numbers | None |
| C-18.1-02 | `NOT_STARTED` | Network lacks pan/zoom, focus mode, replay | Missing code | Decide with C-5.2-02 | C-5.2-02 |
| C-18.2-02 | `NOT_STARTED` | Experience graph not shown | Missing code | After C-11.6-01 | C-11.6-01 |
| C-18.3-02 | `NOT_STARTED` | Inspector omits execution and learning detail | Missing code | Show the latest run's backend, model, tools, usage and cost from agent_runs (data already stored) | None |
| C-18.4-02 | `NOT_STARTED` | Three listed pages absent | Missing code (correctly not created empty) | Create each with its backing feature | C-7.3-01, C-13.2-01 |
| C-19.1-01 | `CONTRACT_ONLY` | AI and external-partner principals unused or absent | Missing code | Create ai principals for agents only when agents call the API themselves; external kind with C-7.3-01 | C-7.3-01 |
| C-19.1-03 | `NOT_STARTED` | Fine-grained authorization absent | Missing code | Add data-classification checks to EpisodePolicy first (needed by retrieval) | C-12.6-01 |
| C-19.2-01 | `NOT_STARTED` | No filesystem/network isolation | Missing code | As C-6.4-06 | C-6.4-06 |
| C-19.4-01 | `IMPLEMENTED` | Prompt-level rule only; no network control | Disconnected | Deliver the packet (C-9.2-02) and block network in the sandbox (C-6.4-06) | C-6.4-06 |
| C-19.5-02 | `CONTRACT_ONLY` | Most budget classes absent | Missing code | As C-5.4-09; add budgets for learning and org change with their features | C-5.4-09 |
| C-19.6-02 | `NOT_STARTED` | No retention enforcement or consent workflow | Missing code | Add retention expiry check and a consent flag before any retrieval or benchmark export | C-12.6-01 |
| C-20.1-02 | `NOT_STARTED` | Six listed events have no schema or producer | Missing code | Add each with its producer (interaction events with C-17.5-02) | C-17.5-02 |
| C-20.2-02 | `NOT_STARTED` | Not queryable as entities | Missing code | Artifact table first (C-5.2-10) | C-5.2-10 |
| C-20.3-02 | `CONTRACT_ONLY` | No department/agent breakdowns; missing cost kinds have no producers | Missing code | Group by org_unit_id and agent_id (columns exist) | None |
| C-20.3-03 | `IMPLEMENTED` | Exclusion untested against real cross-company work | Disconnected | See C-7.5-02 | C-7.5-02 |
| C-20.4-02 | `NOT_STARTED` | No metrics/alerts | Missing code | As C-5.2-11, plus budget-exceeded events | C-5.2-11 |
| C-21-01 | `NOT_STARTED` | No literature review | Missing code (documentation) | Write the review before any publication claim | None |
| C-21.4-01 | `DEFERRED_BY_CONSTITUTION` | Direction D: model adaptation research | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-22.2-01 | `IMPLEMENTED` | No executable benchmark harness | Missing code | Smallest runnable stream: replay two recorded WOs under two memory modes through the real worker | C-12.6-01 |
| C-22.3-01 | `IMPLEMENTED` | See C-22.2-01 | Missing code | See C-22.2-01 | C-22.2-01 |
| C-22.4-01 | `IMPLEMENTED` | No runnable organizational conditions | Missing code | After C-14.4-02 | C-14.4-02 |
| C-22.5-01 | `NOT_STARTED` | No datasets | Missing code | Build one 3-task dependent stream from the sandbox repository | C-22.2-01 |
| C-22.6-01 | `IMPLEMENTED` | See C-22.2-01 | Missing code | See C-22.2-01 | C-22.2-01 |
| C-22.7-01 | `IMPLEMENTED` | No real data | Missing code | See C-22.2-01 | C-22.2-01 |
| C-22.9-01 | `NOT_STARTED` | No curation pipeline | Missing code | Defer until C-19.6-02 and real episodes | C-19.6-02 |
| C-22.10-01 | `IMPLEMENTED` | No governance model | Missing code | Hidden-split storage with evaluator-only access | C-22.9-01 |
| C-23.3-01 | `NOT_STARTED` | No baselines | Missing code | Implement no-memory vs verified-episode retrieval first | C-12.6-01 |
| C-23.4-01 | `NOT_STARTED` | No ablations | Missing code | After C-23.3-01 | C-23.3-01 |
| C-23.5-01 | `IMPLEMENTED` | Results are an unvalidated caller-supplied hash | Missing code | Add experiment-result.v1 schema, validate on write, and link to episode ids | None |
| C-23.6-01 | `IMPLEMENTED` | See C-22.2-01 | Missing code | See C-22.2-01 | C-22.2-01 |
| C-23.7-01 | `IMPLEMENTED` | No isolated research environment | Missing code | Separate enterprise (tenant) for research data | C-22.2-01 |
| C-24-02 | `NOT_STARTED` | Observatory is a viewer without evidence links or export | Missing code | Link each result to episode ids and add an export endpoint after C-23.5-01 | C-23.5-01 |
| C-24-03 | `IMPLEMENTED` | Free-form results can display unverifiable numbers | Missing code | Require data_origin and evidence refs in result schema | C-23.5-01 |
| C-27.6-01 | `NOT_STARTED` | Acceptance not met | Missing code | See C-7.1-04 and C-7.5-02 | C-7.5-02 |
| C-27.8-01 | `IMPLEMENTED` | Second half of the acceptance is unmet | Disconnected | See C-12.6-01 | C-12.6-01 |
| C-27.9-01 | `IMPLEMENTED` | No real candidate ever flowed through | Disconnected | See C-12.3-01 and C-12.3-02 | C-12.3-01 |
| C-27.10-01 | `IMPLEMENTED` | Acceptance unmet | Disconnected | See C-14.1-01 and C-14.4-02 | C-14.4-02 |
| C-27.11-01 | `IMPLEMENTED` | Acceptance unmet | Missing code | See C-22.2-01 | C-22.2-01 |
| C-27.12-01 | `DEFERRED_BY_CONSTITUTION` | Phase 12: scaling decisions backed by measurements | Deferred by Constitution | None until the gating evidence exists | Roadmap gate |
| C-31-02 | `NOT_STARTED` | Not demonstrable | Missing code | See C-12.6-01 then C-22.2-01 | C-22.2-01 |
| C-31-03 | `NOT_STARTED` | Not demonstrable | Missing code | See C-14.4-02 | C-14.4-02 |
| C-31-04 | `NOT_STARTED` | Not demonstrable | Missing code | See C-22.2-01 | C-22.2-01 |
| A-8-02 | `IMPLEMENTED` | No rollback or history in the persisted lesson store | Missing code | Persist lesson snapshots on each transition | C-12.3-02 |
| A-9-01 | `IMPLEMENTED` | See C-12.6-01 | Disconnected | See C-12.6-01 | C-12.6-01 |
| A-9-02 | `NOT_STARTED` | No usefulness measurement | Missing code | Record experience_refs per run, compare accepted outcome rates | C-12.6-01 |
| A-11-01 | `IMPLEMENTED` | See C-22.2-01 | Missing code | See C-22.2-01 | C-22.2-01 |
| A-12-01 | `CONTRACT_ONLY` | Protocols drafted, never run or locked | Missing code | Lock Experiment A with a two-condition manifest and run it on recorded work | C-22.2-01 |
| A-13-01 | `IMPLEMENTED` | Evidence is free-form references | Disconnected | Validate evidence_refs resolve to stored episodes | C-14.1-01 |
| M-8.2-01 | `NOT_STARTED` | No agent/project/department memory scopes or memory types | Missing code | Decide in an ADR whether episodes plus lessons are the whole memory model | None |
| M-8.3-01 | `NOT_STARTED` | No agent learning pipeline | Missing code | As C-2.1-01 | C-12.3-01 |
| M-9.4-01 | `CONTRACT_ONLY` | History exists, replay does not | Missing code | As C-17.6-02 | C-17.6-02 |
| M-10.4-01 | `NOT_STARTED` | No agent or company budgets | Missing code | Add a company monthly budget and block execution requests over it | C-5.4-09 |
| M-11.6-01 | `IMPLEMENTED` | No export path in the product | Disconnected | As C-24-02 | C-23.5-01 |
| M-12.1-01 | `NOT_STARTED` | Eight listed entities have no table | Missing code (the master prompt says not every entity needs CRUD immediately) | Add each with its first consumer | Respective features |

Total gap rows: 142.

## Documentation claims found to be inaccurate

Checked against the code at 320dfcb. These are statements in documentation or comments, not requirements.

| Claim | File:line | What the code shows |
|---|---|---|
| README.md:7-12 - "Current state: Milestones 0-2 + foundational contracts"; Work Orders, AI execution, runners, realtime activity network and the Living World renderer "are not built yet" | README.md:7-12 | Milestones 3-11 are built: Work Order lifecycle, workflow worker, Claude Code adapter, SSE world stream and 14 manager pages (services/core-api/config/routes.rb:20-83, services/workflow-worker/src/workflows.ts, apps/manager-web/src/layout/nav.ts). |
| README.md:38 - experience, context and Living World are "contract-level only"; runtime "start[s] in Milestones 3-7" | README.md:38-47 | Episode recording, impact-prediction receipts, context-packet assembly and the world projection all run (episode_recorder.rb, run_orchestrator.rb:146, activities.ts:189, projection_builder.rb:195). |
| EVENT_CATALOG lists only 2 implemented events and says of the planned list "none implemented yet" | docs/architecture/EVENT_CATALOG.md:12-16,25-27 | 15 event schemas plus the envelope exist (packages/contracts/schemas/events) and all 15 are published by producers (lifecycle.rb, run_orchestrator.rb, approval_resolver.rb, episode_recorder.rb, proposal_manager.rb). |
| DOMAIN_MODEL: WorkOrder, AgentRun, AgentInteraction, ExecutionBackend, OrganizationChangeProposal, Approval, UsageEvent are "planned: contracts exist, tables do not" | docs/architecture/DOMAIN_MODEL.md:56-60 | All of those tables exist (services/core-api/db/schema.rb:32,49,115,243,418,636,679). |
| EXECUTION_CONTRACTS: agent run contracts are "contract-only (no runtime runner yet)" | docs/architecture/EXECUTION_CONTRACTS.md:54 | LocalRunner and ClaudeCodeSessionAdapter exist and ran real Work Orders (packages/execution/src/runner.ts:362, claudeCode.ts:263). |
| OVERVIEW: "Built today (Milestones 0-2)"; Work Management, Finance, Experience, Evolution contexts are "planned" | docs/architecture/OVERVIEW.md:29-31,44-48 | WorkManagement, Finance, Experience and Evolution namespaces exist under services/core-api/app/models. |
| MODULE_BOUNDARIES: Work Management, Finance & Metering, Organizational Evolution, Experience are "planned contexts (not yet created)" | docs/architecture/MODULE_BOUNDARIES.md:51-53 | Same as above. |
| CONSTITUTION_V3_GAP_ANALYSIS: server-side projector plus SSE, Operations Network and Living World are "Not started"; contracts "contract-level only (no runtime producers)" | docs/architecture/CONSTITUTION_V3_GAP_ANALYSIS.md:18,105-109 | Projector, SSE (world_streams_controller.rb), Operations Network tabs and the Living World canvas exist and are tested. |
| THREAT_MODEL header is "Milestones 1-2 scope"; E3 runtime "not implemented (M4)"; E4 "contract only"; X1 "no store or retrieval exists"; X6/X7 runtime "not implemented (M3)" | docs/security/THREAT_MODEL.md:1,E3,E4,X1,X6,X7 | Episodes are stored (experience_episodes), the prediction trust anchor is implemented (run_orchestrator.rb:146), and retry/rework/depth/wall-clock limits are enforced. E2/E6-E9/T2 rows were updated; these were not. |
| ROADMAP: "Contracts already prepared (contract-level only, no runtime producers yet)" and "Experience (NEXT)" markers | docs/ROADMAP.md:12,43,78,100 | Producers exist for the work-order, approval, run, episode and organization events; the NEXT experience items for M3-M5 capture are built. |
| IMPLEMENTATION_STATUS: isolated worktree manager includes "@aeos/standards lock pinning" (check mark) and the context packet is "pinned in execution metadata" | docs/IMPLEMENTATION_STATUS.md (Milestones 4-6 and 3 rows) | Pinning exists only behind `pinStandards`, which only workspace.test.ts sets (workspace.ts:365; activities.ts:361). The live run writes no lock into the worktree; the metadata digest is the core-api registry digest (activities.ts:199). The packet is digested and stored but never given to an agent (claudeCode.ts:156-186). |
| IMPLEMENTATION_STATUS: "Parent/child & cross-company Work Orders + FinOps" and "Multi-Company Attribution" are done | docs/IMPLEMENTATION_STATUS.md (Milestones 4-6 heading and row) | No test or UI path exercises `requesting_company`; `internal_chargeback` is always false in producers (run_orchestrator.rb:347); the Phase 6 acceptance (two companies, one real deliverable) is unmet. |
| IMPLEMENTATION_STATUS: Milestones 8-11 "engine + control plane + UI" done, with only "real longitudinal datasets await live LLM runs" | docs/IMPLEMENTATION_STATUS.md (Milestones 8-11 heading) | The engines in `@aeos/intelligence` are never invoked by core-api, the worker or the UI; the shortfall is wiring, not datasets. Rails re-implements a weaker lesson lifecycle (lesson_manager.rb). |
| IMPLEMENTATION_STATUS: Living World "Level 2-3 Interior" | docs/IMPLEMENTATION_STATUS.md (Milestone 7 row) | The UI uses only `enterprise_world` and `company_interior`; the `department_workspace` scene exists in the API but is never requested (WorldDualViewPage.tsx:58-122). |
| IMPLEMENTATION_STATUS: `pipeline.test.ts` is credited with "21/21 @aeos/execution tests"; M3 row says "9 activity tests + 2 workflow tests" | docs/IMPLEMENTATION_STATUS.md (Milestones 4-6 and 3 rows) | pipeline.test.ts contains 3 tests (lines 282, 332, 387); the package total is a different number; the worker now has 10 activity and 4 dispatcher tests. Counts are stale (not re-run here). |
| `network_egress: 'denied'` on the engineer run request | packages/execution/src/pipeline.ts:470 | Only WebFetch and WebSearch are disallowed (claudeCode.ts:45,127); `Bash` can still reach the network (acknowledged in THREAT_MODEL E2/E5). |
| Worker comment: "One agent session at a time per worker" | services/workflow-worker/src/worker.ts:60-61 | `maxConcurrentActivityTaskExecutions` is 2. |
| DECISIONS/ADR-0013: Context Intelligence "Accepted (contract-level; runtime M3-M5)" | docs/DECISIONS.md:17 | Runtime assembly exists but its output has no effect on agents; retrieval is never given candidates (memoryMode none). |
