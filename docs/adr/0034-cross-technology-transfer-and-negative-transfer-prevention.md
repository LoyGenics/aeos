# ADR-0034: Cross-technology capability transfer, compatibility gates and negative-transfer prevention

- Status: Proposed
- Date: 2026-12-01
- Deciders: Knowledge & Skills / Core API engineer (v5.1 workstream XFER); integration lead to accept
- Builds on: [ADR-0029](0029-agent-capability-profiles-and-transfer.md) and its QA2 amendment (skills, packages, transfers),
  [ADR-0031](0031-consequence-chains-and-lesson-expiry.md) §3 (attributed lesson outcomes),
  [ADR-0020](0020-evidence-gated-lesson-lifecycle.md) (lesson monitoring thresholds) · Keeps: ADR-0012/0018 (only people approve or verify)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- ADR-0029 recorded the environment *differences* between a package and the recipient's most recent
  production run, but "compatibility is recorded, not enforced" (ADR-0029, Known limitations). Any
  package could be imported into any recipient, and the recipient's assessment used the same
  acceptance (≥ 4/5 held-out cases, zero regressions) whatever the technology gap.
- Packages already carry what a compatibility check needs: `dependencies.runtimes` (runtime names
  and versions of the verified runs), `dependencies.tools`, `required_standards`
  (`standards_lock_digests`, `registry_refs`) and `compatibility.environments` (backend, model,
  tools, standards lock, domain per verified run).
- Registry standards, skills and golden paths name the technologies they apply to
  (`applies_when.technologies`, golden-path `technologies`); lesson versions do too
  (`applicability.technologies`, empty = any technology).
- After recognition, a regression only suspended a skill when someone recorded regression evidence
  on it (ADR-0029 §7), one at a time. ADR-0031 lesson outcomes (`helped`/`harmed`/
  `no_observable_effect`, never causal) were never related to capability transfers.
- `docs/research/LITERATURE_REVIEW.md` §2.4 and §5.5: negative transfer is a long-standing failure
  mode [Zhang2020NegTransfer]; naive cross-model memory transfer degraded performance because stored
  memories entangle task knowledge with model-specific bias [Chang2026MemCollab, preprint]; a
  negative-transfer rate must be reported per target. §5.2: binary pass/fail over few tasks has
  little power [Miller2024ErrorBars]. §5.5: per-item utility should be judged against a comparison,
  not in isolation [Han2026SWESkills, preprint]. The literature gives **no** numeric threshold for
  any of the rules below; the numbers are engineering judgment.
- The worker records `environment.runtimes` as the harness's own Node runtime
  (`packages/execution/src/pipeline.ts`, `runner.ts`, `claudeAgents.ts`), not the target
  repository's languages.

Engineering judgment: a transfer moves procedural knowledge whose value depends on the technology
it was verified on. Where the recipient works in another technology, only what is not tied to the
source technology should reach it, and its recognition must rest on more, and on its own, evidence.

## Decision

### 1. Deterministic compatibility evaluation

`Aeos::CapabilityGates.classify_compatibility(facts)` is a pure function over facts built by
`Capabilities::SkillFacts.compatibility_facts(document:, agent:, company:, reference:)` from records
only: the package document; the resolution of each required registry ref in this enterprise's
registry (found, retired, deprecated, current version, technologies); the recipient's newest 20
completed production runs in the recipient company (fingerprint and runtimes); and the standards
lock digests of the company's newest 50 completed production runs. Technology names are compared
by **family** (`rails → ruby`, `typescript`/`javascript`/`react`/`nodejs → node`, anything else is
its own family; a deliberately small table).

Each reason has a `code`, an `effect`, a subject and the values on both sides. The class is the
strongest effect: `informational → same_technology`, `adjacent → adjacent_technology`,
`cross → cross_technology`, `incompatible → incompatible`.

