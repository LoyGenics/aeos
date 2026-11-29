# Provider verification matrix

Last updated 2026-11-29 against `main` at `a04906a`. Source of the probe facts: ADR-0022 (probes
made on this host on 2026-11-29), ADR-0021 (real Claude sessions), the pilot bundle and
`docs/IMPLEMENTATION_STATUS.md`. W13 did not re-run any probe or live call; the unit-test counts below were re-run.

## Columns

- **Probed**: a command was run against the real provider tooling on this host (login or install state read from an
  official status command, never by logging in).
- **Unit-tested**: the adapter is exercised in CI-style tests against a fake CLI or a local fake HTTP server. This proves
  argument construction, event parsing, telemetry mapping, isolation records and refusals. It proves nothing about the
  real provider.
- **Live**: a recorded real run or call through the AEOS adapter.
- **Status** uses the traceability vocabulary: `LIVE_VERIFIED`, `IMPLEMENTED` (code and tests, never run live),
  `BLOCKED_EXTERNAL` (needs something only the owner can supply).

## Matrix

| Provider | Adapter (code) | Probed | Unit-tested | Live | Status | Reason |
|---|---|---|---|---|---|---|
| **Claude Code CLI** (`claude-code-cli`) | `ClaudeCodeSessionAdapter`, `runClaudeStructured`, `predictImpactWithClaude` | Yes: `claude` 2.1.311, `claude auth status --json` reports logged in (`claude.ai`) | Yes: `claudeCode.test.ts`, `pipeline.test.ts`, worker `activities.test.ts` | Yes: WO-0001 and WO-0002 (2026-11-28/29), medium-risk smoke test, real sandbox session (curl denied, `$HOME` write refused), CEB pilot (4 runs, `claude-sonnet-5-5`) | `LIVE_VERIFIED`, supervised only | `unattended_use` is `unverified` (terms not verified), so every run needs a person. The subscription alias is not a pinned model |
| **Codex CLI** (`codex-cli`) | `CodexCliSessionAdapter`, `runCodexStructured` (built from the documented `codex exec --json` events) | Attempted, failed: npm `@openai/codex` 0.116.0 installed but the platform package's `vendor/aarch64-apple-darwin/codex/` directory is empty (`spawn … ENOENT`); `codex --help`, `codex exec --help` and `codex login status` could not run | Yes: `cliAdapters.test.ts` with a fake CLI | No | `BLOCKED_EXTERNAL` | Broken local install. Even when fixed, Codex's sandbox confines writes and network but not reads, so AEOS refuses Codex-routed Work Orders unless the operator sets `AEOS_CODEX_ALLOW_UNCONFINED_READS=1` |
| **Gemini CLI** (`gemini-cli`) | `GeminiCliSessionAdapter`, `runGeminiStructured` | Yes: `gemini` 0.46.0 present; it has no auth status command, so login is reported `not_reported`. One supervised smoke call exited 41 (`FatalAuthenticationError`), no model output | Yes: `cliAdapters.test.ts` with a fake CLI | No | `BLOCKED_EXTERNAL` | No login usable headless. AEOS never logs in, and sets `NO_BROWSER=true` so a missing login cannot open a sign-in flow |
| **Anthropic Messages API** | `AnthropicMessagesAdapter` (`x-api-key`, `anthropic-version: 2026-10-21`, structured output via `output_config.format`) | No: `ANTHROPIC_API_KEY` is not set on this host (checked by name only) | Yes: `httpModels.test.ts` against a local fake server | No | `BLOCKED_EXTERNAL` for live use | No key, and spending was not authorized. The worker does not route to HTTP adapters yet (GAP C-6.1-02) |
| **OpenAI API** (OpenAI-compatible chat) | `OpenAiCompatibleChatAdapter`, preset `openai` | No: `OPENAI_API_KEY` not set | Yes: `httpModels.test.ts` | No | `BLOCKED_EXTERNAL` for live use | No key |
| **Google Gemini API** | `GeminiGenerateContentAdapter` (`responseJsonSchema`, thinking tokens counted as output) | No: `GEMINI_API_KEY` not set | Yes: `httpModels.test.ts` | No | `BLOCKED_EXTERNAL` for live use | No key |
| **DeepSeek API** | `OpenAiCompatibleChatAdapter`, preset `deepseek` (JSON mode) | No: `DEEPSEEK_API_KEY` not set | Yes: `httpModels.test.ts` | No | `BLOCKED_EXTERNAL` for live use | No key |
| **Kimi / Moonshot API** | `OpenAiCompatibleChatAdapter`, preset `kimi` | No: `MOONSHOT_API_KEY` not set | Yes: `httpModels.test.ts` | No | `BLOCKED_EXTERNAL` for live use | No key |
| **ElevenLabs speech** | `ElevenLabsSpeechAdapter` | No: `ELEVENLABS_API_KEY` not set | Yes: tests against a fake server | No | `BLOCKED_EXTERNAL` for live use | No key; no workflow uses speech |
| **OpenAI image generation** | `OpenAiImageGenerationAdapter` | No (no key) | Yes: tests against a fake server | No | `BLOCKED_EXTERNAL` for live use | No key; no workflow uses images |
| Vision, video, embedding, research | Routing labels only | — | Router tests | — | `IMPLEMENTED` (labels) | No adapter exists |
| Local inference | `local_model` is only an AI connection auth method | — | — | — | not built | No adapter and no local model installed |

