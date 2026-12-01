import { randomUUID } from 'node:crypto';
import { ApplicationFailure } from '@temporalio/common';
import {
  AnthropicMessagesAdapter,
  candidatesFromRecords,
  GeminiGenerateContentAdapter,
  ModelCallError,
  OPENAI_COMPATIBLE_PRESETS,
  OpenAiCompatibleChatAdapter,
  routeTask,
  toModelSchema,
  toUtcSecondTimestamp,
  usageFromModelTelemetry,
  type ConnectionRecord,
  type DataSensitivity,
  type ExecutionBackend,
  type FetchLike,
  type ModelExecutionAdapter,
  type ModelMessage,
  type OpenAiCompatiblePreset,
  type RiskLevel,
  type StructuredCaller,
  type StructuredCallResult,
} from '@aeos/execution';
import type { ExecutionBackendSummary } from './coreApi.ts';
import { runBudgetsFromWorkOrder } from './executionPolicy.ts';
import type { RoutedBackend } from './types.ts';

/**
 * Supervised HTTP planning (ADR-0022 amendment, generalized by ADR-0038): the Business
 * Analyst and Architect `structured_text` calls may run over a provider's model API
 * instead of a CLI — Anthropic Messages, the OpenAI-compatible presets (OpenAI,
 * DeepSeek, Kimi/Moonshot) or Gemini `generateContent` — under the same rules for every
 * provider: an explicit, supervised request; an operational Work Order; a positive USD
 * budget; a registered backend from `probe-backends --http-planning`; an active,
 * human-managed AI connection with metered billing, a `structured_text` model and the
 * provider's own worker-only key variable; 64 KiB of input and 4,096 output tokens per
 * call; no tools; no fallback. Everything is checked again before each call.
 */

export type HttpPlanningProtocol = 'anthropic_messages' | 'openai_chat_completions' | 'gemini_generate_content';

export interface HttpPlanningProvider {
  backendKey: string;
  /** `provider` of the descriptor and of the AI connection. */
  provider: string;
  displayName: string;
  /** Dedicated worker-only variable holding this provider's planning key (never shared with a CLI). */
  keyEnv: string;
  /** Fixed provider origin: production never sends planning context anywhere else. */
  origin: string;
  /** Descriptor `integration.entrypoint`. */
  endpoint: string;
  protocol: HttpPlanningProtocol;
  preset?: OpenAiCompatiblePreset;
  harnessName: string;
}

function openAiCompatible(backendKey: string, preset: OpenAiCompatiblePreset, displayName: string, keyEnv: string): HttpPlanningProvider {
  const origin = new URL(preset.baseUrl).origin;
  return {
    backendKey, provider: preset.provider, displayName, keyEnv, origin, endpoint: `${preset.baseUrl}/chat/completions`,
    protocol: 'openai_chat_completions', preset, harnessName: `@aeos/execution-${preset.provider}-http-structured`,
  };
}

export const ANTHROPIC_PLANNING_BACKEND = 'anthropic-messages-api';
export const ANTHROPIC_PLANNING_KEY_ENV = 'AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY';

export const HTTP_PLANNING_PROVIDERS: Readonly<Record<string, HttpPlanningProvider>> = Object.freeze({
  [ANTHROPIC_PLANNING_BACKEND]: {
    backendKey: ANTHROPIC_PLANNING_BACKEND, provider: 'anthropic', displayName: 'Anthropic Messages API (structured planning)',
    keyEnv: ANTHROPIC_PLANNING_KEY_ENV, origin: 'https://api.anthropic.com', endpoint: 'https://api.anthropic.com/v1/messages',
    protocol: 'anthropic_messages', harnessName: '@aeos/execution-anthropic-http-structured',
  },
  'openai-chat-completions-api': openAiCompatible('openai-chat-completions-api', OPENAI_COMPATIBLE_PRESETS.openai, 'OpenAI Chat Completions API (structured planning)', 'AEOS_HTTP_PLANNING_OPENAI_API_KEY'),
  'deepseek-chat-completions-api': openAiCompatible('deepseek-chat-completions-api', OPENAI_COMPATIBLE_PRESETS.deepseek, 'DeepSeek Chat Completions API (structured planning)', 'AEOS_HTTP_PLANNING_DEEPSEEK_API_KEY'),
  'kimi-chat-completions-api': openAiCompatible('kimi-chat-completions-api', OPENAI_COMPATIBLE_PRESETS.kimi, 'Kimi (Moonshot) Chat Completions API (structured planning)', 'AEOS_HTTP_PLANNING_KIMI_API_KEY'),
  'gemini-generate-content-api': {
    backendKey: 'gemini-generate-content-api', provider: 'google', displayName: 'Gemini generateContent API (structured planning)',
    keyEnv: 'AEOS_HTTP_PLANNING_GEMINI_API_KEY', origin: 'https://generativelanguage.googleapis.com',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    protocol: 'gemini_generate_content', harnessName: '@aeos/execution-google-http-structured',
  },
});

