# ADR-0038: Opt-in OpenTelemetry, confined impact-prediction reads and HTTP planning on every model API adapter

- Status: Proposed
- Date: 2026-12-01
- Deciders: Principal Architect (runtime workstream of directive v5.1; integration lead to accept)
- Extends: [ADR-0021](0021-execution-isolation-and-enforced-budgets.md) (session boundary) · [ADR-0022](0022-universal-ai-integration-gateway.md) and its 2026-12-01 amendment (supervised HTTP planning) · [ADR-0030](0030-workflow-budgets-standards-pinning-and-context-limits.md) (workflow budget ledger) · Keeps: STD-OPS-001 (correlation ids, no secrets or prompt content in telemetry)

## Context

Verified facts (this worktree, branched from `codex/aeos-v5` at `fe71faf`, 2026-12-01):

- Neither core-api nor the workflow worker had traces or metrics (GAP C-5.2-11,
  C-20.4-02). Worker requests carried the Temporal workflow id as `X-Correlation-Id`
  (`coreApi.ts`) and core-api stamps it on outbox events; nothing linked a request to
  the activity, workflow or model call behind it, and nothing measured run duration,
  tokens, cost or budget exhaustion outside the per-run execution metadata.
- The impact prediction (`claudePrediction.ts`, wrapped in `routing.ts`) ran Claude Code
  inside the engineer worktree with `--restricted` and read-only tools, but without the
  sandbox settings and credential denies the engineer session gets (GAP E6).
- The supervised HTTP planning route (`httpPlanning.ts`) worked for the Anthropic
  Messages adapter only; the OpenAI-compatible (OpenAI, DeepSeek, Kimi) and Gemini
  adapters in `httpModels.ts` were never called by any workflow (C-6.1-03).
