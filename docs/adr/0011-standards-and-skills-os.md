# ADR-0011: Standards & Skills OS

- Status: Accepted
- Date: 2026-11-22

## Context
Agents must never start from empty or unstructured instructions (master prompt
§5). Policies, rules, skills and golden paths need one canonical, versioned
source with provenance, a resolver that selects only what is relevant to a task,
and a compiler that emits the instruction files each coding agent actually
reads. Important requirements must be enforced by checks, not only by text.

### Verified facts (checked 2026-11-22 against primary sources)
| Fact | Source |
|---|---|
| Claude Code loads `./CLAUDE.md` (or `./.claude/CLAUDE.md`) and supports `@path` imports (max depth 4) | https://code.claude.com/docs/en/memory |
| Claude Code reads `AGENTS.md` natively **only when no CLAUDE.md exists** on the path; the documented sharing pattern is a CLAUDE.md containing `@AGENTS.md` | https://code.claude.com/docs/en/memory |
| CLAUDE.md target: under 200 lines | https://code.claude.com/docs/en/memory |
| Claude Code project skills: `.claude/skills/<name>/SKILL.md`; follows the Agent Skills standard; keep SKILL.md under 500 lines | https://code.claude.com/docs/en/skills |
| Agent Skills `name`: 1–64 chars `[a-z0-9-]`, no leading/trailing/double hyphen, equals the directory name; `description`: required, ≤1024 chars | https://agentskills.io/specification |
| Anthropic platforms additionally forbid XML tags and the words "anthropic"/"claude" in `name` | https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview |
| Codex reads `AGENTS.md` from the repo root down to the working directory, no documented `@` imports, combined limit `project_doc_max_bytes` = 32 KiB | https://learn.chatgpt.com/docs/agent-configuration/agents-md, `codex-rs/config/defaults.toml` |
| Codex repo skills live in `.agents/skills/<name>/SKILL.md` (`name` + `description` required) | https://learn.chatgpt.com/docs/build-skills |

Unverified (treated as unsupported): `@` imports in Codex, Claude Code following
symlinked skill directories, Codex description length limits.

## Decision

### Flow
```
governance/standards/registry.v1.yaml   (policies + rules)
skills/<key>/{skill.yaml, SKILL.md, references/, evals/}
governance/golden-paths/<key>/{golden-path.yaml, templates/}
        │  loaded + validated by @aeos/standards (packages/standards)
        ▼
governance/registry.snapshot.json        (committed; drift-checked)
        │  bin/rails aeos:standards:import
        ▼
core-api Standards context               (immutable versions, read API)
```
- **Authored source is the repository**, reviewed through pull requests. Every
  file has a JSON Schema in `packages/contracts/schemas/governance/`
  (`standards-registry.v1`, `skill.v1`, `golden-path.v1`, `standards-lock.v1`,
  `registry-snapshot.v1`).
- **`@aeos/standards`** (TypeScript, run directly by Node 26 type stripping — no
  build step) is the single implementation of: registry loader (schema +
  cross-checks: skill frontmatter must equal the manifest, referenced files
  exist, golden paths reference known standards), repository detection
  (offline, from lockfiles/manifests), the **Standards Resolver**, the
  **Standards Compiler**, the golden-path runner, deterministic skill
  evaluators and a CLI.
- **Snapshot**: `registry.snapshot.json` carries every item with a content
  digest and an overall digest (sha256 over canonical JSON). CI fails when it is
  stale (`check:snapshot` / unit test).
- **Control plane**: `Standards::RegistryImporter` re-validates every item
  against its schema, recomputes all digests in Ruby (`Aeos::CanonicalJson`,
  byte-identical to the TypeScript implementation — both tested against
  `packages/contracts/test-vectors/canonical-json.json`), and records immutable
  `registry_item_versions`. A content change **without a version bump is
  rejected**, a **downgrade is rejected**, items missing from a snapshot are
  **retired** (never deleted). Imports are idempotent and audited, and publish
  `standards.registry_imported`.

### Vocabulary
- **policy** — mandatory whenever it applies; task constraints cannot exclude it.
- **rule** — convention for a context; may be excluded with a recorded reason.
- **enforced** — an automated check runs in CI wherever the standard applies in
  AEOS-managed repositories (schema-enforced: `enforced` requires ≥1 check with
  `runs_in_ci: true`). **documented** — guidance only. **proposed** — not yet
  adopted; the resolver includes it only when explicitly requested.
- **Skill status** — `candidate` until real agent outputs have been evaluated;
  `verified` requires at least one passing evidence record (schema-enforced).
  Evaluation `cases` test the evaluator itself; `evidence` records real runs.
