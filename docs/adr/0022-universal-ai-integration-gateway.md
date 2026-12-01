# ADR-0022: Universal AI integration gateway — capability routing, provider adapters and AI connections

- Status: Accepted
- Date: 2026-11-29
- Deciders: Principal Architect (workstream W4)
- Extends: [ADR-0010](0010-execution-adapters-and-byor.md) (adapters, BYOR) · [ADR-0016](0016-workflow-worker-bridge-and-claude-code-runner.md) (worker; replaces its fixed `claude-code-cli` choice) · Keeps: [ADR-0019](0019-operational-learning-loop.md) (every routed backend receives the same verified model context)

## Context

AEOS must not depend on Claude Code or any single provider. Until now the
workflow worker hard-coded `claude-code-cli` for the engineer and both planning
calls, and the control plane had no record of how AEOS reaches a provider.

Verified on this host on 2026-11-29:

- `claude` 2.1.311 has an official status command, `claude auth status --json`,
  whose output includes `loggedIn`, `authMethod` and account identifiers (email,
  organization). With only PATH, LANG and HOME it reported `loggedIn=false`; with
  USER and TMPDIR added (the adapters' environment) it reported `loggedIn=true,
  authMethod=claude.ai` (controlled comparison, same command).
- `codex` (npm `@openai/codex` 0.116.0) does not run: the platform package's
  `vendor/aarch64-apple-darwin/codex/` directory is empty (`spawn … ENOENT`), so
  neither `codex --help`, `codex exec --help` nor `codex login status` could be
  checked here. The Codex adapter is built from the documented `codex exec --json`
  headless mode and its JSONL events (`thread.started`, `item.*`, `turn.completed`
  with `usage`, `turn.failed`, `error`); it is unverified on this host.
- `gemini` 0.46.0 (Homebrew) documents headless mode (`--prompt`,
  `--output-format json|stream-json`, exit codes 0/1/42/53) and a policy engine
  (`--policy`, `--admin-policy`, `toolName = "*"`, decisions allow/deny/ask_user,
  `ask_user` = deny in headless mode). Event shapes and token stats were read
  from the installed bundle (`init`, `message`, `tool_use`, `tool_result`, `error`,
  `result.stats` with `input_tokens` = prompt incl. cached, `cached`, `input`,
  `output_tokens` = candidates). It has **no** auth status command. Exit code 41
  is `FatalAuthenticationError`.
- One supervised Gemini smoke call through the AEOS adapter
  (`cli smoke-backend --backend gemini-cli --supervised`, empty temp dir, read-only
  plan mode, `NO_BROWSER=true`) exited 41 with no model output: the CLI has no
  login usable headless here. AEOS did not and will not log in.
- No provider API key variable is set on this host (`ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `MOONSHOT_API_KEY`,
  `ELEVENLABS_API_KEY`, `CODEX_API_KEY` checked by name only).
- Anthropic Messages API: `x-api-key`, `anthropic-version: 2026-10-21` (rejects
  sampling parameters), structured output via `output_config.format`
  (`json_schema`), effort via `output_config.effort` (Claude API skill reference).

## Decision

1. **Capability router (`@aeos/execution` `router.ts`).** A task names a
   capability (`coding_agent_session`, `structured_text`, `vision`,
   `image_generation`, `speech_synthesis`, `video_generation`, `embedding`,
   `research`), its governing risk, data classification, allowed residencies,
   supervision, and optional price and latency ceilings. Hard filters reject a
   candidate with coded reasons: retired, capability missing, unavailable,
   unverified without supervision, unattended use not permitted, unhealthy, quota
   exhausted, risk or classification above the connection's limit, restricted data
   on a non-local backend, confidential data on a remote runner, residency, unknown
   or excessive price, latency, no adapter on this runner. Survivors are ranked
   lexicographically by preference, availability evidence, health, quota, recorded
   run outcomes (Laplace-smoothed success rate in 0.1 tiers), locality, blended
   price and latency. **Nothing qualifying means an explicit refusal listing every
   reason — never a default provider.** Unknown billing is never treated as free.
   `executeWithFallback` retries retryable failures with backoff and moves to the
   next ranked candidate only while the caller says a fallback is safe.