- QA3-B1 (independent AI review): `createAnthropicPlanningCaller` re-authorized the call
  with three core-api requests *after* the ledger reserved it. A transient core-api 503
  there was neither an `ApplicationFailure` nor a pre-send `ModelCallError`, so the meter
  charged the Work Order (0.066093 USD in the reviewer's test) for a call that never left
  the worker. The reviewer's test failed on `fe71faf` and is kept as
  `qa3_http_planning.test.ts`.
- Registry facts checked on 2026-12-01 (rubygems.org, registry.npmjs.org): the Ruby
  OpenTelemetry SDK is `1.13.1` (API `1.11.1`); the JavaScript SDK is `3.1.1`
  (`@opentelemetry/sdk-trace` replaced the deprecated `sdk-trace-base`/`sdk-trace-node`);
  `@temporalio/interceptors-opentelemetry` `1.27.0` (matching the pinned Temporal SDK) still
  depends on the 1.x JavaScript SDK (`sdk-trace-base`/`core`/`resources` `1.30.1`).

## Decision

### 1. Telemetry is off by default and turned on only by standard variables

A signal is exported only when its standard variable names an exporter **explicitly**:
`OTEL_TRACES_EXPORTER` (core-api and worker) or `OTEL_METRICS_EXPORTER` (worker) set to
`otlp` or `console`, and `OTEL_SDK_DISABLED` is not `true`. Endpoint, headers, protocol
and timeouts come from the standard `OTEL_EXPORTER_OTLP_*` variables; `OTEL_SERVICE_NAME`
overrides `aeos-core-api` / `aeos-workflow-worker`. The OpenTelemetry specification
defaults the exporter to `otlp`; AEOS deliberately does not, so an endpoint variable alone
never starts export and no collector is contacted unless an operator asks. Unsupported
values (`zipkin`, lists) fail at start. AEOS adds no collector.

With a signal off, core-api requires no OpenTelemetry code at all (the gems are
`require: false`, the initializer returns), and the worker loads no SDK, registers no
provider, adds no Temporal interceptors and sends no `traceparent`.

### 2. What is traced

- **core-api** (`lib/aeos/telemetry.rb`, `config/initializers/opentelemetry.rb`):
  Rack server spans (Action Pack names them `METHOD /route`, adding `http.route`), Active
  Record spans and PG spans with SQL text **omitted** (`db_statement: :omit`, no SQL
  comment propagation). The Rack span continues the caller's W3C `traceparent`.
- **Worker** (`telemetry.ts`, `telemetrySdk.ts`, `runTelemetry.ts`): Temporal's official
  interceptors (client `StartWorkflow`, workflow `RunWorkflow`/`StartActivity` exported
  from the sandbox through a sink, activity `RunActivity`); one `aeos.model_call` span per
  planning or prediction call and one `aeos.agent_session` span per engineer session
  (stage, backend key, model names, token counts, outcome); one `core-api METHOD` client
  span per control-plane request with a path template (`/api/v1/work_orders/:id`), whose
  W3C `traceparent` is sent **next to** `X-Correlation-Id`. Provider HTTP calls carry no
  trace headers.

### 3. Nothing sensitive leaves in a span: an allow-list at the exporter

Both services sanitize every finished span before any exporter sees it
(`Aeos::Telemetry::SafeSpanExporter`, `SanitizingSpanProcessor`): only allow-listed
attribute keys survive, and only with identifier-shaped values (no whitespace, ≤ 200
characters, no match of the shared `SECRET_PATTERNS`); exception events keep
`exception.type` only; status descriptions and link attributes are dropped; span names
that are not identifier-shaped become `span`. This is the control, not the instrumentation
libraries' own options: the Rack library records `url.query`, `user_agent.original` and
`client.address`, and the Temporal interceptor records error messages and stack traces and
merges the workflow info into workflow spans — all removed. Workflow spans from the
sandbox arrive in the 1.x SDK shape and are normalized by the same processor. Prompts,
model outputs, requester text, credentials and tokens therefore never appear in an
exported span; tests prove it with in-memory exporters behind the production sanitizers.

### 4. Basic metrics (worker, OTel metrics API)

Recorded once when a vertical slice ends (the slice is never retried):
`aeos.agent_run.duration` (histogram, s; stage, backend, outcome), `aeos.model.tokens`
and `aeos.model.cost` (counters from the workflow budget ledger — the numbers the budget
is enforced with — by stage and measurement class; cost in USD, estimates are not
invoices) and `aeos.budget.exhausted` (counter; refused stage). Attribute values are
enumerations and keys only. Names are AEOS-namespaced rather than the GenAI semantic
conventions, which are still in development (STD-OPS-001). core-api records no metrics.

### 5. Impact prediction reads only the worktree (E6)

The Claude prediction call keeps `--restricted`, read-only tools and `--max-budget-usd`
from the ledger, and gains the engineer session's mechanism (`planClaudeReadConfinement`):
`--settings` with the native sandbox (fail closed, egress denied, the whole worktree
write-denied, the built-in credential paths and the worker's secret paths unreadable,
credential variables unset) and `--disallowedTools` Read deny rules
(`Read(~/.ssh/**)`, `Read(//…/.env.local/**)`, …; Read rules also govern Glob and Grep)
for the same paths. The call refuses to start unless its working directory is the
confined worktree. With `AEOS_CLAUDE_BASH_SANDBOX=remove` (no native sandbox on the host)
the settings are omitted, as for the engineer, and the Read rules remain. Codex and Gemini
predictions are unchanged (Codex stays gated by ADR-0021 amendment 1).

### 6. Supervised HTTP planning on every model API adapter (C-6.1-03)

`httpPlanning.ts` is a table of five backends, each with its own fixed origin, registered
descriptor and **dedicated worker-only key variable**:

| Backend key | Adapter | Key variable |
|---|---|---|
| `anthropic-messages-api` | Anthropic Messages | `AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY` |
| `openai-chat-completions-api` | OpenAI-compatible, `openai` preset | `AEOS_HTTP_PLANNING_OPENAI_API_KEY` |
| `deepseek-chat-completions-api` | OpenAI-compatible, `deepseek` preset | `AEOS_HTTP_PLANNING_DEEPSEEK_API_KEY` |
| `kimi-chat-completions-api` | OpenAI-compatible, `kimi` (Moonshot) preset | `AEOS_HTTP_PLANNING_KIMI_API_KEY` |
| `gemini-generate-content-api` | Gemini `generateContent` | `AEOS_HTTP_PLANNING_GEMINI_API_KEY` |

Every rule of the Anthropic amendment now applies per backend: explicit
`--backend <key>` and a supervised run, an operational Work Order, a positive USD budget
(and a nonzero token budget when set), a descriptor from `probe-backends --http-planning`
(which now emits all five, each `unavailable` until its own key is set), an active AI
connection with `api_key_env`, `credential_ref` = `env:<that backend's variable>`, the
backend's provider, `metered_api` billing and a `structured_text` model, all re-checked
before each call; 64 KiB of prompt and schema and 4,096 output tokens per call (each
adapter's own max-token field); a fixed system message; no tools; no retry and no
fallback. A key configured for one provider never enables another, and the CLI keys
(`OPENAI_API_KEY`, `GEMINI_API_KEY`, …) are never used for planning. The worker removes
every planning key variable from its process environment at start.

### 7. Pre-send failures spend nothing (QA3-B1)

Everything the HTTP planning caller does before the provider request is sent — input
checks, the core-api re-authorization, adapter setup, a cancellation noticed there — is
marked pre-send, and the meter releases the reservation (`released`, `charged_cost` 0).
HTTP planning calls also no longer charge at the moment of an abort
(`meterStructuredCaller({ chargeOnAbort: false })`): one HTTP request settles promptly,
and its own outcome decides (sent → reconciled conservatively; not sent → released).
CLI calls keep the immediate charge on abort.

## Dependencies (STD-GEN-005)

| Package | Version | Licence | Why |
|---|---|---|---|
| `opentelemetry-sdk` (+ `opentelemetry-api`, `-common`, `-registry`, `-semantic_conventions`) | 1.13.1 | Apache-2.0 | Ruby tracer provider and processors |
| `opentelemetry-exporter-otlp` (+ `-exporter-otlp-common`, `googleapis-common-protos-types` 1.25.0) | 0.37.0 | Apache-2.0 | OTLP/HTTP export |
| `google-protobuf` (transitive, prebuilt per platform) | 4.36.2 | BSD-3-Clause | OTLP protobuf encoding |
| `opentelemetry-instrumentation-rack`, `-action_pack`, `-active_record`, `-pg` (+ `-base`, `opentelemetry-helpers-sql*`) | 0.32.0, 0.19.0, 0.13.0, 0.37.1 | Apache-2.0 | request and database spans |
| `@opentelemetry/api` | 1.10.0 | Apache-2.0 | tracing and metrics API used by worker code |
| `@opentelemetry/sdk-trace`, `core`, `resources`, `context-async-hooks`, `sdk-metrics` | 3.1.1 | Apache-2.0 | worker providers, W3C propagator, async context |
| `@opentelemetry/exporter-trace-otlp-http`, `exporter-metrics-otlp-http` | 0.301.2 | Apache-2.0 | OTLP/HTTP export |
| `@temporalio/interceptors-opentelemetry` | 1.27.0 | MIT | workflow, activity and client spans; same release as the pinned Temporal SDK |

Alternatives rejected: hand-written Temporal interceptors (the workflow sandbox, sinks and
header propagation are subtle and already maintained upstream); `@opentelemetry/sdk-node`
and `auto-instrumentations-node` (auto-configuration that defaults to export, and many
unrelated instrumentations); `opentelemetry-instrumentation-all` (dozens of gems);
`opentelemetry-instrumentation-rails` (pulls Action View, Active Job and others not used);
structured logs only (no cross-process trace). All packages are maintained by the
OpenTelemetry or Temporal projects.

Supply-chain checks run on 2026-12-01: `bin/bundler-audit` — no vulnerabilities found.
`pnpm audit` — 2 findings. (1) critical `cross-spawn` GHSA-ghv9-86vm-4v8m (Windows batch
files), present before this change through ESLint dev tooling only; no path through the
new packages. (2) moderate GHSA-8988-4f7v-96qf, unbounded memory in the W3C **Baggage**
propagator of `@opentelemetry/core` < 2.8.0, reached only through the interceptor's
pinned 1.30.1 copy, which runs inside the Temporal workflow sandbox when traces are on and
parses the `_tracer-data` header of workflows started by clients with access to the
Temporal namespace (the worker's own propagator is trace-context only, 3.1.1). Accepted
for now: no fixed 1.x release exists, the interceptor has no newer version, and the code
is not loaded at all with traces off. pnpm's supply-chain policy check passed on install;
peer-range warnings remain for the interceptor's 1.x SDK against API 1.10.0.

## Alternatives considered

- **Instrument only through `X-Correlation-Id` and logs:** no timing, no parent/child
  structure, no budget metrics. Rejected.
- **Rely on instrumentation options to keep data out of spans:** each library has
  different knobs and some (the Temporal interceptor) have none for messages. An exporter
  allow-list covers every source the same way. Kept the library options as a first layer.
- **Default exporter `otlp` per the specification:** would send to `localhost:4318` on
  every developer machine. Rejected (off by default is required).
- **Run the prediction in a separate read-only worktree:** a second checkout per run; the
  prediction must describe the exact tree the engineer will change, and the engineer
  worktree is already the only writable directory. Confining reads there was enough.
- **Provider SDKs for the new planning backends:** rejected for the same reasons as
  ADR-0022 (raw `fetch` adapters already exist and are tested).
- **One shared planning key variable:** a key for one provider could reach another's
  endpoint. Rejected; one variable per backend.

## Consequences

- Operators can see a Work Order's workflow, activities, model calls and core-api
  requests as one trace in any OTLP backend, and read run duration, tokens, cost and
  budget exhaustion as metrics, without changing default behaviour.
- core-api tests boot without OpenTelemetry; one test boots the app twice in a
  subprocess to prove the off/on middleware stack. The in-process tracing test marks the
  Action Pack railtie as loaded and wraps the app with the same Rack middleware, because
  a booted test process has a frozen middleware stack.
- Spans carry route templates and ids, not paths with free text; debugging needs the
  correlation id or the run id to find the record in core-api.
- HTTP planning can run on OpenAI, DeepSeek, Kimi or Gemini when an operator configures
  that provider's key, registers the descriptor and creates the connection; it stays
  supervised-only and BA/Architect-only.

## What is NOT claimed

- Nothing here was live verified: no collector received data, no provider key was used,
  no real Claude session ran with the prediction settings (the `AEOS_CLAUDE_SANDBOX_E2E`
  suite was not run), and the Temporal e2e case for tracing
  (`workflowTracing.e2e.test.ts`) was added but **not run** (the integration lead runs the
  Temporal suites). Workflow spans were tested by bundling the workflows with the
  interceptor module, not by running them.
- That Claude Code honours Read deny rules for Glob/Grep, or the sandbox keys, under
  `--restricted` in print mode: documented behaviour, unobserved here. `--restricted` stays
  the primary confinement of the read tools.
- That OpenAI's strict `json_schema` mode accepts AEOS's contract schemas (optional
  properties may be rejected; the call would then fail closed with no fallback), or that
  Gemini's `maxOutputTokens` bounds thinking tokens; the ledger reconciles with reported
  usage either way.
- Any alerting: metrics exist; alerts on run and schedule budgets (C-20.4-02) are not built.
- Metric or trace sampling, retention or cardinality limits beyond the attribute allow-list.

## Revisit when

- `@temporalio/interceptors-opentelemetry` moves to the 2.x/3.x JavaScript SDK (drop the
  1.x span normalization and the accepted baggage advisory).
- A collector is deployed (decide sampling, retention and whether core-api should emit
  metrics too).
- Claude Code changes its permission-rule or sandbox behaviour (re-run the sandbox e2e with
  the prediction argv).
- A provider key is configured for live HTTP planning (record the first supervised run in
  PROVIDER_VERIFICATION.md).

## Amendment: QA4 review fixes (2026-12-01)

An independent AI review (QA4, not a human verification) proved these defects with failing tests; they are fixed.

- **Google credentials in span attributes (QA4-RT-4).** The span filter also rejects any value the worker's own redactor treats as a credential (for example `AIza…` keys and `ya29.` tokens).
- Two HTTP planning exports without a runtime caller (`HTTP_PLANNING_BACKENDS`, `anthropicPlanningDescriptor`) were removed.
