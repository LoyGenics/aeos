# ADR-0021: Execution isolation at the boundary and enforced budgets

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect
- Extends: [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (closes its "Bash can still reach the network" gap) · [ADR-0010](0010-execution-adapters-and-byor.md)

## Context

Verified on 2026-11-29 (local macOS, Docker 28.5.1 linux/arm64, `claude` 2.1.311):

- Before this change, verification, before/after regression and QA commands —
  agent-written code — ran on the worker host with the worker's environment, and
  the Claude Code engineer's `Bash` tool ran unsandboxed: egress `denied` only
  removed WebFetch/WebSearch (ADR-0016 open gap, threat model E2/E5).
- `--setting-sources project` loaded the target repository's `.claude/settings.json`,
  so a repository (or an agent edit during the session) could add hooks that run on
  the host outside any tool policy.
- Claude Code's native sandbox (https://code.claude.com/docs/en/sandboxing and the
  settings reference, read 2026-11-29): `sandbox.enabled`, `failIfUnavailable`
  (refuse to start instead of running unsandboxed), `allowUnsandboxedCommands: false`,
  `autoAllowBashIfSandboxed`, `filesystem.{allowWrite,denyWrite}`,
  `credentials.{files,envVars}` with `mode: deny`, `network.allowedDomains` and
  `network.strictAllowlist` (honoured from `--settings`; ignored from repository
  files). Default writes: working directory and `$TMPDIR`. `--restricted` ignores
  user, project and local settings and confines the file tools to the working
  directories; `--tools` sets the available built-in tools; `--max-budget-usd`
  stops a print-mode session (result subtype `error_max_budget_usd`, checked between
  turns, so one turn may overshoot); `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` strips
  credentials from subprocess environments.
- In `-p` mode the CLI silently ignores settings that fail validation, so the
  sandbox keys must be proven with a real session, per CLI version.

## Decision

1. **Container boundary for agent-written commands** (`@aeos/execution` `sandbox.ts`).
   Every verification, regression and QA command runs through a `CommandSandbox`.
   `DockerCommandSandbox` starts one throw-away container per command:
   `docker run --rm --init --pull never --network none --read-only
   --tmpfs /tmp:rw,nosuid,nodev`, the worktree bind-mounted at `/workspace`
   read-write for the engineer's checks and read-only for regression and QA, the
   worktree `.git` mounted read-only on top of a writable workspace (no host git
   config/hook injection), `--memory` (= `--memory-swap`), `--cpus`, `--pids-limit`,
   `--cap-drop ALL`, `--security-opt no-new-privileges`, the runner's non-root
   `uid:gid` (65534 when the runner is root), and only `HOME/TMPDIR/LANG` plus
   policy variables — the host environment is never forwarded. A wall-clock timeout
   or cancellation runs `docker kill` and `docker rm --force` on the named container.
   The image (official `node:22-bookworm-slim` / `ruby:3.3-slim` by detected stack,
   or `sandbox.image` in the operator repository registry) is pulled when missing,
   pinned by image id, and recorded. Network egress (bridge) only when the registry
   entry sets `sandbox.allowNetworkEgress: true`. Output capture is bounded (8 MiB).
2. **Fail closed.** The worker resolves isolation in `prepareSoftwareWorkOrder`,
   before any run is registered or the Work Order moves. If Docker or the image is
   unusable the activity fails non-retryably (`CommandIsolationUnavailable`).
   `HostCommandSandbox` (minimal environment, recorded `isolation: host` with a
   reason) is used only when the run is supervised **and** the operator started the
   worker with `AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1`. A container decision never
   degrades to the host later; a sandbox failure fails the engineer run
   (`isolation.command_sandbox_failed`).