2. **Adapters.** Each follows the Claude adapter's rules (no shell, minimal
   environment, credentials never forwarded or logged, honest usage):
   - `CodexCliSessionAdapter` / `runCodexStructured`: `codex exec --json`,
     `--sandbox workspace-write|read-only`, `approval_policy="never"`, network only
     when egress is unrestricted; never `danger-full-access` or the bypass flag.
     Codex has no per-tool allow-list, so a run whose policy denies `shell` is
     **blocked**, not silently granted it. Tokens from `turn.completed` (uncached =
     input − cached); no cost recorded (none reported).
   - `GeminiCliSessionAdapter` / `runGeminiStructured`: an AEOS policy passed with
     `--admin-policy` denies `*` and allows only the mapped tools; `-e none`; MCP
     servers limited to a name that never exists; `--approval-mode plan` for
     read-only calls; `NO_BROWSER=true` always, so a missing login can never open a
     sign-in flow; isolated `GEMINI_CLI_HOME` when an API key is used. Gemini CLI
     has no JSON-schema output option: the schema goes in the prompt and callers
     validate the result. Exit 41 is reported as `backend.not_authenticated`.
   - [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) parity for routed
     sessions: both adapters fill the `enforcement` block and stop the session when
     the event stream exceeds `max_tool_calls` (`budget.max_tool_calls_exceeded`).
     Codex records its shell as `sandboxed` by its own OS sandbox, worded as
     configured by AEOS and not verified on every runner. Gemini CLI has no shell
     sandbox AEOS can verify, so — as ADR-0021 does for Claude without its sandbox —
     `run_shell_command` is removed unless egress is unrestricted (then recorded
     `unsandboxed`); verification commands still run in W3's container sandbox.
   - HTTP `model_execution` adapters over `fetch`: `AnthropicMessagesAdapter`,
     `OpenAiCompatibleChatAdapter` with OpenAI, DeepSeek and Kimi/Moonshot presets
     (max-token field, `json_schema` vs JSON mode, three cached-token field names),
     `GeminiGenerateContentAdapter` (`responseJsonSchema`, thinking tokens counted
     as output). The adapter holds only the API key's environment variable name.
   - Non-text contracts exist only where an adapter implements them:
     `SpeechSynthesisAdapter` (`ElevenLabsSpeechAdapter`) and
     `ImageGenerationAdapter` (`OpenAiImageGenerationAdapter`), returning bytes and a
     SHA-256 digest. No vision, video, embedding or research adapter yet; those
     capabilities exist only as routing labels a connection may declare.
3. **AI connections in core-api (`ai_connections`, Execution context).** Several
   per provider; `auth_method` ∈ `api_key_env`, `official_cli_login`,
   `oauth_via_official_tool`, `byor`, `local_model`; `credential_ref` is a
   reference — `env:NAME`, `keychain:label` or `cli:binary` — enforced per auth
   method by the model and by a database CHECK, plus a secret-pattern and
   token-shape guard; capabilities, model defaults per capability, data residency,
   maximum classification and risk, billing mode and pricing, cost attribution to a
   company, health and quota reports, optional binding to a registered execution
   backend, recorded backend performance (completed vs failed/timed-out runs over
   90 days). Retired with a reason and frozen, never deleted (`before_destroy`
   aborts; no route). Every change is audited (`ai_connection.created|updated|
   health_changed|retired`). Pundit: visible to principals who can see the cost
   company; configured and retired by people who manage it (or enterprise admins);
   health reports also from service principals (the worker); AI principals never.
4. **Worker.** `prepareSoftwareWorkOrder` routes `coding_agent_session` (engineer)
   and `structured_text` (planning) over registered backends and active
   connections, limited to backends this worker drives (Claude Code, Codex,
   Gemini); runs are registered against the routed backend keys. Refusals keep the
   existing failure types (`BackendNotRegistered`, `BackendUnavailable`,
   `UnattendedDispatchBlocked`) and add `NoQualifiedBackend`. Impact predictions run
   on the engineer's backend. Within a run there is no cross-backend fallback: each
   run is registered against one backend before it starts, so a fallback would need
   a new run record. Work Orders carry no data classification yet, so routing uses
   `internal`; a backend without a connection record is treated as unclassified
   (internal data only, unknown billing). `--model` applies to Claude only; other
   backends use their connection's model default.