| Effect | Reasons |
|---|---|
| incompatible | `tools.none_available` (none of the package's tools appears in the recipient's recent runs); `required_standard.retired_here`; `required_standard.deprecated_here` |
| cross | `technology.not_used_by_recipient` (a package runtime family the recipient's recent work does not use); `package.technology_unknown`; `recipient.no_production_runs`; `recipient.technology_unknown`; `required_standard.unknown_here`; `required_standard.other_technology` (applies only to families the recipient does not use) |
| adjacent | `runtime.major_version_differs`; `tools.missing` (some); `backend.differs`; `model.differs` (cross-model risk, [Chang2026MemCollab]); `standards_lock.differs` / `standards_lock.unknown`; `required_standard.version_differs`; `skill.registry_version_differs` |
| informational | `runtime.version_differs` (same major); `domain.differs` |

Unknown technology on either side is `cross_technology`, never `same_technology` (fail closed).
The result (`rules_version: 1`) is merged with the ADR-0029 environment differences and stored on
the transfer (`compatibility`, and `compatibility_class` in its own constrained column). The class
and the compatibility document cannot change after import (model validation).

`POST /api/v1/capability_packages/compatibility` is a **dry run** of an import: same body, checks
(schema, digest, screen, origin, scope, quarantine, recipient count) and authority (a person with
manage rights on the recipient company and, across companies, on the source company:
`TransferPolicy#evaluate?`); it returns each recipient's evaluation and outcome
(`import_as_candidate`, `import_as_cross_technology_candidate`, `refused`, `skipped`) and writes
nothing.

### 2. Gates

- **Incompatible.** Import evaluates every eligible recipient before writing anything. An
  incompatible recipient of a unit or company import is skipped (`reason: incompatible`, with its
  `compatibility_reasons`); when every evaluated recipient is incompatible the import is refused
  with 422 `compatibility.incompatible` and the codes in `errors.compatibility_reasons`. Nothing is
  recorded.
- **Cross-technology** recipients are imported only as `candidate` (as every transfer). Their
  context withholds the package's technology-specific content: the source standards lock digests,
  registry refs not in force for the recipient's technology, runtimes of families it does not use,
  and lessons whose `applicability.technologies` name only such families. Lessons with no
  technology (general principles) and lessons that also name a recipient family are kept. The
  withheld items are JSON pointers in `compatibility.withheld`; `Capabilities::Transfers.recipient_context`
  is the only place core-api serves package content as transfer context
  (`GET /capability_transfers/{id}` → `lessons`, `recipient_context`). The stored package is unchanged.
- **Cross-technology acceptance** (`Aeos::CapabilityGates.acceptance_rule`): at least
  **5** held-out cases (refusal `assessment.cross_technology_too_few_cases`, nothing recorded), each
  authored run of each case recording runtimes whose families are all among the recipient's
  technologies at import (any recorded runtime when none was known)
  (`assessment.case_technology_mismatch`, nothing recorded), and at least **9/10** passing with
  zero regressions (a failure is recorded, rejects the transfer and records a negative transfer,
  as in ADR-0029). 5 equals the existing `proficient` case count so one case can never decide; 9/10
  allows at most one failure in ten. The assessment stores `acceptance_rule`
  (`standard | cross_technology`); a database CHECK requires a passed cross-technology assessment to
  satisfy both numbers. A package exported from a skill verified under it declares that acceptance.
- Transfers imported before this ADR have no class and are assessed under the cross-technology
  acceptance (fail closed). People still perform every import, assessment, verification and
  quarantine; the system never verifies.

### 3. Negative-transfer prevention after recognition

`Capabilities::TransferMonitor` runs in the transaction that records an outcome attributed to a
recognized, unquarantined transfer:

- **Attributed outcomes** (one per run, oldest first, runs started at or after the later of
  recognition and the skill's latest verification): outcome and regression evidence recorded on the
  recipient skill, and ADR-0031 lesson outcomes of the recipient's runs in the recipient company that
  pinned a lesson the transfer delivered (`pinned_digest` equals a non-withheld package lesson's
  `source_digest`); a run regressed when any record says so (`regressed`, or association `harmed`).
  The lesson-outcome endpoint calls the monitor inside its transaction.
- **Baseline**: the recipient's authored production episodes in the company recorded before the
  import (newest 20), regression rate = episodes with a regression / episodes; fewer than 3 is
  unknown and counts as 0.
- **Decision** (`negative_transfer_decision`, rational arithmetic, newest 20 outcomes): flag when at
  least 3 outcomes, at least 2 regressed, and the rate exceeds the baseline rate by more than 1/4.
  The 3-outcome minimum and the 1/4 rate mirror ADR-0020 lesson monitoring; comparing with the
  recipient's own baseline follows the literature's advice to judge an item against a comparison
  rather than in isolation [Han2026SWESkills] — here a before/after comparison, not a paired one.
- **When flagged**: a verified or operational recipient skill is **suspended** by the system actor
  `system:negative_transfer_monitor` (a privilege reduction); the transfer records
  `negative_transfer_detected_at` and `negative_transfer_finding` (outcomes with sources, baseline,
  thresholds, `causal: false`, the latest passing assessment id) and `regressed_at`; the skill gets
  a `transfer_regression_detected` event (append-only), a profile version, audit
  `capabilities.negative_transfer_detected` and outbox `capability_transfer.state_changed` with
  action `negative_transfer_detected`. `quarantine_recommended` is true until a person quarantines,
  rolls back or re-verifies the skill (a newer passing assessment starts a new window). A skill
  already suspended (e.g. by single regression evidence, ADR-0029 §7) keeps its status and gets the
  finding.

### 4. Contracts and UI

Migration `20261202200001`: `capability_transfers.compatibility_class` (CHECK, nullable for older
rows), `negative_transfer_detected_at` / `negative_transfer_finding` (CHECK: both or neither),
`capability_assessments.acceptance_rule` (CHECK, plus the cross-technology pass CHECK),
`agent_skill_events` type `transfer_regression_detected`. OpenAPI: the dry-run path; compatibility
class, reasons, technologies and withheld content; transfer `compatibility_class`,
`negative_transfer_*`, `quarantine_recommended`, `recipient_context`; assessment `acceptance_rule`;
skill `transfer` summary; skipped reason `incompatible`. Event `capability_transfer.state_changed`
gains action `negative_transfer_detected` and optional `compatibility_class`,
`quarantine_recommended` (additive). Manager-web: the agent's skills panel checks a package's
compatibility for that agent (dry run) and shows the class and reasons before the person imports,
and shows each transferred skill's compatibility class and quarantine recommendation.

## What is NOT claimed

- Nothing here is live verified: no real agent has received a package, been assessed or been
  flagged. Tests use fake runs, episodes and lesson outcomes.
- **The classification is only as good as recorded runtimes.** The worker records the harness's
  Node runtime for every run, so real runs today all look like `node`; every real transfer would be
  classified by tools, backend, model, standards and registry state, never by the repository's
  languages. Recording the repository's detected technologies is a worker change left for later.
- The family table, 5 cases, 9/10, 3 outcomes, 2 regressions, 1/4 margin and the 20-run windows are
  engineering judgment, not literature-derived values; none has been calibrated on real transfers.
- An attributed outcome is an association. There is no counterfactual run; a flagged transfer is
  "regressions co-occurred beyond the recipient's own earlier rate", never "the package caused them".
- Withholding applies to what core-api serves as transfer context. No runtime supplies package
  content to agents yet (ADR-0029), and `GET /capability_packages/{id}` still returns the full
  document to people (and principals) who may see the package.
- No generalization of a principle *across* technologies is performed: technology-agnostic lessons
  are passed through; nothing rewrites technology-specific content.
- Mentorship, career history, specialization and performance-based retirement (gap rows C-4.1-04,
  C-4.2-02) were not built: the v1.0 release freeze moved them out of this workstream.

## Alternatives considered

- **Recompute compatibility at assessment time.** The recipient's later runs would change the rule
  it is judged by; the evaluation at import is what the person saw and is recorded immutably.
- **Refuse cross-technology imports.** Would make transfer of general principles impossible and give
  no measurement of cross-technology transfer (H4). Withholding plus a stricter assessment measures it.
- **Treat unknown technology as same technology.** Would let missing metadata bypass the stricter
  gate; rejected (fail closed). Refusing unknown technology outright would block transfers to agents
  with no production history; rejected because the stricter assessment still protects.
- **Suspend on any regression after recognition.** Already done for regression evidence (ADR-0029);
  extending it to every attributed lesson outcome would penalize a recipient whose own work regressed
  as often before the transfer. The baseline comparison targets what the transfer changed.
- **Let the monitor quarantine.** Quarantine blocks the package for a whole company; it stays a
  person's decision (ADR-0029). The system only reduces privileges and recommends.
- **A separate findings table.** The append-only skill events already hold the history; the transfer
  keeps only the latest finding for display.

## Consequences

- An import can now be refused (`compatibility.incompatible`) and existing test scenarios that import
  into recipients without production history become cross-technology; such tests now give the
  recipient earlier production work first.
- Recipients without recorded production work are assessed under the stricter acceptance.
- `config.active_record.validate_migration_timestamps = false` in core-api: this workstream's assigned
  timestamp range lies beyond Rails' "now + 1 day" limit; the lead may drop the setting once the date
  has passed.

## Revisit when

- The worker records repository technologies (then classify by them and re-check the family table).
- Real transfers exist: measure negative-transfer rates per class and backend and recalibrate
  5 / 9/10 / 1/4 (LITERATURE_REVIEW §5.5).
- A runtime supplies package content to agents (then enforce `recipient_context` there).
- Packages are signed (registry refs of foreign environments can then be trusted).