export const HTTP_PLANNING_BACKENDS: ReadonlyArray<string> = Object.keys(HTTP_PLANNING_PROVIDERS);
/** Every dedicated planning key variable (the worker removes them from its environment at start). */
export const HTTP_PLANNING_KEY_ENVS: ReadonlyArray<string> = Object.values(HTTP_PLANNING_PROVIDERS).map((p) => p.keyEnv);

export const HTTP_PLANNING_MAX_REQUEST_CONTENT_BYTES = 64 * 1024;
export const HTTP_PLANNING_MAX_OUTPUT_TOKENS = 4096;
const SYSTEM_MESSAGE = 'Use only the supplied context. No repository tools are available. State uncertainty when evidence is missing.';

export function isHttpPlanningBackend(key: string | null | undefined): key is string {
  return typeof key === 'string' && Object.hasOwn(HTTP_PLANNING_PROVIDERS, key);
}

function providerFor(key: string): HttpPlanningProvider {
  const provider = isHttpPlanningBackend(key) ? HTTP_PLANNING_PROVIDERS[key] : undefined;
  if (!provider) throw ApplicationFailure.nonRetryable(`"${key}" is not an HTTP planning backend.`, 'PlanningBackendUnavailable');
  return provider;
}

/** Dedicated planning keys present in `env`, by backend key (values never logged). */
export function httpPlanningKeysFromEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const keys: Record<string, string> = {};
  for (const provider of Object.values(HTTP_PLANNING_PROVIDERS)) {
    const value = env[provider.keyEnv]?.trim();
    if (value) keys[provider.backendKey] = value;
  }
  return keys;
}

export function assertHttpPlanningBudget(budget: Record<string, unknown> | null | undefined): void {
  const limits = runBudgetsFromWorkOrder(budget);
  if (limits.currency !== 'USD' || !limits.cost_limit || limits.cost_limit === '0' || limits.token_limit === 0) {
    throw ApplicationFailure.nonRetryable('HTTP planning requires a positive USD Work Order budget and a nonzero token budget when configured.', 'PlanningBackendUnavailable');
  }
}

export function httpPlanningDescriptor(backendKey: string, keyConfigured: boolean): ExecutionBackend {
  const provider = providerFor(backendKey);
  return {
    schema: 'aeos.execution-backend/v1',
    key: provider.backendKey,
    display_name: provider.displayName,
    contract: 'model_execution',
    provider: provider.provider,
    integration: { kind: 'provider_api', entrypoint: provider.endpoint, client_version_verified: null },
    availability: {
      status: keyConfigured ? 'unverified' : 'unavailable',
      reason: keyConfigured
        ? `Planning key ${provider.keyEnv} is configured locally; authentication and execution are unverified.`
        : `Dedicated planning key ${provider.keyEnv} is not configured on this runner.`,
      verified_at: null,
      evidence: [],
    },
    authentication: { methods: ['api_key'], credential_boundary: 'runner_local' },
    execution_modes: ['headless'],
    workspace: { required: false, isolation: ['none'], concurrent_writers: false },
    tools: [],
    events: { structured: true, format: 'json' },
    session: { continuity: 'none', interruption: 'api_cancel' },
    models: { selectable: true, pinned_versions_supported: false },
    usage_telemetry: { tokens: 'actual', cost: 'none', quota_visibility: 'none' },
    limits: [
      { kind: 'input_content_bytes', description: '64 KiB across the planning prompt and model-facing schema.' },
      { kind: 'max_output_tokens', description: '4,096 output tokens per call.' },
    ],
    terms: { unattended_use: 'unverified', notes: 'AEOS allows this planning path on explicitly requested supervised Work Orders only.' },
  };
}