5. **Probes.** `cli probe-backends` covers Claude, Codex and Gemini, uses the
   adapters' minimal environment, and reads login state only from official status
   commands (`claude auth status --json`: `loggedIn`/`authMethod` only;
   `codex login status`: exit code and method only); Gemini reports
   `not_reported`. `--verified-run` works for any probed CLI backend.
   `cli smoke-backend --supervised` makes one tiny read-only structured call through
   the adapter and prints the outcome and token telemetry.

Raw `fetch` instead of provider SDKs: one wire protocol per adapter, no new
dependencies, and every adapter is tested against a local fake HTTP server.

## Alternatives considered

- **Provider SDKs** (`@anthropic-ai/sdk`, `openai`, `@google/genai`): better
  ergonomics, but three new dependencies for a few request shapes, and the
  OpenAI-compatible providers would still need per-provider quirks. Revisit if
  streaming or tool loops are needed in the HTTP adapters.
- **Weighted score instead of lexicographic ranking**: harder to explain and
  audit; tiers keep performance dominant while letting price decide among peers.
- **Storing secrets encrypted in core-api**: rejected; credentials stay on the
  runner or inside the official client (ADR-0010), the control plane holds
  references only.
- **Cross-backend fallback inside a run**: rejected for now (run records name one
  backend; an engineer session that changed files cannot be replayed elsewhere).
- **Gemini `--yolo` / Codex bypass flags**: rejected; explicit policy and sandbox.

## Consequences

- AEOS can run Work Orders on Codex or Gemini when they are registered and
  qualify, and refuses with reasons when nothing does.
- Provider verification on this host (2026-11-29): Claude Code — logged in, used
  by earlier verified runs; Codex — **blocked externally** (broken install: missing
  platform binary; needs a reinstall by the user); Gemini — **blocked externally**
  (exit 41, no headless-usable login; the user must sign in with the official CLI or
  set `GEMINI_API_KEY`); HTTP APIs and TTS/image — unit-tested against fake servers
  only (no keys configured, spending not authorized).
- For Codex and Gemini with a CLI login, the user's CLI configuration (Codex
  `config.toml`, Gemini user settings and hooks) still applies; only API-key mode
  isolates it (`CODEX_HOME` / `GEMINI_CLI_HOME`). Gemini supplemental admin
  policies are ignored if system admin policies exist on the host.
- Gemini stream-json stats omit thinking tokens from `output_tokens`; session runs
  under-report output there (the JSON output used for planning includes them).

## Revisit when

- A Codex or Gemini run completes end to end (mark it `available` with
  `--verified-run`).
- Work Orders gain a data classification (route by it instead of `internal`).
- Run records can be re-registered on fallback (enable cross-backend fallback for
  read-only planning calls).
- Gemini CLI adds JSON-schema output or an auth status command; Codex adds
  per-tool allow-lists.

## Amendment (2026-12-01): supervised Anthropic HTTP planning in the worker

Recorded by the v5 integration lead from the code and tests, because commits `b3b1201`
and `0a16bf2` added the route without an ADR. Code: `services/workflow-worker/src/httpPlanning.ts`
and the planning section of `activities.ts`. Tests: `services/workflow-worker/test/routing.test.ts`
with a loopback fake API.

- `anthropic-messages-api` is a `model_execution` backend used only for the BA and Architect
  `structured_text` calls. The engineer session and impact prediction keep their CLI route.
  The descriptor has no tools, no workspace and `unattended_use: unverified`.
- Routing requires all of the following:
  - an explicit `preferredBackendKey` and a supervised run;
  - an operational (`production`) Work Order, since research runs need a locked manifest;
  - a positive USD Work Order budget, plus a nonzero token budget when one is set;
  - an active AI connection with auth `api_key_env`, credential reference
    `env:AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY`, `metered_api` billing and a `structured_text`
    model.
- The connection, model, Work Order state, risk and budget are checked again before each
  call. A change after preparation stops the call with `PlanningBackendUnavailable`.
- Each call is bounded to 64 KiB of prompt and schema and 4,096 output tokens. It uses a
  fixed system message ("use only the supplied context; no repository tools"). Since
  ADR-0030, each call also reserves from the workflow budget ledger. Provider token telemetry
  is recorded as `actual`. Monetary cost comes from the connection's pricing, or is
  `unknown`.
- Not live verified: no key is configured on this host and no spend was authorized
  ([PROVIDER_VERIFICATION.md](../PROVIDER_VERIFICATION.md)). The OpenAI-compatible and
  Gemini HTTP adapters are still not wired into the worker.