- **Skill trust** — `internal`, `external_reviewed`, `external_untrusted`.
  Untrusted skills must stay `candidate` and are never compiled into a workspace.

### Resolver semantics
AND across `applies_when` dimensions, OR within one; omitted dimension matches
all. Unknown technology versions match conservatively and say so. Unspecified
task types / role mean "repository-wide instructions". Dependencies are pulled
in transitively. Every inclusion and exclusion carries a reason.

### Compiler output (verified layout above)
- `AGENTS.md` — self-contained; only the block between
  `<!-- aeos:standards:begin -->` and `<!-- aeos:standards:end -->` is generated,
  hand-written content is preserved. Compilation fails above 32 KiB and warns
  above 200 lines.
- `CLAUDE.md` — `@AGENTS.md`, created only if absent; a custom CLAUDE.md is never
  overwritten (warning if it lacks the import).
- Skills copied to `.claude/skills/<key>/` **and** `.agents/skills/<key>/`
  (SKILL.md with only `name` + `description` frontmatter, plus declared
  resources; evaluation inputs are not shipped).
- `.aeos/standards.lock.json` — registry version/digest, golden path, context,
  selected/excluded standards with reasons, skills, output hashes; no
  timestamps, so recompiling is deterministic and drift is detectable
  (`compile --check`).

### Golden paths
A golden path is the official generator with pinned version and flags, an
overlay template, and a `compile_standards` step; its `verification` commands
define "functional". Commands run without a shell; variables must match
anchored regexes before substitution; commands may set extra env (e.g.
`RAILS_ENV=test`). First path: `rails-api-postgresql` (`rails _8.1.4.1_ new
--api --database=postgresql …` + README/health-test overlay), verified by
RuboCop, Zeitwerk, Brakeman, bundler-audit, `db:prepare`, Minitest and a
drift check.

### Initial content (registry 0.2.0)
25 standards (policies: secrets, evidence before completion, independent review
for high risk, untrusted content; rules for Rails, TypeScript/React, Python,
Rust, API contracts, data integrity, telemetry), 2 skills
(`requirements-analysis`, `independent-verification`, each with 5 evaluation
cases and output schemas `work/requirements-analysis.v1`,
`work/verification-report.v1`), 1 golden path. Research on 2026-11-22 shaped
the guidance: Rails 8 strong parameters use `params.expect`; TypeScript 6
defaults `types` to `[]`; Ruff 0.16 replaced the default rule set (pin
`lint.select`); OpenTelemetry GenAI conventions moved to their own repo and are
in Development. Brakeman and bundler-audit sources are still marked
`reviewed: false`.

## Alternatives considered
- **Resolver/compiler in Ruby inside core-api**: the runner that prepares
  workspaces (Milestone 4) is TypeScript; one implementation avoids drift. The
  control plane pins the registry digest instead of re-resolving.
- **Registry authored in the database (admin UI)**: loses code review, diffs and
  history in git; promotion workflows can still be added on top of the imported
  versions.
- **Static Rails app template / Rails application templates**: a frozen copy of
  `rails new` output drifts from upstream; the pinned generator plus a small
  overlay stays current and is verified end to end.
- **Emitting AGENTS.override.md / CLAUDE.local.md / symlinks**: not read by both
  tools or personal by design; symlinks are discouraged for Windows users.

## Consequences
- Editing a standard requires bumping its version and regenerating the snapshot
  (`pnpm --filter @aeos/standards snapshot`); CI catches forgotten snapshots,
  the importer catches forgotten version bumps.
- Golden paths are only as good as their verification commands; the e2e test
  must run in CI before a path is marked `verified`.
- Skills cannot become `verified` until Milestone 4 produces real agent outputs
  to evaluate.

## Revisit when
Claude Code or Codex change instruction/skill discovery; AGENTS.md grows past
~200 lines for common stacks (split into nested files or path-scoped rules);
a second consumer needs the resolver outside Node; registry size makes a single
snapshot file unwieldy.

## Amendment (2026-12-01): compiled into agent worktrees, evaluated on real outputs ([ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md))

- The workflow worker compiles the standards lock, the `AGENTS.md` block, `CLAUDE.md` (when
  absent) and selected registry skills into every engineer worktree, only after the local
  registry matched the digest core-api registered for the run and the selection matched the run's
  context packet. Stale-skill removal is not applied there (pinning never deletes repository
  files). Pinned files are excluded from the agent's diff; any change to them fails the run
  (`standards.pin_tampered`). The digests are recorded in `harness.standards_pin`.
- The deterministic evaluators now also grade the real BA analysis, sealed impact prediction and
  QA report of each run (`skill_evaluations`, advisory). These records are evidence for
  promotion; `evidence` in `skill.yaml` is still added by people through review.
