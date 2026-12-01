# ADR-0028: Security advisories, relevance assessment and the AI Academy

- Status: Accepted (implemented, merged to main and covered by bin/check on 2026-11-29; merged after QA1, not yet independently reviewed)
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W11; integration lead to accept)
- Implements: Constitution v3.0 §13.1 (AI Academy), §13.2 (security vulnerabilities; relevance, risk, expected value, adoption and maintenance cost), §18.4 (Technology Radar page) · Extends: [ADR-0023](0023-scheduled-operations-and-technology-radar.md) (radar) · Keeps: [ADR-0012](0012-continual-experiential-intelligence.md) (experience is evidence, not instructions), [ADR-0019](0019-operational-learning-loop.md) (only verified lessons reach agents), [ADR-0020](0020-evidence-gated-lesson-lifecycle.md) (lesson gates)

## Context

Verified facts (this worktree, 2026-11-29):
- ADR-0023's radar covers version freshness, deprecation and maintenance only; its
  "Revisit when" names security advisory feeds and relevance/expected value as missing.
- `POST https://api.osv.dev/v1/query` answers without authentication with full OSV
  records for one package version (checked live): `id`, `aliases`, `summary`,
  `published`/`modified`/`withdrawn`, `severity` (CVSS vector strings, v3 and v4),
  `database_specific.severity` (GitHub's reviewed label), `affected[].ranges`
  (`SEMVER` for npm, `ECOSYSTEM` for RubyGems, as introduced/fixed/last_affected
  events) and, for RubyGems, explicit `affected[].versions` lists. Only the queried
  version's advisories are returned. The GitHub advisory REST API needs no token for
  reading but shares the 60 requests/hour unauthenticated limit the radar already
  spends on releases, so it was not added.
- npm packuments carry per-version `engines.node` and `type`; the RubyGems versions
  API carries `ruby_version`; GitHub releases carry `body` and `html_url`.
- This repository pins exact npm versions; `pnpm-lock.yaml` (lockfile v9, two YAML
  documents) lists the resolved version per importer. No YAML parser is a worker
  dependency.
- The standards registry snapshot gives every standard an `owner` role and an
  `applies_when` with `technologies` and `task_types`.
- `Evolution::CapabilityGapDetector` (W7) reports capability gaps with owning units.
- No AI Academy code existed (C-13.1-01 `NOT_STARTED`).

## Decision

1. **Advisory source kind `osv_advisories`** (canonical host `api.osv.dev`, HTTPS
   only, authorized by a person like every radar source, enforced by core-api and the
   worker). When a company has one, the worker queries it once per npm and RubyGems
   dependency *version in use*: the `pnpm-lock.yaml` versions of the dependency
   (new `locked_versions`), else the radar's `current_version`. Each answer is an
   `advisory_check` in the scan document (new optional array of
   `aeos.technology-radar-scan/v1`): request and response SHA-256, URL, retrieval
   time, status and every advisory reduced to recorded facts (ids, aliases, summary,
   dates, database label, CVSS vectors, flattened affected intervals, fixed
   versions, whether the version is in the source's explicit list, references).
   An empty answer is a recorded "no known advisories"; a failed or paginated
   answer is an error with `check: advisory`, and the entry's `advisory_check` stays
   `null` ("not checked"). GitHub-tracked toolchains are not covered by OSV and are
   reported as not checked.
2. **core-api verifies and derives** (`TechnologyRadar::AdvisoryEvaluation`): a
   check must name a declared dependency at a version it uses, an active advisory
   source serving that ecosystem, a URL under the source and a time inside the scan.
   Severity is the database's own label (GitHub `MODERATE`/"medium" read as
   moderate), else the rating of the CVSS v3.x base score computed from the vector
   (`TechnologyRadar::Cvss3`, FIRST spec incl. Roundup), else `unknown`; CVSS v4 is
   not scored. Whether the advisory affects the version is re-checked from the
   recorded intervals (SemVer precedence for npm, `Gem::Version` for RubyGems) or the
   explicit list: `in_range`, `listed`, `not_confirmed` or `withdrawn`.
3. **Advisories drive the ring.** A confirmed, non-withdrawn advisory puts the
   entry on **hold** before any other rule, with a rationale naming the advisories,
   the most severe one and the highest of each advisory's smallest recorded fixed
   version above the version in use. Advisories the source reported but the ranges
   do not confirm make the entry **assess**. Rings use only the scan's own evidence;
   advisories of a dependency whose check failed stay current (not resolved) until a
   successful re-check or the 30-day retention. Advisories are stored in
   `radar_advisories` (tenant-scoped, composite foreign keys) and retired as
   `superseded`, `resolved` (a successful re-check no longer returns it),
   `dependency_removed` or `stale`, never deleted.
4. **Transparent assessment** (`TechnologyRadar::Assessment`,
   `aeos.radar-assessment/v1`) on every new entry, with every input and point stored
   and shown: relevance = 100 × Σpoints / Σmax over *measured* factors — manifests
   using it (6 per manifest, max 30), source files importing it (npm; 1 per file,
   max 20; not measured for gems and toolchains), scope (runtime 30, package-manager
   pin 20, development/test only 10; gems from their Gemfile groups) and governance
   (5 per active standard naming the technology, max 20); urgency = the strongest
   signal (advisory critical 100, high 85, moderate/unknown 65, low 40, deprecated or
   unpublished 70, unmaintained 50, newer major 40, unconfirmed advisory 35, minor 15,
   patch 10); expected value = relevance × urgency / 100; upgrade effort from major
   versions behind, upgrade markers in the fetched metadata (`engines.node` or module
   type changes, required Ruby changes, release notes mentioning "breaking"),
   replacement need and breadth of use. Nothing is estimated by a model.
5. **AI Academy** (`Academy::`; table `academy_briefs`). `Academy::BriefBuilder`
   builds, per company, one `aeos.academy-brief/v1` document per topic from verified
   inputs only — `advisory:<id>` (confirmed advisories), `upgrade:<eco>:<name>:<major>`,
   `deprecation:…`, `unmaintained:…` (radar entries) and `lesson:<key>` (production
   lessons at verified, promoted or monitored, L1+, never `synthetic_fixture`). Text
   comes from fixed templates; untrusted text (advisory summaries, deprecation
   messages, lesson mechanisms) is quoted on one line as data; study items are
   questions, never directives. Every key fact points at a source with its digest.
   `authority` is always `data_only` (schema `const` and a database check). Targets
   are derived from recorded facts only: owners of active standards naming the
   technology or applying to the task type (`security_fix`, `dependency_update`) on
   that technology, and lesson applicability capabilities.
   **Deduplication**: one current brief per topic and company (partial unique index),
   so several repositories or packages share one brief; an identical document is
   left alone (`unchanged`), the same content over newer evidence appends a version
   (`refreshed`), changed content appends a version (`superseded`); topics whose
   inputs disappeared retire (`source_retired`), and briefs past 30 days without
   refresh retire (`stale`). Briefs are fresh while their newest evidence is at most
   7 days old; lesson briefs while the lesson stays retrievable. Builds run after
   every recorded scan (after commit; a build failure is logged and never loses the
   scan) and on `POST /academy/briefs/build` by people or services with manage
   rights; AI principals never build. Every build records `academy.briefs_built`.
6. **Study queues** (`GET /academy/study_queues`) are derived on read, per role held
   by active agents in visible companies: a brief is queued when it targets the role
   (or a capability owned by a unit where the role sits), when it covers a capability
   gap owned by such a unit, and is marked as a recent change when built within the
   freshness window. Gaps no brief covers are listed once as `research_needed`.
7. **Briefs never reach agents directly.** The learning loop keeps retrieving only
   verified lessons through the ADR-0019/0020 rules; a brief can influence agents
   only after a person turns it into a lesson that passes the evidence gates.
8. **Optional LLM summaries are not implemented.** If added, they must be behind an
   explicit operator flag, stored apart from the deterministic document (never part
   of its digest) and labelled unverified.
9. **Manager UI**: the Technology Radar page shows each entry's advisories (or "not
   checked"), the assessment with every component, and an advisories table; a new
   "AI Academy" page (`/academy`) lists briefs with freshness, sources, targets and
   priority basis, the study queues and research needs, and a rebuild control.

## Amendment (2026-12-01): supervised practice assignments

A person with company manage rights can take a fresh brief and assign a practice
objective, acceptance criteria and explicit USD, token and wall-clock limits to an
active agent staffed in that company. The Academy writes an append-only record linking
the exact brief row and learner to a draft Work Order created through Work Management.
The creation audit includes the brief version and digest. An idempotency key scoped
to the brief supports safe replay of the same request and rejects changed content.
The Academy list reflects Work Order state. Brief text remains `data_only`. A person's
explicit objective and criteria become the Work Order instructions.

The Work Order follows ordinary human readiness, approval, dispatch and review. The
managed execution request and worker preparation both require the assigned learner as
engineer. Worker preparation checks current staffing through the Work Order detail, so
the same rule applies to a direct Temporal start from the operator CLI. The operator
selects an isolated practice repository. Actual limits are those enforced by the chosen
Work Order backend, including its existing engineer-session budget limits.

The binding and draft lifecycle are covered by API and worker tests. Work Order
acceptance alone does not record a capability assessment. Dedicated held-out practice,
evidence-backed proficiency, promotion and ongoing capability monitoring remain open.

## Alternatives considered

- **OSV `querybatch`**: one request for all packages, but it returns only ids and
  needs a second fetch per advisory; per-version `query` keeps one request ↔ one
  digest and was fast enough (47 queries live).
- **GitHub advisory REST API**: unauthenticated, but shares the 60/hour budget used
  for toolchain releases; OSV already includes the GitHub-reviewed records.
- **Trusting the source's version match**: OSV's matching is not visible in the
  record; re-checking from recorded ranges makes "affects" reproducible and exposes
  unconfirmable reports as `assess` instead of silently holding or ignoring them.
- **A YAML dependency for pnpm-lock.yaml**: a 40-line parser of the `importers:`
  sections suffices and avoids a new worker dependency.
- **Model-written briefs**: not reproducible from stored evidence and could
  fabricate; deterministic templates over recorded fields were chosen.
- **Persisted study queues**: would go stale against gaps and briefs; computing
  them on read keeps them consistent at current volumes.

## Consequences

- Live acceptance (2026-11-29, throwaway database `aeos_core_w11_live`, worker CLI
  against registry.npmjs.org, rubygems.org, api.github.com and api.osv.dev):
  repository `aeos` — 50 dependencies, 50 entries, 0 errors, 47 advisory checks
  (35 npm, 12 RubyGems; 3 GitHub toolchains not covered), 0 advisories; rings adopt
  47, trial 2 (`typescript` 6.0.3 → 7.0.2, effort high: major jump, engines.node and
  module type changes; `ruby/ruby` 3.4.13 → 4.0.10), hold 1 (`ajv-formats`,
  unmaintained). A labelled fixture repository pinning old versions (lodash 4.17.20,
  minimist 1.2.5, rack 2.2.3) returned 40 real advisories (critical 2, high 17,
  moderate 15, low 6; all `in_range`) and put those three on hold. Briefs: 44
  (40 security advisories, 3 major upgrades — `typescript` shared by both
  repositories in one brief —, 1 unmaintained); a manual rebuild wrote nothing
  (44 unchanged) and a rescan of `aeos` refreshed its 3 briefs.
- The radar's GitHub toolchains get no advisory coverage; relevance treats gems'
  importing files as "not measured", which the score excludes rather than zeroes.
- Study queues are only as rich as the targets the registry and lessons record; in
  the seeded organization few standard owners are staffed in the software company.

## Revisit when

- An advisory source for runtimes/toolchains (e.g. Node.js, Ruby security feeds) is
  authorized, or GitHub advisories with a token.
- Monorepos with many distinct locked versions make per-version queries slow
  (switch to `querybatch` plus cached advisory records).
- Study queues need persistence (assignment, completion, learning cost per §13.3).
- An operator asks for model summaries (decision 8).
