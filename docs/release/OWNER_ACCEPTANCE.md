# AEOS v1.0 owner acceptance checklist

Everything below needs the owner: a credential, a login, an approval, an independent person or a decision. Engineering for these steps is built and tested; none of it has been done for real. Agents and services can never perform these steps, and nothing in this repository performs them for you.

Prepared on 2026-12-01 for the v1.0 release candidate (branch `codex/aeos-v5`, draft PR #2). Each step gives the exact action, who may do it, and the acceptance criterion. Record every result (Work Order keys, run ids, digests, assessment ids) in [EXECUTION_LEDGER.md](../EXECUTION_LEDGER.md).

## 0. Prepare the local environment (about 15 minutes, no spend)

1. Check out the branch and run `bin/setup` if this is a new machine.
2. Back up the development database, then apply the six v1.0 migrations (`20261201400001`–`20261201400006`):
   ```bash
   cd services/core-api
   pg_dump -Fc -d aeos_core_development -f tmp/db-backups/aeos_core_development-before-v1.dump
   bin/rails db:migrate
   bin/rails aeos:db:append_only        # re-installs the append-only trigger on the new history tables
   ```
   The v5 migrations were already applied on 2026-12-01 (backup in `services/core-api/tmp/db-backups/`, row counts unchanged).
3. Start the stack: `bin/dev` (core-api :3000, manager :5173), `docker compose --profile temporal up -d temporal`, and in another terminal `pnpm --filter @aeos/workflow-worker worker`.
4. Re-probe and register backends (no model call):
   ```bash
   pnpm --filter @aeos/workflow-worker cli probe-backends --out ../core-api/tmp/backends.json
   (cd services/core-api && bin/rails "aeos:execution_backends:register[tmp/backends.json]")
   ```
5. Sandbox repository: `invoice-utils` is registered at `~/aeos-sandboxes/invoice-utils` (`services/workflow-worker/repositories.local.json`, git-ignored). If it is lost, restore it with the same commit ids: `git clone docs/acceptance/invoice-utils.bundle ~/aeos-sandboxes/invoice-utils` (bundle sha256 `dd2358ae552a34de36303c535ee714b2b139eb7b39255b195b75443528791fc1`).
6. Open **Needs you** (`/needs-you`) in the manager. It lists every pending human step below with its rule and whether *you* may perform it.

**Accept when:** `bin/rails db:migrate:status` shows no `down` migration and the Needs you page loads.

## A. Learning loop, live (C-12.3-02, C-12.6-01)

Estimated spend: WO-0001 cost $0.12 and WO-0002 $1.15 (estimated, Claude Code subscription). Allow up to $2 per Work Order: **about $8 for A1–A5** and 1–2 hours of supervision. Work Orders WO-0003 to WO-0006 already exist; WO-0004–WO-0006 were created as drafts by `aeos:acceptance:prepare` from [learning-loop-work-orders.json](../acceptance/learning-loop-work-orders.json). Their budgets are $10 / 60 minutes; lower them before marking them ready if you prefer.

| Step | Who | Action | Accept when |
|---|---|---|---|
| A1 | Independent Reviewer (not the requester `admin@aeos.localhost`) | Approvals page: approve WO-0003 ("Reject invalid invoice line quantities"); choose the spend and time limits first. | Approval recorded by a person other than the requester. |
| A2 | Operator | Work Order page → "Run with AI agents", supervised, repository `invoice-utils`, roles BA `software.product-requirements.business-analyst`, Architect `software.solution-system-architecture.solution-architect`, Engineer `software.backend-api-database-engineering.backend-engineer`, QA `software.qa-test-automation-release.qa-engineer`. | The run reaches `review` with QA evidence; if the BA asks a blocking question, answer it on the Work Order page, unblock to clarifying, mark ready and approve again (ADR-0032). |
| A3 | Independent Reviewer | Review WO-0003's evidence and accept or reject it. | Decision by a non-author; the sealed episode lists its candidate lessons. |
| A4 | Requester, then Independent Reviewer | Mark WO-0004 and WO-0005 ready, approve, run them like A2, and decide them. They are held-out cases. | Both decided with recorded verifier runs. |
| A5 | A person who did not author the lesson | On the lesson page, evaluate a candidate lesson from WO-0003 on WO-0004/WO-0005, then verify it. | Gate: ≥1 admissible held-out case, ≥80% pass, zero regressions; verifier is not an author. |
| A6 | Requester, then Independent Reviewer | Mark WO-0006 ready ("Reject non-numeric discount percentages"), approve and run it with experience enabled. | The run's context packet, execution metadata and sealed episode `applied_experience` name the verified lesson's version and digest. Any outcome is an observation, not a causal claim. |

## B. Agent skill and capability transfer, live (C-2.1-01, C-4.1-02, M-8.3-01)

Estimated spend: one practice Work Order plus held-out cases, **about $2–12**; a transfer adds about $5–10.

1. Generate Academy briefs: `pnpm --filter @aeos/workflow-worker cli radar-scan` (public registries only, no credentials) — or use an existing fresh brief.
2. A manager assigns practice from the brief to the engineer (Academy page or `POST /api/v1/academy/briefs/{id}/practice_assignments`), marks it ready; **a different person** approves; run it supervised with the learner as Engineer; a person accepts it.
3. A person opens a candidate skill from the accepted practice (agent page → Verified skills → Human steps).
4. **A person who did not assign the practice, open the skill, or export/import its package** assesses it on held-out decided Work Orders the agent authored (for example WO-0003–WO-0006 once decided). **Accept when** ≥4 of 5 cases pass with zero regressions; a failure is kept as a negative result.
5. Optional transfer: export the verified skill, check compatibility and import it into another agent (agent page), then assess the recipient on work it authored after the import (≥5 cases; cross-technology recipients need ≥5 own-technology cases and 9 of 10).

## C. A second live provider (C-6.1-03, C-6.1-04, C-6.5-02)

Choose one; exact steps are in [PROVIDER_VERIFICATION.md](../PROVIDER_VERIFICATION.md).

- **HTTP planning (any of five):** set one worker-only key (`AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY`, `…_OPENAI_…`, `…_DEEPSEEK_…`, `…_KIMI_…` or `…_GEMINI_…`) with a provider-side spend limit, run `cli probe-backends --http-planning`, register it, create the AI connection (auth `api_key_env`, billing `metered_api`, a `structured_text` model), then run one supervised Work Order with `--backend <key>`. **Accept when** the BA and Architect runs record that backend, the resolved model and actual token usage. Spend: cents per planning call.
- **Codex CLI:** install it officially on the worker PATH in an environment whose reads are confined (ADR-0021), then `cli smoke-backend --backend codex-cli --supervised`.
- **Gemini CLI:** sign in interactively in your own terminal, then `cli smoke-backend --backend gemini-cli --supervised` (exit 41 means the login is still unusable headless).
- Antigravity has no documented headless CLI and stays `UNAVAILABLE`.

## D. Decisions only the owner can make

| Decision | Default if you do nothing |
|---|---|
| Accept ADR-0029 to ADR-0040 (all `Proposed`) | They stay proposed; the code follows them. |
| Unattended use of Claude Code (terms unverified) | Every run stays supervised. |
| Keep OpenTelemetry (new dependencies, ADR-0038) and whether to set `OTEL_*_EXPORTER` to a collector | Telemetry stays off. |
| Set company monthly budgets (FinOps page, enterprise admin) | No company budget: only Work Order budgets apply. |
| Reuse consent for production episodes before any capability export (ADR-0040) | Production lessons are withheld from exports. |
| Research: approve the $130 second-pilot cap, a pinned model and human task authors, then lock protocol v2 ([EXPERIMENT_PROTOCOL.md](../research/EXPERIMENT_PROTOCOL.md) §A.13) | No experiment runs; no research claim is made. |

## E. Optional real cross-company work (C-7.5-02, C-20.3-03)

Run one Work Order requested by one company and delivered by another, supervised. **Accept when** the trace shows both companies and the cost summary separates internal chargebacks (no producer exists yet; record what you observe).

## F. Deployment (when you are ready to host it)

Follow [runbooks/OPERATIONS.md](../runbooks/OPERATIONS.md) and [runbooks/WORKFLOW_WORKER_HOST.md](../runbooks/WORKFLOW_WORKER_HOST.md): deploy the Coolify stack (core, web, Temporal), create the first administrator, provision the worker token with `ENV_FILE=`, install the worker service on an operator host with the provider CLI logged in, and run the backup and restore drill once. Nothing has been deployed.

## G. Merge

Review draft PR #2, check GitHub Actions is green on its last commit, and merge only when you are satisfied. Agents never merge.
