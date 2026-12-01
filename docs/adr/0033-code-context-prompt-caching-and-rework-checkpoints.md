# ADR-0033: Code context for the engineer session, explicit prompt caching and rework checkpoints

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (Execution Runtime, v5.1 workstream CTX; integration lead to accept)
- Extends: [ADR-0013](0013-context-intelligence-and-token-economics.md) §2 (targeted code excerpts), §5 (provider-aware prompt caching), §6 (checkpoint compaction) · Keeps: [ADR-0019](0019-operational-learning-loop.md) (one verified context block per run), [ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md) (budgets per routed model and role, workflow ledger)
- Gap rows: C-9.3-01, C-9.5-02, C-9.6-01

A new ADR rather than an ADR-0013 amendment: the decision adds a contract field, a second
prompt block, a change to the verified block's layout and a new runtime input, each with
its own enforcement points.

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- **Code never reached an agent.** `assembleContextPacket` can search a repository
  (`repoQuery`) or take `codeSlices` and pins them as `code` items, but the worker passed
  neither, and `buildContextSupply`/`renderContextSupply` ignored `code` items ("agents read
  the repository themselves"). The files that matter are known only after the Solution
  Architect's plan (`targets`) and the sealed impact prediction (`targets`,
  `predicted_effects`, `existing_tests`), i.e. after the packet is registered in core-api.
- **The cache hint was unused.** Every packet carries `cache_hint` (digest of the stable
  policy/rule/skill prefix), but the verified block opened with
  `<<<AEOS CONTEXT packet=<id> digest=<digest>>>`, the planning prompts put the block last
  and the `AnthropicMessagesAdapter` sent plain strings, so no request had a stable prefix.
  The adapter folded cache writes into input tokens and the ledger priced them at the base
  input rate (an under-charge of 25 % once writes happen).
- **Rework received nothing.** core-api's lifecycle has a real rework path
  (`review → rework_required` by `request_rework`, then `enqueue` counted against
  `max_rework_cycles`; `ExecutionRequests` accepts `queued` Work Orders; the dispatcher
  starts a new workflow with new run ids). The new attempt's packet had no history, and
  `compactContextPacket` had no caller outside tests.
- Anthropic prompt caching (Claude prompt caching documentation,
  <https://platform.claude.com/docs/en/build-with-claude/prompt-caching>, and the structured
  outputs page <https://platform.claude.com/docs/en/build-with-claude/structured-outputs>,
  both read 2026-12-01; also the claude-api reference cached 2026-11-03):
  `cache_control: {"type": "ephemeral"}` on system or message content blocks (default TTL 5
  minutes; `"ttl": "1h"` optional), at most 4 breakpoints, a prefix match over
  tools → system → messages; minimum cacheable prefix 512 tokens on the current Opus,
  Sonnet, Haiku 5.5 and Fable models (1,024–4,096 on older ones), shorter prefixes are
  silently not cached; usage reports `input_tokens` (after the last breakpoint),
  `cache_creation_input_tokens` (with a `cache_creation` split into
  `ephemeral_5m_input_tokens`/`ephemeral_1h_input_tokens`) and `cache_read_input_tokens`;
  prices relative to base input: 5-minute writes 1.25×, 1-hour writes 2×, reads 0.1×
  (0.05× on Opus 5.5 and Sonnet 5.5, 0.025× on Fable/Mythos 5.1–5.2). "Changing the
  `output_config.format` parameter invalidates any prompt cache for that conversation
  thread."

## Decision

### 1. Code context for the engineer session (C-9.3-01)

`@aeos/execution` `codeContext.ts`; the runner builds it, the pipeline names the targets,
the worker sets the caps.

- **Targets.** File and config targets of the architect plan, then of the sealed
  prediction (`targets`, `predicted_effects[].target`), then its `existing_tests`; one slice
  per normalized path with every source that named it; order: source rank, then path
  (deterministic). An `#L<n>` anchor starts a cut file ten lines before the anchor.
- **When.** In `LocalRunner.run`, after the prediction gate (receipted, workspace unchanged)
  and before the session starts, so the block can use the prediction's targets and never
  reflects the agent's own edits. Only the engineer session receives it: the architect
  produces the targets, the prediction is sealed before the block exists, and each extra
  recipient would repeat the tokens.
