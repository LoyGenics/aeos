# ADR-0013: Context Intelligence Plane and Token Economics

- Status: Accepted (contract-level now via `context-packet.v1`; minimal runtime assembly in M3; selective experience retrieval in M5)
- Date: 2026-11-26
- Deciders: Principal Architect
- Source: [AEOS Project Constitution v3.0 §9](../PROJECT_CONSTITUTION.md) · Related: [ADR-0011](0011-standards-and-skills-os.md), [ADR-0012](0012-continual-experiential-intelligence.md)

## Context

Every agent execution consumes finite context capacity, latency, and money. Dumping entire repositories, full knowledge bases, complete tool catalogs, or uncompacted multi-agent transcripts into every prompt degrades reasoning quality, inflates cost, increases prompt-injection surface, and obscures which inputs actually helped.

### Verified facts (2026-11-26)
- As audited in [EXPERIENCE_IMPACT_ASSESSMENT.md](../architecture/EXPERIENCE_IMPACT_ASSESSMENT.md) and [CONSTITUTION_V3_GAP_ANALYSIS.md](../architecture/CONSTITUTION_V3_GAP_ANALYSIS.md), **no runtime Context Intelligence Plane exists today**.
- Milestone 2 delivered the deterministic **Standards Resolver and Compiler** (`@aeos/standards`, [ADR-0011](0011-standards-and-skills-os.md)), which selects task- and technology-relevant policies, rules, and skills with explicit inclusion/exclusion reasons and writes deterministic `.aeos/standards.lock.json` manifests.
- Amendment v1.3 ([ADR-0012](0012-continual-experiential-intelligence.md)) already placed `memory_mode`, pinned `experience_refs` (version + digest + disclosure level), `skip_experience`, and cost-phased `usage` into `packages/contracts/schemas/experience/execution-metadata.v1.schema.json`.
- No Work Order execution, agent runtime, repository indexer, knowledge store, or experience store exists yet (Milestones 3–5).

### Engineering judgment
- Token efficiency is an **architecture and economics problem**, not ad-hoc prompt shortening.
- Defining the context assembly contract (`context-packet.v1`) now prevents Milestone 3–5 runners from inventing ad-hoc prompt blobs that lose provenance, bypass safety layers, or cannot be measured in research ablations.
- Creating a standalone Context microservice before real runs exist would violate AEOS's modular-monolith and minimal-infrastructure principles ([ADR-0002](0002-modular-monolith-control-plane.md), Constitution §2.5, §5.5).

## Decision

### 1. Logical subsystem inside existing planes — no new service
The **Context Intelligence Plane** is a set of logical modules distributed across existing deployables:
- **Standards & skill selection:** `@aeos/standards` (Standards Resolver, already implemented).
- **Task-aware context assembly, codebase retrieval, budgeting & compaction:** TypeScript agent runtime / execution runner (Milestone 3+).
- **Authorization, tenant/visibility filtering, knowledge & experience storage:** `services/core-api` bounded contexts (`Standards::`, planned `Knowledge::`, planned `Experience::`).

No dedicated microservice, vector database, or graph database is introduced without measured workload evidence.

### 2. Progressive, task-aware context assembly (`context-packet.v1`)
Every bounded agent execution receives a structured context packet (`packages/contracts/schemas/context/context-packet.v1.schema.json`) assembled progressively to provide the **smallest sufficiently informative authorized context**:
- Mandatory policies and safety constraints.
- Task objective, Work Order requirements (`REQ-n`), and acceptance criteria (`AC-n`).
- Applicable rules and selected skills (pinned to the standards lock digest).
- Targeted source code excerpts, architecture decisions, and relevant repository state.
- Verified knowledge (when implemented) and selectively retrieved experience (M5+, progressively disclosed: insight → relations/applicability → evidence → raw trace only on demand).
- Current checkpoint state for resumed or multi-step work.

Default injection of the entire repository, enterprise knowledge base, tool catalog, or full conversation history is forbidden.

### 3. Deterministic-first codebase retrieval
Repository retrieval prioritizes deterministic, reproducible, low-cost mechanisms before semantic embeddings:
1. Exact match, keyword search, and path/manifest scoping.
2. Symbol lookup, definition/reference search, import and dependency graphs.
3. Related test discovery and relevant Git history (`git log`, blame, base-revision diff).
4. Full-text search.
5. Semantic retrieval (`pgvector` in PostgreSQL) and model-assisted reranking **only** when measured recall/quality improvements justify their token, compute, and maintenance costs.

### 4. Context Budget Planner with non-compressible policy & safety layers
The Context Budget Planner allocates explicit budgets across distinct layers:
- `instructions` (policies, rules, skills),
- `work_order` (requirements, acceptance criteria, constraints),
- `code` (retrieved files, symbols, diffs),
- `knowledge`,
- `experience`,
- `tools`,
- `history` (checkpoint state / prior steps), and
- `output_reserve`.

Budgets adapt to model context limits, task complexity, governing risk, and expected evidence requirements, subject to two hard invariants encoded in `context-packet.v1`:
1. **Non-compressible policy and safety layers:** mandatory policies, security/tenant boundaries, approval constraints, and acceptance criteria are marked non-compressible and must never be dropped or truncated to satisfy token budgets. If mandatory layers alone exceed a target model's safe budget, assembly fails explicitly (or escalates to an eligible backend) rather than silently omitting policies.
2. **Strict data-only framing:** retrieved experience items, external documents, tool outputs, and untrusted repository text are framed strictly as `data_only` (evidence, never instructions — aligning with [ADR-0012](0012-continual-experiential-intelligence.md) and STD-GEN-004).

