# Provider verification matrix

Last updated 2026-12-01 for the v1.0 release candidate. The local `cli probe-backends` run checked installed CLI versions and
login status, and the integration session re-checked PATH, environment variable names and the
Antigravity bundle later that day. Neither started a model session. Prior AEOS model calls are recorded in ADR-0021,
ADR-0022, the pilot bundle and [implementation status](IMPLEMENTATION_STATUS.md).

## Columns

- **Probed**: a command was run against the real provider tooling on this host (login or install state read from an
  official status command, never by logging in).
- **Unit-tested**: the adapter is exercised in CI-style tests against a fake CLI or a local fake HTTP server. This proves
  argument construction, event parsing, telemetry mapping, isolation records and refusals. It proves nothing about the
  real provider.
- **Live**: a recorded real run or call through the AEOS adapter.
- **Status** uses the traceability vocabulary: `LIVE_VERIFIED`, `IMPLEMENTED` (code and tests, never run live),
  `BLOCKED_EXTERNAL` (needs something only the owner can supply), `UNAVAILABLE` (no officially supported
  integration exists, so AEOS has no adapter and will not add one through undocumented means).

## Matrix

| Provider | Adapter (code) | Probed | Unit-tested | Live | Status | Reason |
|---|---|---|---|---|---|---|
| **Claude Code CLI** (`claude-code-cli`) | `ClaudeCodeSessionAdapter`, `runClaudeStructured`, `predictImpactWithClaude` | 2.1.330 starts and `claude auth status --json` reports `claude.ai` login | `claudeCode.test.ts`, `pipeline.test.ts`, worker `activities.test.ts` | WO-0001, WO-0002, medium-risk smoke, real sandbox session and CEB pilot on earlier CLI versions | `LIVE_VERIFIED` on recorded earlier runs, supervised only | Current-version sandbox smoke remains due. Unattended-use terms are unverified, and the subscription alias can drift |
| **Codex CLI** (`codex-cli`) | `CodexCliSessionAdapter`, `runCodexStructured` | An earlier probe on 2026-12-01 found a bundled `0.171.0-alpha.13.2` with a ChatGPT login. Later that day the integration session found no `codex` on PATH; the only binary on the host was in a VS Code extension cache (`0.163.0`), which is not an official install for AEOS | `cliAdapters.test.ts` with a fake CLI | No | `BLOCKED_EXTERNAL` for live use | Needs an official install on the worker PATH and an environment whose reads are confined (ADR-0021). No Work Order was routed to it |
| **Gemini CLI** (`gemini-cli`) | `GeminiCliSessionAdapter`, `runGeminiStructured` | 0.46.0 starts. There is no official login status command, so login is `not_reported`. The 2026-11-29 supervised smoke call exited 41 (`FatalAuthenticationError`) | `cliAdapters.test.ts` with a fake CLI | No | `BLOCKED_EXTERNAL` | Headless login remains unverified. The adapter sets `NO_BROWSER=true` |
| **Antigravity** | None | `Antigravity.app` 2.36.0 is installed. Its bundle holds desktop helpers and a language server, but no documented headless agent CLI | None | No | `UNAVAILABLE` | No officially supported integration was found. Driving the bundled helpers would be an undocumented access method, so AEOS does not use them |
| **Anthropic Messages API** (`anthropic-messages-api`) | `AnthropicMessagesAdapter` with structured output and explicit prompt caching (ADR-0033) | The dedicated worker key `AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY` is unset in the checked environment | `httpModels.test.ts`, `httpPlanningProviders.test.ts` and workflow worker tests with a fake API | No | Integrated for explicit supervised planning, `BLOCKED_EXTERNAL` for live use | Requires operator key configuration, an active AI Connection with a model and approved spend. Real cache reads are unverified |
| **OpenAI API** (`openai-chat-completions-api`) | `OpenAiCompatibleChatAdapter`, preset `openai`; supervised HTTP planning (ADR-0038) | No: `AEOS_HTTP_PLANNING_OPENAI_API_KEY` not set | `httpModels.test.ts`, `httpPlanningProviders.test.ts` | No | Integrated for supervised planning, `BLOCKED_EXTERNAL` for live use | No key. Strict `json_schema` mode may reject optional properties; the call then fails closed |
| **Google Gemini API** (`gemini-generate-content-api`) | `GeminiGenerateContentAdapter` (`responseJsonSchema`, thinking tokens counted as output); supervised HTTP planning | No: `AEOS_HTTP_PLANNING_GEMINI_API_KEY` not set | `httpModels.test.ts`, `httpPlanningProviders.test.ts` | No | Integrated for supervised planning, `BLOCKED_EXTERNAL` for live use | No key |
| **DeepSeek API** (`deepseek-chat-completions-api`) | `OpenAiCompatibleChatAdapter`, preset `deepseek` (JSON mode); supervised HTTP planning | No: `AEOS_HTTP_PLANNING_DEEPSEEK_API_KEY` not set | `httpModels.test.ts`, `httpPlanningProviders.test.ts` | No | Integrated for supervised planning, `BLOCKED_EXTERNAL` for live use | No key |
| **Kimi / Moonshot API** (`kimi-chat-completions-api`) | `OpenAiCompatibleChatAdapter`, preset `kimi`; supervised HTTP planning | No: `AEOS_HTTP_PLANNING_KIMI_API_KEY` not set | `httpModels.test.ts`, `httpPlanningProviders.test.ts` | No | Integrated for supervised planning, `BLOCKED_EXTERNAL` for live use | No key |
| **ElevenLabs speech** | `ElevenLabsSpeechAdapter` | No: `ELEVENLABS_API_KEY` not set | Yes: tests against a fake server | No | `BLOCKED_EXTERNAL` for live use | No key; no workflow uses speech |
| **OpenAI image generation** | `OpenAiImageGenerationAdapter` | No (no key) | Yes: tests against a fake server | No | `BLOCKED_EXTERNAL` for live use | No key; no workflow uses images |
| Vision, video, embedding, research | Routing labels only | — | Router tests | — | `IMPLEMENTED` (labels) | No adapter exists |
| Local inference | `local_model` is only an AI connection auth method | — | — | — | not built | No adapter and no local model installed |