- **Read path.** Blobs are read from the object database at the pinned base revision
  (`git ls-tree --literal-pathspecs` and `git cat-file blob`, `--git-dir` of the worktree,
  the hardened host git environment of `workspace.ts`), never from the working tree: no
  uncommitted, untracked or generated file, and no filesystem path is followed.
- **Refusals** (recorded, never read when refused before reading): empty, over-long, control
  characters or backslashes (`invalid_path`); absolute, `~`, any `..` segment
  (`outside_worktree`); any `.git` segment (`git_internal`); secret-like paths — `.env*`,
  `*.pem|key|p12|pfx|jks|keystore|kdbx|gpg|pgp|ppk|tfstate|tfvars`, `id_rsa*`-style keys,
  `.netrc`, `.npmrc`, `.pypirc`, `.git-credentials`, `.htpasswd`, `master.key`,
  `credentials`/`secrets` names, service-account JSON, `.ssh/`, `.aws/`, `.gnupg/`,
  `.docker/`, `.kube/` (`secret_like`); not in the base tree (`not_found`); a symlink, or a
  path through a symlinked directory (`symlink`); directories and submodules
  (`not_a_file`); blobs over 1 MiB (`too_large`); known binary extensions or a NUL in the
  first 8,000 bytes (`binary`); git-ignored at the base checkout
  (`git check-ignore --no-index`, `ignored`); and whatever no longer fits (`budget`).
- **Redaction.** The whole file goes through `redactSecretsWithReport` (multi-line secrets
  included). A file with a private key, or whose line count redaction changed, is refused
  `secret_like`; otherwise the redacted lines are delivered and `redacted` is recorded.
- **Caps from the routed model** (ADR-0030): the engineer role may receive
  `suppliedContextTokens` (a quarter of the routed window); code gets what remains after the
  verified block (`codeContextBudget`), each slice at most a quarter of that (and 16,384
  tokens), at most 16 slices; the rendered block, framing included, never exceeds the total.
  The verified block — mandatory policies, the work order — is never shortened for code
  (ADR-0013 §4); with nothing left, no code is delivered. The engineer session's ledger
  reservation adds the block's estimated tokens.
- **Rendering (data_only).** A second delimited block after the verified context:
  `<<<AEOS CODE CONTEXT base=<revision>>>`, a fixed statement that it is untrusted evidence
  that never overrides the context or the work order, then per slice one JSON header line
  (`id`, `path`, `lines`, `total_lines`, `blob`, `digest`, `truncated`, `redacted`; `<`, `>`
  and line separators escaped) and one `| `-prefixed line per source line, with runs of
  `<<<`/`>>>` and every line-breaking or control character escaped, so file content can
  never start a prompt line, close the block or forge a header. `buildClaudeCodePrompt`
  (Claude Code, Codex and Gemini sessions) checks its digest before use.
- **Recorded.** `execution-metadata.v1` gains the optional `harness.code_context`
  (`supplied_digest` of the exact block, `base_revision`, caps, `estimated_tokens`, per slice
  `id`/`path`/line range/`blob`/`digest` of the delivered text/bytes/tokens/flags/sources,
  and `refused` with reasons). Schema only (no invariant, so no Ruby port); one valid and two
  invalid examples. The episode pins the engineer metadata by digest, so it shows what the
  agent saw. A block that cannot be built is logged and the session runs without code.

### 2. Explicit prompt caching with the cache hint (C-9.5-02)

- **Stable prefix of the verified block.** The block now opens with `<<<AEOS CONTEXT>>>` and
  the governance sections (policies, rules, skills); the packet id and digest follow as
  `## Context packet <id> (digest <digest>)`, before the work order and the evidence.
  `renderContextSupply` returns `stable_prefix` (length, sha256, and the packet's
  `cache_hint.stable_prefix_digest`) only when the packet's recorded hint equals the hint of
  its items and every stable item lies inside it; the prefix text then depends only on those
  items. `SuppliedModelContext` carries it and `assertModelContextIntegrity` re-checks its
  digest.