### 5. Provider-aware prompt caching without fabricated telemetry
Where a provider API officially exposes prompt caching:
- Separate **stable prefixes** (mandatory policies, stable stack rules, stable tool schemas) from **dynamic task content** (Work Order specifics, mutable code slices, checkpoint state, retrieved experience).
- Track actual cache creation, cache read, and hit metrics reported by provider telemetry.
- Never assume cached tokens are "free" intellectually: cached irrelevant context still consumes context capacity and can degrade reasoning.
- **No fabricated CLI cache telemetry:** for proprietary coding-agent CLIs (e.g. Claude Code, Codex CLI), report **only** cache/token usage explicitly emitted by the official client. When a client does not expose cache metrics, record measurement quality as `unknown` with a `null` amount in `execution-metadata.v1` / `context-packet.v1` (and `none` in `execution-backend.v1` descriptor telemetry capability — never estimate cache hit rates from guesses or invent zeros).

### 6. Checkpoint compaction and structured multi-agent handoffs
For long-running or resumed tasks, maintain checkpoint-aware task-state snapshots containing current goal, constraints, decisions made, progress, repository revision/state, outstanding problems, test results, artifact references, and approval state:
- Compaction **always preserves links/digests to source evidence** (commits, patches, test logs, verification reports). Summarized history never becomes the sole source of truth.
- Multi-agent collaboration exchanges **compact structured handoff packages** (`agent-run-request.v1` / `agent-run-result.v1`) rather than replaying full conversation transcripts between agents.

### 7. Selective `skip_experience` as a first-class outcome
Skipping experience retrieval is an explicit, audited decision recorded in both
`context-packet.v1` (`experience_decision.outcome: "skipped"`, empty
`selected_refs`, mandatory `skip_reason`) and `execution-metadata.v1`
(`skip_experience: true`) whenever no verified items pass relevance or
compatibility filters, negative-transfer risk exceeds threshold, budgets are
tight, or memory is disabled by an experimental condition. Retrieval does not
force-fill an experience slot with weak matches.

### 8. Primary economic objective
Context engineering optimizes **total cost per independently accepted deliverable**, subject to quality and safety constraints:
- Total cost includes input tokens, output tokens, cache writes/reads, retrieval cost, tool calls, failed attempts, rework, regression discovery, learning, evaluation, and storage.
- Lower token consumption accompanied by higher defect rates, missed regressions, or rework is **not** an efficiency gain.
- Shared learning deduplication (M9) reduces repeated research across agents without bypassing tenant or company authorization.

## Alternatives considered

- **Ad-hoc prompt truncation / shortening heuristics:** Cheap to hack together, but risks silently dropping mandatory policies or acceptance criteria, destroys provenance, and cannot support reproducible context-efficiency ablations.
- **Vector-only RAG over repositories and transcripts:** High retrieval noise, poor precision on symbol/dependency chains, unnecessary infrastructure (`pgvector` / external vector DB before need), and elevated prompt-injection / negative-transfer risk.
- **Dedicated Context Intelligence microservice now:** Premature operational overhead with zero real agent executions; adds network serialization and deployment complexity without measured throughput demand.
- **Estimating cache hits for CLI sessions:** Violates AEOS's evidence-before-confidence invariant (Constitution §2.4, §9.5) and corrupts FinOps and Research Lab cost accounting.

## Consequences

### Positive
- Runners and control plane share one validated contract (`context-packet.v1`) from Milestone 3 onward.
- Policy/safety integrity and `data_only` experience framing are enforced structurally before prompts reach models.
- Token economics and context-efficiency baselines (broad loading vs task-aware vs selective experience vs cache/compaction-aware) become directly measurable in [EXPERIMENT_PROTOCOL.md](../research/EXPERIMENT_PROTOCOL.md).

### Negative & follow-up work
- Adds schema maintenance for `context-packet.v1` alongside `agent-run-request.v1` and `execution-metadata.v1`.
- **Milestone 3:** Implement minimal deterministic context assembly (standards lock + Work Order + deterministic repo search + budget checks) in the local runner and emit context-packet digests in `agent-run-request.v1` / `execution-metadata.v1`.
- **Milestone 4–5:** Add provider-aware stable-prefix caching where officially supported, checkpoint compaction, and restricted same-company experience retrieval (quoted relations/evidence only, with `skip_experience`).
- **Milestone 8–11:** Run context-efficiency ablations before enabling semantic retrieval (`pgvector`) or reranking in production paths.

## Revisit when

- Measured ablation studies on real repositories show deterministic retrieval misses cross-module concepts that `pgvector` or reranking recovers at lower total cost per accepted deliverable.
- Context assembly latency or indexing throughput in the runner/control plane justifies extracting a dedicated worker.
- Provider caching APIs change prefix semantics or official CLI clients begin exposing verified structured cache telemetry.

## Amendment (2026-12-01): budgets from the routed model and role ([ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md))

The worker no longer assumes a 200,000-token window. The packet budget comes from the routed
backend and model (`modelContextLimits`: a cited Claude table, Claude Code capped at 200,000,
unknown models at a deliberately small 32,000 marked `unknown_model`) and from role budgets (BA,
architect, prediction, engineer session; independent QA has none), taking the tightest role
because one verified block reaches every model input (ADR-0019). §4 invariant 1 is now applied
in the worker: mandatory layers that do not fit fail the run explicitly
(`onProtectedOverflow: 'fail'`, `ContextBudgetExceeded`) before any run is registered.