**Public data sources (no credentials, not providers).** The Technology Radar and advisory checks read `registry.npmjs.org`, `rubygems.org`, `api.github.com` (60 requests per hour unauthenticated) and `api.osv.dev` (ADR-0023, ADR-0028). These were live verified on 2026-11-29 (repository `aeos`: 50 dependencies, 47 OSV advisory checks, 0 errors; a labelled fixture repository returned 40 real OSV advisories). No owner action is needed.

All blocked rows are blocked on the owner: a reinstall, a login or a key. Nothing here can be unblocked by a code change
alone, and no step below spends provider money or logs in on the owner's behalf.

## Exact unblock steps

Run these from the repository root with core-api running and the development database seeded. After any change, re-probe and
re-register so core-api records the new availability (the probe never marks a CLI `available` on its own):

```bash
pnpm --filter @aeos/workflow-worker cli probe-backends --out ../core-api/tmp/backends.json
(cd services/core-api && bin/rails "aeos:execution_backends:register[tmp/backends.json]")
```

**Codex CLI**
1. Reinstall so the platform binary is present: `npm uninstall -g @openai/codex && npm install -g @openai/codex`, then confirm
   `codex --version` and `codex exec --help` run.
2. Sign in with the official client (`codex login`) and confirm `codex login status`.
3. Decide whether to accept unconfined reads (Codex's shell can read the worker's `.env.local`, `~/.ssh` and CLI logins). If yes,
   start the worker with `AEOS_CODEX_ALLOW_UNCONFINED_READS=1`; if no, Codex stays refused by design.
4. Probe and register (above), then one supervised smoke call:
   `pnpm --filter @aeos/workflow-worker cli smoke-backend --backend codex-cli --supervised` (spends a little quota).
5. After a completed supervised run, mark it available with evidence:
   `cli probe-backends --verified-run <engineer run id> --out …` and register again.

**Gemini CLI**
1. Sign in with the official `gemini` client interactively (your own terminal), or set `GEMINI_API_KEY` in the worker's environment
   (the adapter then isolates `GEMINI_CLI_HOME`). AEOS will not do either for you.
2. Probe and register, then `cli smoke-backend --backend gemini-cli --supervised`. Exit 41 again means the login is still not usable
   headless.
3. After a completed supervised run, `--verified-run` as above.

**API providers (Anthropic, OpenAI, Gemini, DeepSeek, Kimi, ElevenLabs, OpenAI images)**
1. Create a key with the provider and decide a spending limit; export it as the provider's environment variable in the shell that
   starts the process that will use it (the connection stores only a reference such as `env:ANTHROPIC_API_KEY`, never the key).
2. Record the connection on the AI Connections page (auth method `api_key_env`, capabilities, residency, risk and classification
   ceilings, billing mode and pricing).
3. A developer step is still required: the worker routes only to the three CLI backends, so a `model_execution` backend is not used
   until `structured_text` is routed through an HTTP adapter (GAP C-6.1-02). This is the route to unattended use and to a pinned
   model for the research Model Capability track.

**Claude Code unattended use (owner decision)**
Supervised runs work today. Unsupervised runs need either verified terms for unattended subscription use, or an Anthropic API key
used through the HTTP adapter (above). Until then the worker refuses unattended dispatch (`UnattendedDispatchBlocked`).

## Re-verification

After every Claude Code upgrade re-run `AEOS_CLAUDE_SANDBOX_E2E=1 pnpm --filter @aeos/execution test` (invalid sandbox settings are
silently ignored in print mode), and `AEOS_DOCKER_E2E=1` after any Docker or image change.
