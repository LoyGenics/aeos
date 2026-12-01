# ADR-0030: Workflow budgets, standards pinning, skill evidence and context limits at runtime

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (Execution Runtime, v5 W5 + W6)
- Extends: [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) (budgets beyond the engineer session) · [ADR-0013](0013-context-intelligence-and-token-economics.md) §4 (budgets per model and role) · [ADR-0011](0011-standards-and-skills-os.md) (compiler output in agent worktrees, evaluators on real outputs) · [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) / [ADR-0022](0022-universal-ai-integration-gateway.md) (worker, routing) · Keeps: [ADR-0019](0019-operational-learning-loop.md) (one verified context block per run)

## Context

Verified facts (repository at `b284143`, checked 2026-12-01):

- The Work Order budget reached only the engineer session: `--max-budget-usd` was the whole
  Work Order limit, so the engineer alone could spend all of it on top of the Business
  Analyst, Solution Architect and impact-prediction calls, which had turn and time caps but
  no spend or token cap (ADR-0021, Consequences).
- Every model call of a workflow happens inside one activity, `executeVerticalSlice`, which
  Temporal never retries (`maximumAttempts: 1`). The control-plane activities retry I/O up to
  six times and make no model call.
- On cancellation the workflow used Temporal's default `TRY_CANCEL`: it did not wait for the
  slice, and `abandonRuns` cancelled every run, including the BA and architect runs whose
  calls had completed, so their usage never reached FinOps.
- `createIsolatedWorktree` had a `pinStandards` option nobody used (GAP C-8.5-02). Had it been
  used, `harness.standards_lock_digest` would have recorded the compiled-lock digest instead of
  the registry digest the schema describes and core-api registers on `agent_runs`.
- Skill evaluators ran on fixtures only (GAP C-8.8-03); all three skills are `candidate`.
- `prepareSoftwareWorkOrder` assembled every context packet with
  `modelContextWindow: 200_000, outputReserveTokens: 16_000`, whatever backend and model were
  routed, and let mandatory layers overflow (`onProtectedOverflow: 'preserve'`).
- Claude context windows and output caps: the Claude model table carried by the claude-api
  reference (cached 2026-11-03): 1M context and 128K output for the current Fable, Mythos,
  Opus, Sonnet and Haiku 5.5 models; 200K/64K for `claude-haiku-4-5`. No verified limits for
  Codex or Gemini models exist in this repository.
- Temporal TypeScript SDK 1.27: an activity learns of cancellation from heartbeat responses;
  with a 2-minute heartbeat timeout the worker throttles heartbeats to one per 60 s
  (`maxHeartbeatThrottleInterval` default); `TimeoutFailure.lastHeartbeatDetails` carries the
  last heartbeat to the workflow; with `WAIT_CANCELLATION_COMPLETED` the workflow receives the
  activity's real result or failure after a cancellation request.

Engineering judgment: a Work Order budget is only enforced if every model call is checked
against it before it starts, with what has already been spent; a figure nobody can measure must
count against the budget, never as zero.

## Decision

### 1. Workflow budget ledger (`@aeos/execution` `budgetLedger.ts`)

One ledger per workflow, opened in `prepareSoftwareWorkOrder` from the Work Order budget over
the runner defaults (`DEFAULT_ENGINEER_BUDGETS`, as the engineer run always had): `token_limit`,
`limit` and `currency`.

- **Reserve before every model call.** BA, architect, impact prediction (on every backend) and
  the engineer session reserve `estimated input tokens + output allowance` (input ≈ prompt and
  schema characters / 4; output = 4,096 for the HTTP planning call, otherwise the role's output
  reserve). The reservation is refused when it exceeds the tokens left, when no USD is left, or
  when its rate-card cost exceeds the USD left. A refusal is recorded (`status: refused`), the
  ledger becomes `exhausted`, and every later reservation is refused too.