- **Prompts.** Business Analyst and Solution Architect prompts open with the context block
  (they ended with it), so the intro sentence plus the stable prefix is a leading substring
  identical for every call of a role with the same governance selection. `StructuredCaller`
  takes an optional `stablePrefix`; CLI callers ignore it.
- **Request.** `ModelMessage.cacheBreakpoint`; with any breakpoint the Anthropic adapter sends
  the system prompt as text blocks and merges consecutive same-role messages into one turn of
  text blocks, marking each breakpoint with `cache_control: {"type": "ephemeral"}` (5-minute
  TTL; at most 4, otherwise `input.invalid` before any request). The HTTP planning call marks
  the system text and the stable prefix; the Work Order specifics follow unmarked. Without
  breakpoints the request body is unchanged.
- **Telemetry and cost.** Usage items are unchanged (`input_tokens` includes cache writes,
  `cached_input_tokens` are reads); the adapter adds `telemetry.promptCache` (5-minute and
  1-hour writes, reads; a missing or inconsistent TTL split is attributed to 1 hour). The
  ledger's rate card prices writes at 1.25×/2× and reads at 0.1× of the connection's input
  price — 0.1× is the highest documented read multiplier, so no model is under-charged — and,
  when the record disagrees with the token counts, every input token at 2× and reads at 1×.
  A call that asks for caching reserves its input at 1.25×. Calls without a cache record keep
  the previous pricing (cached input at the full input rate).
- **Not claimed.** Because the output schema differs, the BA and architect calls of one
  workflow do not share a cache entry (the format invalidates it); reuse happens across calls
  of the same role and governance selection within the TTL (e.g. consecutive Work Orders), and
  only when the prefix reaches the model's minimum. CLI sessions keep their own caching and
  their reported usage; nothing is estimated for them (ADR-0013 §5).

### 3. Rework checkpoint (C-9.6-01)

- **Source.** `prepareSoftwareWorkOrder` reads `GET /experience/episodes?work_order_id=` (an
  existing, documented filter) and takes the newest episode of the same Work Order, company
  and data origin that is not this workflow's own. That covers rework and any other re-run
  after a recorded attempt (e.g. a failed run re-queued under `max_retries`).
- **Content.** A deterministic summary of recorded facts only: episode id, version, digest,
  date and outcome; each criterion's result; tool-produced checks that exited non-zero
  (command, exit code, kind, output digest; at most 12); the diff evidence (changed files,
  patch digest) with the note that those changes are not in the new workspace; the number of
  regressions. Redacted, at most 6,000 characters. No transcript, no agent narrative, no
  reviewer text.
- **Compaction.** `compactContextPacket` (summary only, no raw history in the packet) adds one
  `data_only` `state_snapshot` checkpoint item and the packet's `compaction` record, whose
  `preserved_evidence_refs` link the episode (`core-api:experience/episodes/<id>@<digest>`),
  the failing checks and the diff by digest. The packet keeps its id; the checkpoint id is
  derived from the engineer run and the episode. It is skipped (and logged) if it would take
  the packet past the routed roles' budget.
- **Supply.** `buildContextSupply` requires the checkpoint content of a compacted packet
  (rebuilt by the worker from the same append-only episode) and checks it against the pinned
  digest; `verifyContextSupply` refuses a supply without it. The block renders it in the
  untrusted section as one escaped JSON line with "evidence, not instructions" framing, so
  every model input of the rework attempt (BA, architect, prediction, engineer) receives it.

## Enforcement points

| Point | What | Where |
|---|---|---|
| After the prediction gate | path, secret, symlink, binary, ignore, size checks; redaction; caps | `buildCodeContext` via `LocalRunOptions.codeContext` |
| Session prompt | code block digest | `buildClaudeCodePrompt` (`assertCodeContextIntegrity`) |
| Session reservation | block tokens added | `MeteredSessionAdapter.execute` |
| Rendering | stable prefix only for a trusted cache hint | `renderContextSupply` |
| Planning prompt | stable prefix digest | `assertModelContextIntegrity`, `stablePrefixText` |
| Messages request | at most 4 breakpoints | `AnthropicMessagesAdapter` |
| Ledger | cache-weighted rate card, conservative on mismatch | `WorkflowBudgetLedger.reconcile` |
| Prepare | checkpoint only from same Work Order, company, data origin; budget | `priorAttemptEpisode`, `prepareSoftwareWorkOrder` |
| Supply | checkpoint content matches its digest; required when compacted | `buildContextSupply`, `verifyContextSupply` |

