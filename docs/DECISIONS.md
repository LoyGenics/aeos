# Architecture decisions

| ADR | Title | Status |
|---|---|---|
| [0001](adr/0001-monorepo-and-toolchain.md) | Monorepo layout and toolchain versions | Accepted |
| [0002](adr/0002-modular-monolith-control-plane.md) | Rails modular monolith for the control plane | Accepted |
| [0003](adr/0003-postgresql-primary-store.md) | PostgreSQL 18, integrity in the database | Accepted |
| [0004](adr/0004-authentication-and-authorization.md) | Authentication and authorization foundations | Accepted |
| [0005](adr/0005-language-neutral-contracts.md) | Language-neutral contracts with enforced conformance | Accepted |
| [0006](adr/0006-organization-blueprint-import.md) | Versioned organization blueprint import | Accepted |
| [0007](adr/0007-events-and-outbox.md) | Integration events via a transactional outbox | Accepted |
| [0008](adr/0008-manager-web-stack.md) | Manager web application stack | Accepted |
| [0009](adr/0009-durable-workflows-temporal.md) | Temporal for durable Work Order execution | Accepted (bridge: ADR-0016) |
| [0010](adr/0010-execution-adapters-and-byor.md) | Model vs agent-session adapters; BYOR | Proposed (first backend: ADR-0016) |
| [0011](adr/0011-standards-and-skills-os.md) | Standards & Skills OS (registry, resolver, compiler, golden paths) | Accepted (amended: compiled into engineer worktrees, evaluators on real outputs, ADR-0030) |
| [0012](adr/0012-continual-experiential-intelligence.md) | Continual Experiential Intelligence (CEE, VED, experience contracts) | Accepted |
| [0013](adr/0013-context-intelligence-and-token-economics.md) | Context Intelligence Plane and token economics | Accepted (runtime built; delivered to agents by ADR-0019; budgets per routed model and role, ADR-0030) |
| [0014](adr/0014-living-world-and-dual-view-architecture.md) | AI Living World and Dual-View architecture (Concept A Isometric 2.5D selected) | Accepted (amended by ADR-0015) |
| [0015](adr/0015-living-world-sse-stream-and-route-splitting.md) | Living World SSE stream, route-level code splitting and the renderer decision | Accepted |
| [0016](adr/0016-workflow-worker-bridge-and-claude-code-runner.md) | Workflow worker bridge and the Claude Code BYOR runner | Accepted (amended: run heartbeats, W12) |
| [0017](adr/0017-execution-requests-from-the-manager-ui.md) | Execution requests from the manager UI | Accepted |
| [0018](adr/0018-standing-approval-policies.md) | Standing approval policies (bounded pre-authorization of low-risk approvals) | Accepted (amended: person's approval advances the Work Order; only people approve and accept, QA1) |
| [0019](adr/0019-operational-learning-loop.md) | Operational learning loop in the software workflow (memory policy, verified context supply, candidate lessons) | Accepted (amended: served pins, outcomes, abandoned episodes, `skip_experience`; W1b; recheck before every disclosing call, ADR-0031) |
| [0020](adr/0020-evidence-gated-lesson-lifecycle.md) | Evidence-gated lesson lifecycle (held-out evaluation, independent person, versions, contradictions) | Accepted (amended: QA1 independence, W12 lesson UI; review dates, `stale`, attributed outcomes, ADR-0031) |
| [0021](adr/0021-execution-isolation-and-enforced-budgets.md) | Execution isolation (Docker commands, Claude native sandbox) and enforced budgets | Accepted (amendment 1: host git, worktree pointer, quoted requester text, redaction, Codex reads; amendment 2: workflow-wide budgets, ADR-0030) |
| [0022](adr/0022-universal-ai-integration-gateway.md) | Universal AI integration gateway: capability router, provider adapters, AI connections | Accepted |
| [0023](adr/0023-scheduled-operations-and-technology-radar.md) | Scheduled operations and the Technology Radar | Accepted (built and tested; amended: QA1, W12 core-api operations) |
| [0024](adr/0024-organizational-evolution-applied-changes.md) | Organizational evolution: applied changes, gaps from work, verified performance | Accepted (built and tested; amended: QA1 reviews, W12 scheduled expiry) |
| [0025](adr/0025-enterprise-operations-lifecycle.md) | Enterprise operations lifecycle: customer requests, plans, dependencies, delivery | Accepted (amended: QA1 replays and references) |
| [0026](adr/0026-operations-network-graphs-trace-and-investigation.md) | Operations Network graphs, Work Order trace, replay and investigation | Accepted (amended: QA1 dependency edges) |
| [0027](adr/0027-executable-aeos-ceb-research-platform.md) | Executable AEOS-CEB research platform | Accepted |
| [0028](adr/0028-security-advisories-relevance-and-ai-academy.md) | Security advisories, relevance assessment and the AI Academy | Accepted (built and tested; not yet independently reviewed) |
| [0029](adr/0029-agent-capability-profiles-and-transfer.md) | Evidence-backed agent capability profiles, capability packages and transfer | Proposed (built and tested; not live verified, not independently reviewed) |
| [0030](adr/0030-workflow-budgets-standards-pinning-and-context-limits.md) | Workflow budgets, standards pinning, skill evidence and context limits at runtime | Proposed (built and tested; not live verified) |
| [0031](adr/0031-consequence-chains-and-lesson-expiry.md) | Consequence chains, lesson review dates, continuous revocation and attributed outcomes | Proposed (built and tested with fake CLIs, Docker and Temporal tests; not live verified) |
| [0032](adr/0032-business-analyst-clarification-loop.md) | Business Analyst clarification loop | Proposed (built and tested with fakes; not live verified) |
| [0033](adr/0033-code-context-prompt-caching-and-rework-checkpoints.md) | Code context for the engineer, explicit prompt caching and rework checkpoints | Proposed (built and tested with fakes; not live verified) |
| [0034](adr/0034-cross-technology-transfer-and-negative-transfer-prevention.md) | Cross-technology transfer, compatibility gates and negative-transfer prevention | Proposed (built and tested; not live verified) |
| 0035 | Not used: controlled replay and counterfactual comparison moved to the post-release backlog before any design was written | — |
| 0036 | Not used: research benchmark expansion moved to scientific validation; protocol v2 is a draft in docs/research/EXPERIMENT_PROTOCOL.md | — |
| [0037](adr/0037-company-budgets-alerts-and-control-plane-gaps.md) | Company budgets, budget alerts, FinOps breakdowns, idempotent transitions, overdue flag, sprawl report | Proposed (built and tested; not live verified) |
| [0038](adr/0038-runtime-telemetry-prediction-read-confinement-and-http-planning-providers.md) | Opt-in OpenTelemetry, confined impact-prediction reads, HTTP planning on five providers | Proposed (new dependencies; built and tested; not live verified) |
| [0039](adr/0039-production-temporal-and-worker-runner-deployment.md) | Production Temporal and workflow worker runner deployment | Proposed (validated on a local copy of the production stack; not deployed) |
| [0040](adr/0040-work-order-data-classification-and-data-rights-at-reuse.md) | Work Order data classification and data rights at reuse | Proposed (built and tested; not live verified) |

New decisions: copy [adr/0000-template.md](adr/0000-template.md).