3. **Claude Code engineer session.** `buildClaudeCodeArgs` adds `--restricted`,
   `--tools <allow-list base names>` and, when the policy grants a shell,
   `--settings` with the native sandbox: enabled, `failIfUnavailable`,
   `allowUnsandboxedCommands: false`, `autoAllowBashIfSandboxed: false`, no
   excluded commands, `strictAllowlist` with `allowedDomains` = `[]` (egress denied)
   or the request's `allowed_hosts`, the worktree `.git` write-denied, credential
   files (built-in list plus the worker's `.env.local`, core-api `tmp/` and keys,
   the repository registry) and credential variables denied. The CLI gets a private
   per-session `TMPDIR` (the sandbox lets Bash write to `$TMPDIR`) and
   `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`. Where the sandbox cannot run
   (`AEOS_CLAUDE_BASH_SANDBOX=remove`), Bash is removed from sessions whose egress
   is not unrestricted and checks run only in the container.
4. **Budgets enforced by the runtime.** The engineer request takes the Work Order
   budget (currency, limit, token limit, wall clock ≤ 1440 min, retries). The adapter
   passes `--max-budget-usd` (USD only), `--max-turns`, and stops the session when
   the event stream exceeds `max_tool_calls`; `LocalRunner` aborts at the wall clock;
   QA caps each command by the remaining QA wall clock; every container command has
   a timeout.
5. **Enforcement record.** `execution-metadata.v1` gains an optional `enforcement`
   block: the agent session boundary (`shell: sandboxed|removed|not_allowed|unsandboxed`,
   mechanism, egress, `network_enforced`, `file_tools_confined`), the commands
   boundary (`container|host|none`, network, mount, image and digest, resource
   limits, timeout, host reason) and per-limit `runtime` (named mechanism required) /
   `advisory` (mechanism must be null) / `not_set`. The schema rejects a runtime limit
   without a mechanism, an advisory one with a mechanism, host commands that name an
   image, and container records without a digest — so no interface can present a
   configured limit as enforced.

## Alternatives considered

- **Keep commands on the host with a stripped environment:** no network, filesystem
  or resource boundary for agent-written code. Rejected (E5).
- **Run the whole Claude Code session in a container:** would also isolate the file
  tools, but needs the user's subscription login inside the container, which the
  BYOR rules forbid (credentials stay `runner_local`, never exported). Deferred
  until an API-key backend or provider sandbox is used.
- **Remove Bash from every egress-denied session:** simplest, but the engineer then
  cannot run tests while working. Kept only as the fallback where the native sandbox
  is unavailable.
- **gVisor/microVM (Firecracker, Kata) for commands:** stronger boundary, not
  available on this macOS Docker Desktop host; the descriptor already allows
  `microvm` for a later backend.
- **Trust the prompt to respect budgets:** not enforcement; rejected.

## Consequences

- Proven with real runs (2026-11-29): 11 Docker negative tests
  (`AEOS_DOCKER_E2E=1`): no route/DNS, read-only root (`EROFS`), writes only to the
  workspace and tmpfs, no host variables, uid ≠ 0 with `CapEff`/`CapBnd` 0 and
  `NoNewPrivs` 1, timeout and cancellation remove the container, pids limit refuses
  most of 200 spawns and contains a shell fork bomb, QA mount read-only, `.git`
  read-only in writable mounts, and the full vertical slice with engineer checks rw
  and regression/QA ro in containers. One supervised Claude Code session
  (`AEOS_CLAUDE_SANDBOX_E2E=1`, haiku): sandboxed `curl https://example.com` failed
  (exit 56, proxy denied `example.com:443`, not allow-listed) while the host reached
  it; a Bash write to `$HOME` was refused and did not exist; Bash and Write-tool
  writes inside the worktree were committed.
- Not proven: `--restricted` confining the Write/Edit tools outside the worktree is
  documented behaviour, not exercised by our e2e; the Linux (bubblewrap) sandbox was
  not run; `--max-budget-usd` stopping a real session was not exercised (the
  `error_max_budget_usd` mapping is tested with a fake CLI).
- Containers are still not a hostile-code boundary (shared kernel); planning and
  prediction calls (read-only tools, no Bash) still use `--setting-sources project`
  and are turn-capped but not cost-capped. The engineer session itself runs on the
  host. Repositories whose tests need dependencies or network must provide an image
  with them or opt into egress.