export function anthropicPlanningDescriptor(keyConfigured: boolean): ExecutionBackend {
  return httpPlanningDescriptor(ANTHROPIC_PLANNING_BACKEND, keyConfigured);
}

interface HttpPlanningRouteInput {
  backends: ReadonlyArray<ExecutionBackendSummary>;
  connections: ReadonlyArray<ConnectionRecord>;
  risk: RiskLevel;
  /** The Work Order's data classification (ADR-0040), checked against the connection's ceiling. */
  dataClassification: DataSensitivity;
}

export function routeHttpPlanning(
  input: HttpPlanningRouteInput,
  backendKey: string,
  expectedConnectionKey?: string,
): { backend: RoutedBackend; descriptor: ExecutionBackend; model: string } {
  const reject = (message: string) => ApplicationFailure.nonRetryable(message, 'PlanningBackendUnavailable');
  const provider = providerFor(backendKey);
  const record = input.backends.find((b) => b.key === provider.backendKey);
  const descriptor = record?.descriptor;
  if (!record || !descriptor || descriptor.contract !== 'model_execution' || descriptor.provider !== provider.provider ||
      descriptor.integration.kind !== 'provider_api' || descriptor.integration.entrypoint !== provider.endpoint) {
    throw reject(`Register "${provider.backendKey}" using probe-backends --http-planning before requesting HTTP planning.`);
  }
  const connections = input.connections.filter((c) =>
    c.execution_backend_key === provider.backendKey && c.provider === provider.provider &&
    c.auth_method === 'api_key_env' && c.billing_mode === 'metered_api' && c.credential_ref === `env:${provider.keyEnv}` &&
    Boolean(c.model_defaults.structured_text) && (!expectedConnectionKey || c.key === expectedConnectionKey),
  );
  const decision = routeTask(candidatesFromRecords([record], connections, 'structured_text'), {
    capability: 'structured_text', risk: input.risk, dataClassification: input.dataClassification, unattended: false,
  });
  if (decision.kind === 'refused') {
    throw reject(`HTTP planning on "${provider.backendKey}" requires an eligible metered API connection with a structured_text model and env:${provider.keyEnv}. ${decision.reasons.join(' | ')}`);
  }
  const { candidate, rationale } = decision.primary;
  if (!candidate.connectionKey || !candidate.model) throw reject('HTTP planning requires a bound connection and model.');
  return {
    descriptor,
    model: candidate.model,
    backend: {
      key: candidate.backendKey, connectionKey: candidate.connectionKey, model: candidate.model,
      availabilityStatus: candidate.availability, unattendedUse: candidate.unattendedUse,
      rationale, fallbacks: [], billing: candidate.billing, price: candidate.price,
    },
  };
}

// ------------------------------------------------------------------ pre-send failures (QA3-B1)

const preflightFailures = new WeakSet<object>();

/**
 * Marks a failure that happened before the provider request was sent (input checks, the
 * core-api re-authorization, adapter setup): nothing was spent, so the budget ledger
 * releases the call's reservation instead of charging it.
 */
function preflight(error: unknown): unknown {
  const marked = error !== null && typeof error === 'object' ? error : new Error(String(error));
  preflightFailures.add(marked);
  return marked;
}

export function isHttpPlanningPreflightFailure(error: unknown): boolean {
  return error !== null && typeof error === 'object' && preflightFailures.has(error);
}

function adapterFor(provider: HttpPlanningProvider, descriptor: ExecutionBackend, apiKey: string, timeoutMs: number, fetchFn: FetchLike | undefined): ModelExecutionAdapter {
  const common = {
    descriptor,
    apiKeyEnv: provider.keyEnv,
    env: { [provider.keyEnv]: apiKey },
    timeoutMs,
    ...(fetchFn ? { fetchFn } : {}),
  };
  switch (provider.protocol) {
    case 'anthropic_messages':
      return new AnthropicMessagesAdapter({ ...common, baseUrl: provider.origin });
    case 'openai_chat_completions': {
      const preset = provider.preset as OpenAiCompatiblePreset;
      return new OpenAiCompatibleChatAdapter({ ...common, baseUrl: preset.baseUrl, preset });
    }
    case 'gemini_generate_content':
      return new GeminiGenerateContentAdapter({ ...common, baseUrl: provider.origin });
  }
}

