# AEOS v1.0 release candidate — release notes

Branch `codex/aeos-v5`, draft PR #2. Scope is frozen to the Constitution, the v5 directive and the v5.1 completion directive. This file states what the release contains, how it was verified, what it does not do, and what moves to the post-release backlog. Statuses use the traceability vocabulary; nothing here is live verified unless it says so.

## Three separate statuses

| Status | Result |
|---|---|
| **Engineering completion** | All 205 requirement rows classed "Required for v1.0" are `INTEGRATED` or stronger ([V1_RELEASE_MATRIX.md](V1_RELEASE_MATRIX.md)). |
| **Operational acceptance** | Not done. The learning loop, skills and transfer, a second provider and deployment need the owner ([OWNER_ACCEPTANCE.md](OWNER_ACCEPTANCE.md)). Earlier live evidence (WO-0001, WO-0002, CEB pilot, OSV/radar scans) predates v1.0 and is unchanged. |
| **Scientific validation** | None. The pilot is n = 2 and inconclusive; protocol v2 is a draft that is not locked; benchmark tasks were authored by an AI agent. No research claim is made. |

## What v1.0 adds over v5 (`fe71faf`)

- **Work intake and clarification (ADR-0032):** a blocking Business Analyst question stops the slice before the Architect, blocks the Work Order and appears on its page and in Needs you; a person answers; the next BA run reads the answers as quoted data; the order needs a new approval.
- **Context and tokens (ADR-0033):** the engineer receives code from the pinned base revision named by the plan and prediction, as a data-only block within the routed model's budget; supervised Anthropic planning uses explicit prompt caching and the ledger prices cache writes and reads; rework and retry attempts receive a digest-checked checkpoint of the previous attempt.
- **Controlled capability transfer (ADR-0034):** compatibility classes gate import; cross-technology recipients get technology-specific content withheld and a stricter held-out assessment; a negative-transfer monitor suspends a regressing transferred skill and recommends quarantine to a person.
- **Resource budgets and observability (ADR-0037, ADR-0038):** company monthly budgets enforced at execution requests and scheduled dispatch; budget alerts; FinOps by department and agent; idempotent transitions; overdue flag; sprawl report; opt-in OpenTelemetry traces and worker metrics with an attribute allow-list.
- **Provider-independent execution (ADR-0038):** supervised planning on Anthropic, OpenAI, DeepSeek, Kimi and Gemini HTTP APIs, each with its own worker-only key and the same gates; impact prediction runs with the engineer's sandbox and Read deny rules.
- **Security and governance (ADR-0040):** Work Order data classification in every routing decision and in lesson retrieval, locked after approval; retention and reuse consent enforced at reuse.
- **Manager dashboard:** a Needs you page with every pending human step, its exact rule and your eligibility; forms for opening, assessing, exporting, importing, quarantining and rolling back skills; agent inspector run detail; Living World department workspace.
- **Deployment and recovery (ADR-0039):** production Temporal in the Coolify stack, worker runner service templates, operations runbook with tested backup and restore drills.
- **Review fixes:** QA3 found 8 defects in the v5 code; QA4 found 10 in the release-candidate code, two of them release-blocking (a Work Order could reach `queued` without approval through a plain block; a path such as `.env/x` delivered a secret file into the engineer's prompt). Each was proven by a failing test first and is fixed; the fixes are recorded as ADR amendments.

## Verification evidence

Recorded in [EXECUTION_LEDGER.md](../EXECUTION_LEDGER.md) and [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md#test-and-gate-results) with exact counts; GitHub Actions runs on draft PR #2. Independent review was done by AI reviewers that did not write the code (QA2, QA3, QA4); it is not independent human verification.

## Known limitations

- Every model run is supervised; Claude Code is the only provider with live evidence, and its unattended-use terms are unverified.
- No v1.0 feature has run with a real model or real people yet.
- The clarification loop needs the registry skill with the `requirements-analysis/v1` evaluator; without it the Work Order fails closed. Quoting keeps answers out of the prompt structure but cannot stop a model being persuaded by quoted text. Questions are deduplicated by exact text.
- Code context reaches the engineer only; its usefulness is not measured. Blobs missing in LFS or partial clones are reported as not found.
- Prompt-cache savings apply only within five minutes for the same role and are unverified against the real API.
- The worker records only its own Node runtime per run, so the technology-mismatch reason will not trigger on real runs until it records repository languages. The withholding of technology-specific content applies to the transfer view; `GET /capability_packages/{id}` still returns the full package.
- Runs registered directly through `POST /agent_runs` are not checked against company budgets (their cost still counts). A worker that dies mid-run keeps its Work Order's limit committed until the run is resolved. There are no per-agent budgets.
- OpenTelemetry uses the Temporal interceptor's pinned 1.x SDK, which carries a moderate `@opentelemetry/core` advisory (accepted in ADR-0038; loaded only when tracing is on). core-api exports traces but no metrics.
- Standing approval policies approve regardless of data classification; schedule templates and customer-intake plans carry no classification; raising a parent's classification does not cascade; already exported packages are not recalled.
- Restarting the worker cancels in-flight runs; the worker token expires after 90 days; core-api connects to PostgreSQL as the superuser created by the stack; the Linux sandbox (bubblewrap) has not been proven with a real session; Coolify itself was not exercised.
- `@aeos/intelligence` is an analysis library used by research and tests, not by the runtime; core-api re-implements the rules it needs (GAP_REGISTER E5).
- Interactions are recorded after the slice; the budget ledger is per workflow.

## Post-release backlog

The 37 rows classed post-release in [V1_RELEASE_MATRIX.md](V1_RELEASE_MATRIX.md) with their next steps in [GAP_REGISTER.md](../GAP_REGISTER.md), plus:

- Controlled replay and counterfactual comparison (C-11.4-03, C-11.8-01). Design notes from the stopped workstream: add an episode detail endpoint, store commands as argv, record head results for unchanged checks, bind image and isolation facts, and raise a link to `experimentally_supported` only when a single-hunk reversal flips a reproduced check.
- Pre-approval BA-only analysis (C-7.3-04), customer principals and portal (C-7.3-01, C-7.3-03, C-19.1-04), Artifact entity (C-5.2-10, C-7.1-05, C-20.2-02).
- Cross-technology principle generalization (C-12.5-02), career history, specialization and mentorship (C-4.1-04, C-4.2-02).
- Research runner: check the protocol digest at run time and stop on a model mismatch; build the raw-trajectory and dependency-analysis arms, hidden-split storage, the dry-run mode, lifecycle cost reporting and the Observatory export.
- Decide per module whether to delete `@aeos/intelligence` code without a runtime caller or hold it to shared vectors (E5).

## Scientific claims that remain unvalidated

That recorded experience improves outcomes (H1), that consequence awareness helps (H2), that organizational evolution helps (H3), that capability transfer helps or hurts (H4), and any learning ROI (C-13.3-01). The literature review makes no novelty claim.