- Operators: Docker must be running for unattended runs; re-run
  `AEOS_CLAUDE_SANDBOX_E2E=1` after every Claude Code upgrade (invalid settings are
  silently ignored in print mode).

## Revisit when

- An API-key backend or a provider-managed sandbox lets the whole session run in a
  container or microVM.
- Claude Code changes its sandbox settings or validation behaviour.
- A Linux worker host is introduced (prove bubblewrap with the same e2e).
- Per-run cost apportionment of the Work Order budget is needed.

## Amendment 1 (2026-11-29): host git, the worktree pointer, requester text, redaction and Codex reads

An independent review (QA1) proved three defects with failing tests, and two more
were confirmed while fixing them:

- `WorktreeLease.commitChanges` ran `git commit` on the host with the worker's full
  environment and the repository's hooks. In a repository whose hooks live in the
  tree (husky: `core.hooksPath=.husky`), an agent-edited hook ran unsandboxed with
  `AEOS_API_TOKEN` (`qa1_git_hooks.test.ts`). Filters, the fsmonitor hook and diff
  drivers (chosen by the agent-writable `.gitattributes`) had the same exposure.
- The worktree's `.git` pointer is a file inside the agent's writable tree. The
  sandbox's `denyWrite` covers Bash only, so Claude's Write/Edit tools (and any
  Codex or Gemini file tool) could point it at a git dir the agent built, with its
  own hooks and config, which every later host git command would have used
  (`worktreeIntegrity.test.ts`).
- Work Order text was rendered raw into the context block, so a customer statement
  (ADR-0025) could close the block and open a forged "Trusted instructions" section
  (`qa1_supply_delimiters.test.ts`).
- The redactor did not recognise Google/Gemini API keys (`qa1_redactor.test.ts`).
- Codex CLI's OS sandbox confines writes and network, not reads.

Decisions:

1. **Host git runs no configured programs and gets no credentials** (`workspace.ts`).
   Every git command of the execution package runs with a complete environment of
   PATH, HOME, LANG and TMPDIR only (no `AEOS_API_TOKEN`, provider keys or inherited
   `GIT_*`), `GIT_TERMINAL_PROMPT=0`, `GIT_ALLOW_PROTOCOL=` (no transport, overriding
   any `protocol.*.allow`) and `GIT_CONFIG_*` pairs, which override every config file:
   `core.hooksPath=/dev/null`, `core.fsmonitor=false`, `core.sshCommand=false`,
   `credential.helper=` (resets the list), `protocol.allow=never`,
   `diff.ignoreSubmodules=all`, `submodule.recurse=false`, signing off, `gc.auto=0`,
   `maintenance.auto=false`. Every filter driver defined in any scope (includes
   followed) gets empty `clean`/`smudge`/`process` and `required=false`. Diffs pass
   `--no-ext-diff --no-textconv`; commits pass `--no-verify --quiet`. Consequences:
   content is committed and checked out unfiltered (Git LFS pointers stay pointers),
   submodule pointer changes are not captured, and the operator repository's hooks
   never run for AEOS worktrees. No host git command here merges, so merge drivers
   are never consulted; a future merge must use the same runner.
2. **The pointer is pinned and verified.** Right after `git worktree add`, before any
   agent action, the pointer is read, checked to name `<common dir>/worktrees/<id>`
   and stored byte for byte. Later commands pass `--git-dir`/`--work-tree`, so the
   pointer is never read again. Every lease command and `LocalRunner` (after the
   prediction call, and after the session before any commit) check that it is still
   the same regular file. If not, the lease throws `WorktreeIntegrityError` and the
   run fails with `isolation.workspace_tampered` (not retryable): no revision ref, no
   patch. This check works the same for every adapter. Claude sessions with Edit or
   Write also get `--disallowedTools` rules `Edit(//<worktree>/.git)`,
   `Edit(//<worktree>/.git/**)`, `Edit(./.git)` and `Edit(./.git/**)`. These rules are
   not proven with a real session; the pointer check is the enforced control.