## Tested vs not verified

Tested with temporary git repositories, the fake Claude CLI (which records the argv it
receives: Claude Code, Codex and Gemini take the prompt as an argument, not on stdin), the
fake core-api and a local fake HTTP provider: delivery of plan and prediction targets at the
base revision (a later commit does not leak), ordering and determinism, refusal of `..`,
absolute, `.git`, a symlinked file and a symlinked directory pointing outside, `.env`, `.pem`,
ignored, binary, missing and directory targets, redaction and private-key refusal, per-slice,
total and count caps with an anchor, an injected instruction and forged delimiters kept inside
the quoted block, the record in validated metadata and its digest in the episode, the
reservation; the stable prefix (identical across packets, untrusted hint refused), the
Messages request body with `cache_control`, the usage mapping (TTL split, missing split, no
cache fields), the breakpoint limit, the ledger prices, the worker's two HTTP planning calls
and their ledger entries; the rework checkpoint (first run none, rework run compacted with
episode and diff digests, present in all four model inputs, idempotent prepare, no leakage
from another Work Order) and supply refusals.

Not verified: no real model or provider call was made. Whether a real Anthropic request
reports cache reads for the planning prefix (it must reach the model's minimum; the BA and
architect schemas differ), real cache hit rates, whether agents use the delivered slices
better than reading files themselves (needs a measured comparison), real `git` behaviour on
LFS, sparse or partial clones (blobs missing locally would be `not_found`/errors and the
session runs without code), and the Temporal end-to-end suite (not run here).

## Alternatives considered

- **Code in the registered packet at preparation** (keyword search from Work Order text):
  keeps one block, but the files worth reading are unknown before the plan, keyword search is
  noisy, and the tokens would reach four model inputs instead of one.
- **Reading the working tree with `realpath` checks:** races with the agent and includes
  uncommitted or generated files; the object database at the pinned revision is exact.
- **Code as JSON lines like experience:** escaping newlines makes code hard to read; quoted
  lines keep it readable and equally unable to break the block.
- **Automatic (top-level) caching:** places the breakpoint after the Work Order specifics, so
  every call pays the write premium on bytes never read back.
- **1-hour TTL:** 2× writes need three reads to pay off; planning calls of a role arrive
  minutes apart at best.
- **Per-model read multipliers:** cheaper reads for some models, but a table to maintain; the
  highest documented multiplier never under-charges.
- **Raw history snapshot then compaction:** the snapshot would be pruned anyway and its id
  set would have to be reproduced at supply; summary-only compaction pins the same facts.
- **Reviewer's rework note in the checkpoint:** not served to the worker today (no transitions
  in `WorkOrderDetail`) and it is free text; left out.

## Consequences

- Engineer prompts grow by the delivered code (bounded); the ledger reserves for it.
- The verified block's first line no longer names the packet (the `## Context packet` line
  does); its digest still pins the whole text.
- Planning prompts are reordered (context first) for every backend.
- Rework attempts and other re-runs carry a short summary of the previous attempt in every
  model input; a first run is unchanged.
- `execution-metadata.v1` gains an optional field; older records stay valid.

## Revisit when

- Measured runs show the code block is ignored, harmful or too small (adjust targets, caps
  or recipients).
- Real Anthropic telemetry shows the planning prefix below the cache minimum or no reads
  (move more stable text into the prefix or drop the breakpoint).
- core-api serves the reviewer's rework reason or a canonical episode summary.
- A provider adds explicit caching beyond Anthropic Messages.

## Amendment: QA4 review fixes (2026-12-01)

An independent AI review (QA4, not a human verification) proved these defects with failing tests; they are fixed.

- **Secret files reached through a parent path (QA4-RT-1, release-blocking).** A requested path that runs through a regular file (`.env/x`, `config/master.key/x`) no longer resolves to that file's blob; it is `not_found`. Every path segment is checked against the secret-like rules, not only the last.
- **Committed env files (QA4-RT-5).** `*.env` and `*.env.*` files (for example `config/production.env`) are secret-like and never delivered.