export function createHttpPlanningCaller(options: {
  backendKey: string;
  apiKey: string | undefined;
  timeoutMs: number;
  authorize: () => Promise<{ descriptor: ExecutionBackend; model: string }>;
  fetchFn?: FetchLike;
}): StructuredCaller {
  const provider = providerFor(options.backendKey);
  return async <T>(prompt: string, schema: unknown, call: { signal?: AbortSignal; stablePrefix?: string }): Promise<StructuredCallResult<T>> => {
    let adapter: ModelExecutionAdapter;
    let model: string;
    let outputSchema: Record<string, unknown>;
    // Everything up to the provider request is pre-send: a failure here spends nothing.
    try {
      if (call.signal?.aborted) throw new ModelCallError('execution.cancelled', 'Model call cancelled');
      const apiKey = options.apiKey?.trim();
      if (!apiKey) throw new ModelCallError('credential.missing', `Dedicated planning key ${provider.keyEnv} is not configured`);
      outputSchema = toModelSchema(schema) as Record<string, unknown>;
      if (Buffer.byteLength(prompt + SYSTEM_MESSAGE) + Buffer.byteLength(JSON.stringify(outputSchema)) > HTTP_PLANNING_MAX_REQUEST_CONTENT_BYTES) {
        throw new ModelCallError('input.limit_exceeded', 'Planning input exceeded its 64 KiB content limit');
      }
      const authorized = await options.authorize();
      if (call.signal?.aborted) throw new ModelCallError('execution.cancelled', 'Model call cancelled');
      model = authorized.model;
      adapter = adapterFor(provider, authorized.descriptor, apiKey, options.timeoutMs, options.fetchFn);
    } catch (error) {
      throw preflight(error);
    }
    // Explicit prompt caching (ADR-0033) on the Anthropic protocol: the system text and the prompt's stable
    // prefix (the verified context's governance, chosen by the packet's cache hint) end in cache breakpoints;
    // the Work Order specifics follow. Other providers get the same text without breakpoints.
    const stable = provider.protocol === 'anthropic_messages' && call.stablePrefix && call.stablePrefix.length > 0 &&
      call.stablePrefix.length < prompt.length && prompt.startsWith(call.stablePrefix)
      ? call.stablePrefix
      : null;
    const messages: ModelMessage[] = stable
      ? [
          { role: 'system', content: SYSTEM_MESSAGE, cacheBreakpoint: true },
          { role: 'user', content: stable, cacheBreakpoint: true },
          { role: 'user', content: prompt.slice(stable.length) },
        ]
      : [
          { role: 'system', content: SYSTEM_MESSAGE },
          { role: 'user', content: prompt },
        ];
    const startMs = Date.now();
    const startedAt = toUtcSecondTimestamp(new Date(startMs));
    const result = await adapter.invoke({
      executionId: randomUUID(),
      model,
      messages,
      outputSchema,
      parameters: { max_output_tokens: HTTP_PLANNING_MAX_OUTPUT_TOKENS },
      ...(call.signal ? { signal: call.signal } : {}),
    });
    if (result.stopReason !== 'end_turn' || result.structuredOutput === undefined) {
      throw new ModelCallError('provider.incomplete_output', `HTTP planning ended with "${result.stopReason}" before returning a structured result`);
    }
    const endedAt = toUtcSecondTimestamp(new Date());
    return {
      output: result.structuredOutput as T,
      requestedModel: model,
      resolvedModel: result.telemetry.modelResolved,
      usage: usageFromModelTelemetry(result.telemetry),
      promptCache: result.telemetry.promptCache ?? null,
      sessionId: null,
      startedAt,
      endedAt: Date.parse(endedAt) < Date.parse(startedAt) ? startedAt : endedAt,
      durationMs: Math.max(0, Date.now() - startMs),
    };
  };
}