- **Reconcile after the call** with the usage the backend reported. Tokens = uncached input +
  cached input + output. Cost, by best evidence: provider-reported (`actual`); a client
  estimate such as Claude Code's `total_cost_usd` (`estimated`); the routed AI connection's
  metered per-token prices × reported tokens (`estimated`, basis `rate_card`); subscription,
  local-compute or free-tier billing (`allocated_subscription`, no marginal USD, as the router
  already treats it, ADR-0022). Once charges reach a limit the ledger is `exhausted`.
- **Unknown usage is charged conservatively (the rule).** A call that reports no token count is
  charged its reservation if it was bounded (one HTTP request with a fixed output cap),
  otherwise the tokens that were left when it started. A call whose cost is not reported and
  cannot be derived is charged the USD that was left when it started (`unknown`,
  `remaining_budget`) — it could have spent that much — so under a USD limit the next call is
  refused. Without a cost limit an unknown cost stays `null`, never zero. A call refused before
  the provider was contacted (missing credential, input too large, authorization refusal) is
  `released` at zero. An aborted engineer session is charged immediately (the runner records
  the run without waiting for the killed CLI).
- **Caps inside calls.** Claude Code calls (planning, prediction and the session) get
  `--max-budget-usd` equal to the USD left (`maxBudgetUsd`), so the CLI itself stops a call
  that would overrun (client-side estimate, may overshoot by one turn, ADR-0021). The engineer
  request's `cost_limit`/`token_limit` are capped at what remains.
- **Durable without double counting.** The ledger is plain JSON carried in Temporal history:
  the opening state in the `prepareSoftwareWorkOrder` result, the closing state in the slice
  outcome, the live state in activity heartbeat details and in failure and cancellation details.
  Reserving or reconciling a key already recorded changes nothing; recording activities skip
  terminal runs. The slice never re-runs: an attempt after the first makes no model call and
  fails `SliceNotRetryable`, carrying the previous attempt's ledger from its heartbeat details.
  *Why Temporal history and not core-api recorded usage:* every call happens inside one
  activity, and core-api learns usage only when runs complete (at the end), so it cannot be the
  in-flight ledger; history is already the workflow's durable state and needs no new endpoint.
- **Refusals.** Before any run is registered `prepareSoftwareWorkOrder` refuses a zero limit
  (`BudgetExhausted`), a non-USD cost limit and, under a USD limit, a routed backend whose cost
  can never be known (no reported cost, no metered pricing, no subscription billing; e.g. Codex
  or Gemini without an AI connection) — `BudgetUnenforceable`. During the slice a refused
  reservation fails the activity non-retryably with type `BudgetExhausted` before the provider
  is called; a refused prediction fails the run instead of being treated as a missing
  prediction.
- **Recorded** in `execution-metadata.v1` `enforcement.workflow_budget` of every run (BA and
  architect metadata gain an `enforcement` block: no session, no commands, their limits, the
  ledger), and in the workflow result (`budget`).

### 2. Wall clock, retries and cancellation

- The whole workflow ends by the Work Order's `max_wall_clock_minutes` measured from the
  workflow start (240 minutes when the Work Order states none, the former agent-activity
  bound). The slice gets `startToCloseTimeout` = remaining time + 5 minutes; inside it, the
  engineer session ends `timed_out` at the deadline, independent QA starts no command after it
  (remaining criteria stay `not_verified`), and any call still running is aborted 30 s later
  (`WorkflowWallClockExceeded`).
- Model-spending work runs once; control-plane activities retry I/O at most six times. The
  engineer record states `max_retries` as `runtime` with that mechanism.
- The slice activity uses `WAIT_CANCELLATION_COMPLETED`. A slice cancelled during the engineer
  session returns its real outcome (engineer run `cancelled`, with metadata and the ledger);
  the workflow records it (non-cancellable) and then ends cancelled. A slice cancelled earlier
  throws `CancelledFailure` with the planning calls it completed; `abandonRuns` completes those
  runs with their real usage and cancels the others. A slice lost to a dead worker
  (heartbeat timeout) is abandoned with its last heartbeat's record.