**Public data sources (no credentials, not providers).** The Technology Radar and advisory checks read `registry.npmjs.org`, `rubygems.org`, `api.github.com` (60 requests per hour unauthenticated) and `api.osv.dev` (ADR-0023, ADR-0028). These were live verified on 2026-11-29 (repository `aeos`: 50 dependencies, 47 OSV advisory checks, 0 errors; a labelled fixture repository returned 40 real OSV advisories). No owner action is needed.

Readiness depends on provider installation, authentication, permitted use and a suitable
boundary for the selected operation. The local probe neither dispatches a model nor certifies
an installed login as live verified.

## Exact unblock steps

Run these from the repository root with core-api running and the development database seeded. After any change, re-probe and
re-register so core-api records the new availability (the probe never marks a CLI `available` on its own):

```bash
pnpm --filter @aeos/workflow-worker cli probe-backends --out ../core-api/tmp/backends.json
(cd services/core-api && bin/rails "aeos:execution_backends:register[tmp/backends.json]")
```

**Codex CLI**
1. Confirm worker PATH resolves the intended `codex` binary with `codex --version`,
   `codex exec --help` and `codex login status`.
2. Provision a dedicated environment where read access is limited to approved content and
   provide supervised authorization and quota for the smoke test. Review the existing
   unconfined-read setting in ADR-0021 before enabling this route.
3. Probe and register, then run `pnpm --filter @aeos/workflow-worker cli smoke-backend
   --backend codex-cli --supervised` in that isolated environment. Record the result and
   confirm the sandbox and host-credential boundary before a Work Order is dispatched.
4. After a completed supervised Work Order, register `--verified-run <engineer run id>` evidence.

**Gemini CLI**
1. Sign in with the official `gemini` client interactively (your own terminal), or set `GEMINI_API_KEY` in the worker's environment
   (the adapter then isolates `GEMINI_CLI_HOME`). AEOS will not do either for you.
2. Probe and register, then `cli smoke-backend --backend gemini-cli --supervised`. Exit 41 again means the login is still not usable
   headless.
3. After a completed supervised run, `--verified-run` as above.

**Anthropic HTTP planning**
1. Choose and authorize a provider spend limit and model. Set the worker-only environment
   variable `AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY` through the local secrets mechanism.
2. Run `pnpm --filter @aeos/workflow-worker cli probe-backends --http-planning --out
   ../core-api/tmp/http-planning.json` and register `tmp/http-planning.json` via the same
   Rails task above. This is a configuration probe and emits the HTTP descriptor as `unverified`.
3. In AI Connections create the human-managed `anthropic-messages-api` connection with
   auth mode `api_key_env`, credential reference `env:AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY`,
   capability `structured_text`, a model and appropriate risk/classification policy.
4. Start a supervised, approved sandbox Work Order with `cli start-run … --supervised
   --backend anthropic-messages-api`. The BA and Architect make bounded structured calls to
   Anthropic. Engineer and impact prediction keep their CLI route. Capture model, token usage,
   provider result and the control-plane run IDs. Use provider-side cost limits for this probe.

The same steps apply to every HTTP planning backend; replace the key variable and backend key
(`openai-chat-completions-api` → `AEOS_HTTP_PLANNING_OPENAI_API_KEY`, `deepseek-chat-completions-api`
→ `…_DEEPSEEK_…`, `kimi-chat-completions-api` → `…_KIMI_…`, `gemini-generate-content-api` → `…_GEMINI_…`).
Each key is worker-only and never shared with a CLI. Speech and image adapters still have no workflow
consumer. Impact prediction now runs with the engineer session's sandbox and Read deny rules (ADR-0038).

**Claude Code unattended use (owner decision)**
The CLI Work Order dispatch gate requires supervision unless the backend has verified availability
and permitted unattended use. The Anthropic HTTP planning route also requires supervision. An
API key for planning does not grant unattended CLI engineering.

## Re-verification

After every Claude Code upgrade re-run `AEOS_CLAUDE_SANDBOX_E2E=1 pnpm --filter @aeos/execution test` (invalid sandbox settings are
silently ignored in print mode), and `AEOS_DOCKER_E2E=1` after any Docker or image change.