3. **Requester text is quoted** (`supply.ts`). Every line of the Work Order fields
   starts with `| `, whatever the line break (`\r`, `\n`, `\v`, `\f`, U+0085, U+2028,
   U+2029). Runs of `<<<`/`>>>` are escaped as `<`/`>`, and list-item
   continuation lines are indented. The skip reason is rendered on one line, and
   evidence JSON also escapes U+0085/U+2028/U+2029. The work order item digest still
   covers the raw fields; the supplied-context digest covers the exact rendered text.
   Prompts that also carry request text outside the block (the session and prediction
   objective and constraints, the Business Analyst's title, problem statement,
   description and requester items, the architect's requirements JSON) pass it through
   `quoteRequestText`: continuation lines start with `| ` and delimiter runs are
   escaped, so it cannot place a forged block before the verified one.
4. **Redaction covers the gateway's providers** (`redactor.ts`): Google API keys
   (`AIza` + 35), Google OAuth access (`ya29.`) and refresh (`1//0…`) tokens,
   ElevenLabs `sk_` keys, API-key headers in any case (`xi-api-key`, `x-goog-api-key`,
   `x-api-key`, `api-key`) and credential-named fields (`"apiKey": "…"`,
   `client_secret`, …), which keep the name and lose the value. DeepSeek and Kimi
   keys (`sk-…`) were already matched by `openai_api_key`. `@aeos/contracts`
   `SECRET_PATTERNS` (detection, mirrored in core-api's Ruby invariants) is unchanged:
   extending it needs the Ruby mirror in the same change (follow-up).
5. **Codex runs only when the operator accepts unconfined reads.** Its shell can read
   the worker's `.env.local`, `~/.ssh` and CLI logins. Claude's sandbox denies those
   paths and Gemini's file tools are confined (its shell is removed), but AEOS has no
   read deny list it can set for Codex. ADR-0022's Gemini rule (remove a shell AEOS
   cannot confine) would remove Codex's only tool, so Codex is gated instead.
   `CodexCliSessionAdapter` blocks the session before the CLI starts
   (`isolation.read_confinement_unavailable`, enforcement `shell: removed`, no
   prediction call) and `runCodexStructured` refuses, unless `allowUnconfinedReads` is
   set. The worker sets it only from `AEOS_CODEX_ALLOW_UNCONFINED_READS=1` and refuses
   Codex-routed Work Orders before any run is registered (`BackendIsolationUnavailable`).
   With the waiver, `shell_sandbox` records "reads not confined, accepted by the
   operator".

Proven (2026-11-29, local macOS, git 2.51.0): the QA1 tests; agent-written hooks,
fsmonitor, filter and diff-driver programs configured for the repository never run on
create, commit or capture, and the committed blob is unfiltered; a forged pointer to
an agent-built git dir is detected, its hooks never run, and the run fails without a
revision ref; Codex blocked without the waiver (fake CLI never spawned) and routed
with it; forged delimiters, headings and whole forged blocks through every line
separator stay quoted in the context block and the session and prediction prompts; all
11 Docker negative tests still pass. Not proven: the Claude `Edit(…/.git)` deny rules
against a real session; `GIT_ALLOW_PROTOCOL` (no host git command here uses a remote);
Codex itself (still not runnable on this host).

## Amendment 2 (2026-12-01): budgets are workflow-wide ([ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md))

Decision 4 and the consequence "planning and prediction calls … are turn-capped but not
cost-capped" no longer hold. One workflow budget ledger reserves before every model call (BA,
architect, impact prediction, engineer session) and reconciles with reported usage; the next call
is refused (`BudgetExhausted`) once the Work Order limit would be exceeded, and calls without
reported usage are charged what they could have spent. Claude Code calls, planning and prediction
included, get `--max-budget-usd` equal to the USD that remains — the engineer session no longer
receives the whole Work Order limit. The ledger is recorded in `enforcement.workflow_budget`; the
whole workflow is bounded by the Work Order wall clock. The "per-run cost apportionment" revisit
condition is addressed by the ledger, not by fixed shares.