### 3. Standards lock and AGENTS.md in the engineer worktree

- The engineer worktree is created with `pinStandards`: the registry is resolved for the
  packet's role, task type and risk, compiled with `@aeos/standards`, and the generated
  `AGENTS.md` block, `CLAUDE.md` (only when absent), registry skills and
  `.aeos/standards.lock.json` are written. Stale-skill removal is not applied in the worktree:
  pinning never deletes repository files.
- **Fail closed.** `prepareSoftwareWorkOrder` refuses when the worker's local registry digest
  differs from the snapshot core-api imported (`StandardsLockMismatch`). Before the first model
  call the slice re-reads the engineer run and requires `agent_runs.standards_lock_digest` to
  equal the local registry digest; worktree creation requires the same digest and that the
  compiled selection (standards and skills with versions) equals what the registered context
  packet pinned, otherwise the run fails `standards.lock_mismatch` before any agent action.
- **No smuggling.** The files are generated from the registry only (no Work Order text,
  experience or model output; untrusted skills are never selected). After the prediction and
  after the session every pinned file must be the same regular file with the same bytes;
  otherwise the run fails `standards.pin_tampered` (not retryable) and nothing is committed or
  captured. Unmodified pinned files are excluded from the agent's diff and commit (existing
  `excludeFromAgentDiff`), so they are never the agent's work product.
- **Recorded:** `harness.standards_lock_digest` stays the registry digest; the new
  `harness.standards_pin` records the registry digest, the compiled lock's canonical digest,
  the AGENTS.md block digest and every file's sha256.

### 4. Skill evaluators on real outputs

The deterministic evaluators of `@aeos/standards` grade the outputs the workflow produced, for
every registry skill whose manifest names that evaluator: `requirements-analysis/v1` on the
Business Analyst's analysis (BA run), `impact-prediction/v1` on the receipted, sealed
prediction (engineer run; the prediction itself is never edited), `verification-report/v1` on
the independent QA report (QA run). Each record (skill key, version, registry digest, status,
evaluator, subject digest, verdict, findings) goes into the run's `skill_evaluations` and the
workflow result. **Decision: advisory.** A failing evaluation never blocks, retries or changes a
verdict; it is logged and named in the review transition note, so the independent reviewer
every completed run already reaches sees it. Reason: the skills are `candidate` — these
records are the evidence their promotion needs — and no existing gate is weakened (schema
validation, `checkPrediction`, the prediction gate and QA verdict rules are unchanged).

### 5. Context limits per routed model and role

`@aeos/execution` `modelContextLimits(backend, model)`: Claude models from the cached table;
Claude Code is capped at 200,000 tokens (the smallest window in the table; the CLI may run a
smaller window than the API) and uses that floor when the CLI chooses the model; any other
model or backend is `unknown_model` with a deliberately small 32,000-token window. Role budgets
(worker `ROLE_CONTEXT_BUDGETS`): BA, architect and prediction reserve 8,000 output tokens and
give the block at most half the window; the engineer session reserves 32,000 and gives the
block at most a quarter; the HTTP planning call caps the block at 12,000 estimated tokens (its
64 KiB request limit); independent QA is deterministic and has no context budget. The single
supplied block (ADR-0019) is assembled for the tightest role, with
`onProtectedOverflow: 'fail'`: mandatory layers that do not fit refuse the run before it is
registered (`ContextBudgetExceeded`). The per-role figures are recorded in the prepared state.

### 6. Orchestration strategy (opt-in)

`full` (default, unchanged) or `compact` (`start-run --strategy compact`). `compact` runs only
for low-risk Work Orders with one to three requester acceptance criteria and replaces only the
architect call: every operator-approved command checks every acceptance criterion (stricter
coverage than an architect's selection). Impact prediction, the engineer's checks, the
before/after regression check and independent QA run as in `full`. An ineligible request runs
`full`. The decision is recorded in the prepared state, the workflow result, the architect run's
cancel reason and the review note.

### 7. Contract change

`execution-metadata.v1` gains three **optional** fields, checked by schema only (no new
invariant, so the Ruby port is unchanged): `enforcement.workflow_budget` (exhausted needs a
refusal; reconciled entries need measurements), `harness.standards_pin`, and
`skill_evaluations` (effect is always `advisory`; pass has no findings, fail at least one).
One valid and five invalid examples.

## Enforcement points

| Point | What | Where |
|---|---|---|
| Prepare, before runs | zero / non-USD / unpriced budget; registry digest vs core-api; packet fits the tightest role | `prepareSoftwareWorkOrder` |
| Slice start | `agent_runs.standards_lock_digest` = local registry; attempt > 1 never re-runs | `executeVerticalSlice` |
| Before each model call | ledger reservation (BA, architect, prediction, session) | `meterStructuredCaller`, `MeteredSessionAdapter` |
| Inside Claude calls | `--max-budget-usd` = USD left | `runClaudeStructured`, `ClaudeCodeSessionAdapter` |
| Worktree creation | registry digest and packet selection | `createIsolatedWorktree` (`StandardsPinError`) |
| After prediction / session | pinned files unchanged | `LocalRunner` (`standards.pin_tampered`) |
| Deadline | engineer and QA timers, abort 30 s later | pipeline `deadlineAt`, slice abort |
| Cancellation | real outcome or partial recorded | workflow (`WAIT_CANCELLATION_COMPLETED`), `abandonRuns` |

## Tested vs not live-verified

Tested (fake core-api, fake Claude CLI, fake HTTP provider): ledger rules and idempotency
(13 unit tests); exhaustion after the architect stops before the prediction, the first call
refused by the token limit, a backend reporting no usage, re-recording and a second slice
attempt not counting twice, cancellation during the session and during planning, the wall
clock, unenforceable budgets, standards pin (digest and selection mismatch, tampering, files
kept out of the revision), advisory skill evaluations (passing and failing), context limits per
backend kind and for unknown models, and the compact strategy. On a real Temporal server
(`AEOS_TEMPORAL_E2E=1`, local `temporalio/temporal:1.10.1`): exhaustion after the architect
fails the workflow `BudgetExhausted` with BA/architect completed and engineer/QA cancelled, and
an operator cancellation during the engineer session ends the workflow cancelled with every run
recorded.

Not live verified: `--max-budget-usd` on structured (`--json-schema`) calls and the
`error_max_budget_usd` stop of a real session; that Claude Code, Codex or Gemini read the
pinned `AGENTS.md`/`CLAUDE.md` under `--restricted`/`--bare` (the same policy text still
reaches every model through the verified context block); real provider usage shapes for the
ledger beyond those already parsed; cancellation latency with production heartbeat throttling.

## Alternatives considered

- **core-api recorded usage as the ledger:** durable across workflows, but usage is recorded only
  when runs complete, so it cannot stop the next call inside a slice; it would also need a new
  read endpoint (FinOps summary mixes measurement classes by design).
- **One Temporal activity per model call:** a cleaner checkpoint per call, but a rewrite of the
  vertical slice and of run registration; history-carried state gives the same durability for
  the calls that exist.
- **Count unknown cost as zero, or as advisory:** cheapest and lets unpriced backends run, but a
  USD limit would then be presented as enforced when it is not.
- **Block on failing skill evaluations:** would turn `candidate` rubrics into gates before any
  evidence about their false-positive rate exists.
- **Guess large windows for unknown models:** silently overruns small models; a small window
  fails closed and says why.
- **Commit the pinned files with the agent's change:** mixes generated governance into the work
  product reviewers accept and lets a later run inherit an edited copy.

## Consequences and limitations

- The engineer session now gets what remains of the budget, not the whole limit; planning and
  prediction are capped (Claude) and counted (all backends).
- Codex and Gemini need an AI connection with subscription billing or metered pricing to run
  under a USD limit; HTTP planning needs metered pricing on its connection.
- The ledger is workflow-scoped: two workflows on the same Work Order each see the full limit
  (cross-workflow enforcement needs core-api to aggregate and refuse; follow-up).
- Input estimates are ≈ 4 characters per token; multi-turn calls can exceed their reservation
  (they are charged what they report, and the next call is refused if that crosses a limit).
- A Work Order whose task is to edit `AGENTS.md`, `CLAUDE.md` or registry skill files fails
  `standards.pin_tampered`; such changes need a human-led change.
- The packet is resolved from the repository directory at preparation and the worktree from the
  base revision: when their detected stacks differ (uncommitted manifest changes, an older
  `--base-revision`), the engineer run fails `standards.lock_mismatch` after the planning calls.
- Cancellation reaches a running slice within about one heartbeat throttle interval (≤ 60 s);
  a dead worker's last heartbeat may be up to 60 s old, so its ledger can omit the last call.
- `packages/research` still assembles packets with a fixed 200,000-token window: research
  conditions are pinned by experiment manifests and are left to the research owner.
- Workflows in flight when this is deployed keep their old activity options; their prepared
  state has no ledger, which the slice then opens itself.

## Revisit when

- A backend reports provider-side cost (record `actual`) or per-turn usage in its stream (stop a
  session at a token limit).
- core-api offers a Work Order spend endpoint (enforce across workflows).
- A skill becomes `verified` (decide whether its evaluator may gate).
- Verified context limits exist for Codex or Gemini models (extend the table).
- Live runs show the reservation estimates or role shares are wrong.

## Amendment (2026-12-01, QA2 review)

An independent review (QA2, against `133dc5f`) proved six defects with failing tests. The fixes
below were made at `5bfcd4e` (after ADR-0031 merged); each QA2 test now passes with its
assertions unchanged except where noted.

1. **Pinned standards in the committed history (QA2-R1, R1b, R1c, R1d; High).** The pin checked
   only working-tree bytes and hid unmodified pinned paths from `changed_files` and the patch.
   An agent with git could commit an edited `AGENTS.md` or lock and put the compiled bytes back
   (R1, R1b), and a plain `git add -A && git commit` put the lock, `AGENTS.md`, `CLAUDE.md` and
   the pinned skills into the revision under review while the reported files and patch did not
   show them (R1c, R1d through the worker). Decision (`workspace.ts`, `runner.ts`):
   - `WorktreeLease.committedStandardsPinProblem()` compares every commit reachable from HEAD
     and not from the base (and HEAD itself) and the index with the base revision
     (`git diff-tree -t`/`diff-index --cached`, raw, no rename pairing). A pinned path is
     allowed only at its base entry (or absent when absent at base) or as a regular file with
     exactly the compiled bytes (blob ids hashed with `--no-filters` when the files are
     written). Anything else fails the run `standards.pin_tampered` before anything is committed
     or captured: other content, a symlink, a directory, a removal, a case variant of a pinned
     path (the same file on a case-insensitive file system), a non-directory in place of a
     parent directory, or anything inside a pinned path. The runner checks after the
     prediction and after the session, after the `.git` pointer check.
   - `WorktreeLease.excludeStandardsFromRevision()` then rebuilds, in topological order, every
     commit since the base that carries a compiled file: the pinned paths get their
     base-revision entry (or are removed), built in a private index (`read-tree`,
     `update-index`, `write-tree`) and committed with `commit-tree` keeping the agent's other
     changes, author name, email and date and message; the runner is the committer.
     Descendants are rebuilt onto the new commits; a commit that only added pinned files is
     dropped. HEAD moves to the rebuilt revision (`update-ref --no-deref`, pinned under
     `refs/aeos/runs/<executionId>`), the index entries of pinned paths are reset to HEAD, and
     the working tree is not touched. `commitChanges` resets those index entries too, so neither
     agent staging nor the runner's own commit can carry them, and `captureOutcome` refuses a
     HEAD that still differs from the base at a pinned path. `changed_files`, the patch and
     `head_revision` therefore describe base + the agent's change, and the regression check,
     independent QA and consequence tracing check out that final revision.
   - A commit made while predicting is a mutation before the receipt: the run is blocked
     (`prediction.required_before_mutation`) even when the working tree is clean.
   - Tests: `qa2_standards_pin.test.ts` (R1, R1b, R1c and the block "pinned standards in the
     committed history": multi-commit rebuild keeping author, dates and messages; a commit
     holding only pinned files dropped; staged-only pinned files; edited file committed then
     restored by a later commit; edited file staged then restored; symlink committed then
     restored; symlink in place of `.claude/skills`; delete and recreate with the compiled
     bytes accepted; committed deletion refused; case-only rename `AGENTS.md`→`agents.md`
     and back; staged and committed `claude.md` case variant at lease level; tampering during
     the prediction; a prediction that commits) and `qa2_runtime_governance.test.ts` (R1d,
     now also asserting QA ran on the final revision and the agent's commit author and message
     were kept).
   - Limitations: a repository whose attributes change how `git add` stores these files
     (Git LFS or `working-tree-encoding` on `*.md`/`*.json`) fails `standards.pin_tampered`
     even for an untouched file (fail closed; the host never runs filter programs). History
     rewriting drops commit signatures and extra headers of the rebuilt commits.

2. **Aborted impact prediction charged (QA2-R6; Medium).** `MeteredSessionAdapter.preparePrediction`
   now charges every in-flight `impact_prediction` reservation of its execution
   (`WorkflowBudgetLedger.chargeInFlight`, conservative: what the call could have spent) in an
   abort listener, as `execute` does for the session, and does not start a prediction once
   the signal is aborted. `meterStructuredCaller` charges its own reservation on abort and starts
   no call after one. Abort listeners run synchronously before the runner's abort race
   resolves, so the metadata the runner builds afterwards (`enforcement.workflow_budget`)
   carries the reconciled entry, not `reserved`. Tests: `qa2_budget_ledger.test.ts` (R6; a
   predictor that never sees the signal; a planning call charged at the abort).

3. **Unicode-safe finding truncation (QA2-R3; Low).** `skillEvidence.ts` truncates findings to
   300 Unicode code points (the unit of JSON Schema `maxLength`), never inside a surrogate
   pair, and replaces lone surrogates already in model output with U+FFFD. The R3 test now
   counts the 300 characters in code points (`Array.from(finding).length`) and additionally
   asserts the astral character is kept whole: no correct fix can give a UTF-16 `.length` of
   300 for its input (the cut falls inside the pair, so a whole-character cut yields 299 or
   301 code units). Tests: `qa2_skill_evidence.test.ts`.

4. **Inherited property names are unknown models (QA2-R2; Low).** The Claude model table in
   `modelLimits.ts` is a `Map`, so `constructor`, `__proto__`, `toString` and every other
   `Object.prototype` member resolve to `unknown_model` with the 32,000-token window.
   Tests: `qa2_model_limits.test.ts`.

5. **Non-finite reservations (QA2-R4; Low, hardening).** `reserve` rejects a non-finite or
   negative `inputTokens`/`maxOutputTokens` with a `RangeError` before anything is recorded;
   `open` rejects a token limit that is not a non-negative integer; `remainingTokens()` returns
   0, never NaN, if a restored state is corrupt. Tests: `qa2_budget_ledger.test.ts`.

6. **Non-canonical reported costs (QA2-R5; Low, hardening).** `reconcile` no longer throws on a
   cost such as `9e-1`. `normalizeDecimalString` turns a finite, non-negative numeric string
   into an exact decimal (no floating point). A cost that is not a contract decimal is not
   trusted as the measurement: it is charged as unknown under the rule of §1 (what the call
   could have spent), never less than its normalized value, and recorded at that value without
   a cost limit; an unparsable cost (`abc`, `-1`, `NaN`, an exponent beyond ±400) is unknown.
   Tests: `qa2_budget_ledger.test.ts`.
