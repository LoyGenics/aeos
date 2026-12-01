import type { ModelExecutionAdapter, ModelExecutionRequest, ModelExecutionResponse, ModelMessage, ModelProviderTelemetry, ModelStopReason, PromptCacheUsage } from './adapters.ts';
import { extractJsonDocument } from './cliProcess.ts';
import { redactSecrets } from './redactor.ts';
import { assertExecutionBackend } from './schemas.ts';
import type { ExecutionBackend, UsageItem } from './types.ts';

/**
 * Direct model API adapters (`model_execution`) over plain `fetch`, one per
 * wire protocol: Anthropic Messages, OpenAI-compatible chat completions
 * (OpenAI, DeepSeek, Kimi/Moonshot presets) and Gemini `generateContent`.
 *
 * Credentials: the adapter holds only the *name* of the environment variable
 * that carries the API key (`apiKeyEnv`, the connection's `credential_ref`) and
 * reads it at call time. The key is sent only in the provider's auth header and
 * never appears in errors, telemetry or logs.
 *
 * Telemetry: token counts are copied from the provider's `usage` block
 * (`actual`, `provider_telemetry`); none of these APIs return a cost, so cost is
 * left to the control plane's rate cards and is never invented here.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class ModelCallError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly retryable: boolean;
  constructor(code: string, message: string, options: { status?: number | null; retryable?: boolean } = {}) {
    super(redactSecrets(message).slice(0, 800));
    this.name = 'ModelCallError';
    this.code = code;
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export interface HttpModelAdapterOptions {
  descriptor: ExecutionBackend;
  /** Name of the environment variable holding the API key (never the key itself). */
  apiKeyEnv: string;
  /** Where the key is read from at call time (default `process.env`). */
  env?: Readonly<Record<string, string | undefined>>;
  baseUrl?: string;
  fetchFn?: FetchLike;
  timeoutMs?: number;
}

const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;

abstract class HttpModelAdapter implements ModelExecutionAdapter {
  readonly contract = 'model_execution' as const;
  readonly descriptor: ExecutionBackend;
  protected readonly options: HttpModelAdapterOptions;

  constructor(options: HttpModelAdapterOptions) {
    assertExecutionBackend(options.descriptor);
    if (options.descriptor.contract !== 'model_execution') {
      throw new Error(`${this.constructor.name} requires a model_execution descriptor, got ${options.descriptor.contract}`);
    }
    if (!ENV_NAME.test(options.apiKeyEnv)) throw new Error('apiKeyEnv must be an environment variable name');
    this.descriptor = structuredClone(options.descriptor);
    this.options = options;
  }

  protected apiKey(): string {
    const value = (this.options.env ?? process.env)[this.options.apiKeyEnv];
    if (!value || value.trim().length === 0) {
      throw new ModelCallError('credential.missing', `Environment variable ${this.options.apiKeyEnv} is not set on this runner`, { retryable: false });
    }
    return value.trim();
  }

  protected async postJson(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal | undefined): Promise<Record<string, unknown>> {
    const fetchFn = this.options.fetchFn ?? ((input, init) => fetch(input, init));
    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 300_000);
    let parsed: unknown;
    let status: number;
    try {
      const response = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
        body: JSON.stringify(body),
        // A redirect could forward provider-specific auth headers to another origin.
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      status = response.status;
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        const retryable = status === 408 || status === 429 || status >= 500;
        if (status >= 300 && status < 400) {
          throw new ModelCallError('provider.redirect_refused', 'Provider returned a redirect; the request was not forwarded', { status });
        }
        const code = status === 401 || status === 403 ? 'provider.auth_failed' : status === 429 ? 'provider.rate_limited' : 'provider.http_error';
        // Provider error bodies may contain the prompt or an echoed credential.
        throw new ModelCallError(code, `Provider returned HTTP ${status}`, { status, retryable });
      }
      parsed = await response.json();
    } catch (error) {
      if (signal?.aborted) throw new ModelCallError('execution.cancelled', 'Model call cancelled');
      if (timeout.aborted) throw new ModelCallError('execution.timed_out', 'Model call timed out', { retryable: true });
      if (error instanceof ModelCallError) throw error;
      if (error instanceof SyntaxError) throw new ModelCallError('provider.invalid_response', 'Provider returned invalid JSON', { retryable: true });
      throw new ModelCallError('provider.unreachable', 'Provider request failed', { retryable: true });
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ModelCallError('provider.invalid_response', 'Provider returned a non-object JSON body', { status, retryable: true });
    }
    return parsed as Record<string, unknown>;
  }

  abstract invoke(request: ModelExecutionRequest): Promise<ModelExecutionResponse>;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

function systemText(messages: ReadonlyArray<ModelMessage>): string | null {
  const parts = messages.filter((m) => m.role === 'system').map((m) => m.content);
  return parts.length > 0 ? parts.join('\n\n') : null;
}

function parseStructured(text: string, request: ModelExecutionRequest): unknown {
  if (!request.outputSchema) return undefined;
  try {
    return extractJsonDocument(text);
  } catch {
    throw new ModelCallError('provider.invalid_structured_output', 'Model reply was not a JSON document', { retryable: true });
  }
}

/** Converts provider telemetry into execution-metadata usage items. */
export function usageFromModelTelemetry(telemetry: ModelProviderTelemetry): UsageItem[] {
  const item = (kind: UsageItem['kind'], value: number | null): UsageItem =>
    value === null
      ? { kind, amount: null, unit: 'tokens', measurement: 'unknown', source: 'runner_measurement', phase: 'inference' }
      : { kind, amount: String(value), unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' };
  return [item('input_tokens', telemetry.inputTokens), item('cached_input_tokens', telemetry.cachedInputTokens), item('output_tokens', telemetry.outputTokens)];
}

// ------------------------------------------------------------------ Anthropic Messages

export const ANTHROPIC_API_VERSION = '2026-10-21';

/** Explicit cache breakpoints the Messages API accepts per request. */
export const ANTHROPIC_MAX_CACHE_BREAKPOINTS = 4;

type AnthropicTextBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } };

function anthropicTextBlock(message: ModelMessage): AnthropicTextBlock {
  return { type: 'text', text: message.content, ...(message.cacheBreakpoint ? { cache_control: { type: 'ephemeral' as const } } : {}) };
}

/**
 * Request content with explicit prompt caching (ADR-0033): the system prompt as text
 * blocks and consecutive same-role messages as one turn of text blocks, with
 * `cache_control: {type: "ephemeral"}` (5-minute TTL) on every block a message marked as
 * the end of a stable prefix. The cache is a prefix match over tools, system and messages.
 */
function anthropicCachedContent(messages: ReadonlyArray<ModelMessage>): { system: AnthropicTextBlock[]; messages: Array<{ role: 'user' | 'assistant'; content: AnthropicTextBlock[] }> } {
  const breakpoints = messages.filter((m) => m.cacheBreakpoint).length;
  if (breakpoints > ANTHROPIC_MAX_CACHE_BREAKPOINTS) {
    throw new ModelCallError('input.invalid', `At most ${ANTHROPIC_MAX_CACHE_BREAKPOINTS} cache breakpoints are allowed per request, got ${breakpoints}`);
  }
  const system = messages.filter((m) => m.role === 'system').map(anthropicTextBlock);
  const turns: Array<{ role: 'user' | 'assistant'; content: AnthropicTextBlock[] }> = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    const last = turns.at(-1);
    if (last && last.role === message.role) last.content.push(anthropicTextBlock(message));
    else turns.push({ role: message.role, content: [anthropicTextBlock(message)] });
  }
  return { system, messages: turns };
}

/**
 * Prompt-cache usage from an Anthropic `usage` block, or null when the response does not
 * report both cache fields. Writes whose TTL split is missing or inconsistent are
 * attributed to the 1-hour TTL, the higher price (never under-charged).
 */
function anthropicPromptCache(usage: Record<string, unknown>): PromptCacheUsage | null {
  const writes = num(usage['cache_creation_input_tokens']);
  const reads = num(usage['cache_read_input_tokens']);
  if (writes === null || reads === null) return null;
  const split = (usage['cache_creation'] ?? null) as Record<string, unknown> | null;
  const fiveMinutes = split ? num(split['ephemeral_5m_input_tokens']) : null;
  const oneHour = split ? num(split['ephemeral_1h_input_tokens']) : null;
  if (fiveMinutes !== null && oneHour !== null && fiveMinutes + oneHour === writes) {
    return { pricing: 'anthropic', writeTokens5m: fiveMinutes, writeTokens1h: oneHour, readTokens: reads };
  }
  return { pricing: 'anthropic', writeTokens5m: 0, writeTokens1h: writes, readTokens: reads };
}

/**
 * `POST /v1/messages` with `x-api-key` and `anthropic-version: 2026-10-21`.
 * Structured output uses `output_config.format` (`json_schema`); effort maps to
 * `output_config.effort`. Sampling parameters are never sent (the 2026-10-21
 * API version rejects them). Messages marked `cacheBreakpoint` get explicit
 * `cache_control` blocks; cache writes and reads are reported in the telemetry.
 */
export class AnthropicMessagesAdapter extends HttpModelAdapter {
  async invoke(request: ModelExecutionRequest): Promise<ModelExecutionResponse> {
    const base = (this.options.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '');
    const outputConfig: Record<string, unknown> = {};
    if (request.outputSchema) outputConfig['format'] = { type: 'json_schema', schema: request.outputSchema };
    const effort = request.parameters?.effort;
    if (typeof effort === 'string') outputConfig['effort'] = effort;
    const cached = request.messages.some((m) => m.cacheBreakpoint) ? anthropicCachedContent(request.messages) : null;
    const system = cached ? (cached.system.length > 0 ? cached.system : null) : systemText(request.messages);
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: request.parameters?.max_tokens ?? request.parameters?.max_output_tokens ?? 16_000,
      messages: cached ? cached.messages : request.messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content })),
      ...(system ? { system } : {}),
      ...(Object.keys(outputConfig).length > 0 ? { output_config: outputConfig } : {}),
      ...(request.parameters?.stop ? { stop_sequences: [request.parameters.stop] } : {}),
    };
    const json = await this.postJson(`${base}/v1/messages`, { 'x-api-key': this.apiKey(), 'anthropic-version': ANTHROPIC_API_VERSION }, body, request.signal);
    const content = Array.isArray(json['content']) ? (json['content'] as Array<Record<string, unknown>>) : [];
    const text = content.filter((b) => b['type'] === 'text' && typeof b['text'] === 'string').map((b) => b['text'] as string).join('');
    const usage = (json['usage'] ?? {}) as Record<string, unknown>;
    const input = num(usage['input_tokens']);
    const cacheWrite = num(usage['cache_creation_input_tokens']);
    const stop = String(json['stop_reason'] ?? '');
    const stopReason: ModelStopReason =
      stop === 'end_turn' || stop === 'max_tokens' || stop === 'stop_sequence' || stop === 'tool_use' || stop === 'refusal'
        ? stop
        : stop === 'pause_turn'
          ? 'paused'
          : 'error';
    return {
      text,
      ...(stopReason === 'end_turn' && request.outputSchema ? { structuredOutput: parseStructured(text, request) } : {}),
      stopReason,
      telemetry: {
        modelRequested: request.model,
        modelResolved: typeof json['model'] === 'string' ? json['model'] : null,
        pinned: false,
        // Cache writes are billed input (at a premium, see promptCache); cache reads are reported separately.
        inputTokens: input === null ? null : input + (cacheWrite ?? 0),
        outputTokens: num(usage['output_tokens']),
        cachedInputTokens: num(usage['cache_read_input_tokens']),
        providerCost: null,
        promptCache: anthropicPromptCache(usage),
      },
    };
  }
}

// ------------------------------------------------------------------ OpenAI-compatible chat completions

export interface OpenAiCompatiblePreset {
  provider: string;
  baseUrl: string;
  /** OpenAI's current models take `max_completion_tokens`; DeepSeek and Kimi take `max_tokens`. */
  maxTokensField: 'max_tokens' | 'max_completion_tokens';
  /** `json_schema` (strict schema) or `json_object` (JSON mode; the schema goes into the system prompt). */
  structuredOutput: 'json_schema' | 'json_object';
}

export const OPENAI_COMPATIBLE_PRESETS: Readonly<Record<'openai' | 'deepseek' | 'kimi', OpenAiCompatiblePreset>> = {
  openai: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', maxTokensField: 'max_completion_tokens', structuredOutput: 'json_schema' },
  deepseek: { provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', maxTokensField: 'max_tokens', structuredOutput: 'json_object' },
  kimi: { provider: 'moonshot', baseUrl: 'https://api.moonshot.ai/v1', maxTokensField: 'max_tokens', structuredOutput: 'json_object' },
};

export interface OpenAiCompatibleOptions extends HttpModelAdapterOptions {
  preset: OpenAiCompatiblePreset;
}

/** `POST {baseUrl}/chat/completions` with a bearer key, for OpenAI-compatible providers. */
export class OpenAiCompatibleChatAdapter extends HttpModelAdapter {
  private readonly preset: OpenAiCompatiblePreset;

  constructor(options: OpenAiCompatibleOptions) {
    super(options);
    this.preset = options.preset;
  }

  async invoke(request: ModelExecutionRequest): Promise<ModelExecutionResponse> {
    const base = (this.options.baseUrl ?? this.preset.baseUrl).replace(/\/+$/, '');
    const messages = request.messages.map((m) => ({ role: m.role, content: m.content }));
    let responseFormat: Record<string, unknown> | undefined;
    if (request.outputSchema) {
      if (this.preset.structuredOutput === 'json_schema') {
        responseFormat = { type: 'json_schema', json_schema: { name: 'aeos_output', schema: request.outputSchema, strict: true } };
      } else {
        responseFormat = { type: 'json_object' };
        messages.unshift({ role: 'system', content: `Reply with one JSON object that validates against this JSON Schema: ${JSON.stringify(request.outputSchema)}` });
      }
    }
    const maxTokens = request.parameters?.max_tokens ?? request.parameters?.max_output_tokens;
    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      ...(maxTokens !== undefined ? { [this.preset.maxTokensField]: maxTokens } : {}),
      ...(responseFormat ? { response_format: responseFormat } : {}),
      ...(typeof request.parameters?.reasoning_effort === 'string' ? { reasoning_effort: request.parameters.reasoning_effort } : {}),
      ...(request.parameters?.seed !== undefined ? { seed: request.parameters.seed } : {}),
      ...(request.parameters?.stop ? { stop: request.parameters.stop } : {}),
    };
    const json = await this.postJson(`${base}/chat/completions`, { authorization: `Bearer ${this.apiKey()}` }, body, request.signal);
    const choice = (Array.isArray(json['choices']) ? (json['choices'][0] as Record<string, unknown> | undefined) : undefined) ?? {};
    const message = (choice['message'] ?? {}) as Record<string, unknown>;
    const text = typeof message['content'] === 'string' ? message['content'] : '';
    const finish = String(choice['finish_reason'] ?? '');
    const stopReason: ModelStopReason =
      finish === 'stop' ? 'end_turn' : finish === 'length' ? 'max_tokens' : finish === 'tool_calls' ? 'tool_use' : finish === 'content_filter' ? 'refusal' : 'error';
    const usage = (json['usage'] ?? {}) as Record<string, unknown>;
    const prompt = num(usage['prompt_tokens']);
    // OpenAI: prompt_tokens_details.cached_tokens; DeepSeek: prompt_cache_hit_tokens; Kimi: cached_tokens.
    const details = (usage['prompt_tokens_details'] ?? {}) as Record<string, unknown>;
    const cached = num(details['cached_tokens']) ?? num(usage['prompt_cache_hit_tokens']) ?? num(usage['cached_tokens']);
    return {
      text,
      ...(stopReason === 'end_turn' && request.outputSchema ? { structuredOutput: parseStructured(text, request) } : {}),
      stopReason,
      telemetry: {
        modelRequested: request.model,
        modelResolved: typeof json['model'] === 'string' ? json['model'] : null,
        pinned: false,
        // prompt_tokens includes cached tokens; report uncached input only when the cached share is known.
        inputTokens: prompt === null ? null : cached === null ? prompt : Math.max(0, prompt - cached),
        outputTokens: num(usage['completion_tokens']),
        cachedInputTokens: cached,
        providerCost: null,
      },
    };
  }
}

// ------------------------------------------------------------------ Gemini generateContent

/** `POST {baseUrl}/v1beta/models/{model}:generateContent` with `x-goog-api-key`. */
export class GeminiGenerateContentAdapter extends HttpModelAdapter {
  async invoke(request: ModelExecutionRequest): Promise<ModelExecutionResponse> {
    const base = (this.options.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    const system = systemText(request.messages);
    const generationConfig: Record<string, unknown> = {};
    const maxTokens = request.parameters?.max_output_tokens ?? request.parameters?.max_tokens;
    if (maxTokens !== undefined) generationConfig['maxOutputTokens'] = maxTokens;
    if (request.outputSchema) {
      generationConfig['responseMimeType'] = 'application/json';
      generationConfig['responseJsonSchema'] = request.outputSchema;
    }
    if (typeof request.parameters?.thinking_budget === 'number') generationConfig['thinkingConfig'] = { thinkingBudget: request.parameters.thinking_budget };
    if (request.parameters?.stop) generationConfig['stopSequences'] = [request.parameters.stop];
    const body: Record<string, unknown> = {
      contents: request.messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    };
    const url = `${base}/v1beta/models/${encodeURIComponent(request.model)}:generateContent`;
    const json = await this.postJson(url, { 'x-goog-api-key': this.apiKey() }, body, request.signal);
    const candidate = (Array.isArray(json['candidates']) ? (json['candidates'][0] as Record<string, unknown> | undefined) : undefined) ?? {};
    const parts = ((candidate['content'] as { parts?: unknown } | undefined)?.parts ?? []) as Array<Record<string, unknown>>;
    const text = parts.filter((p) => typeof p['text'] === 'string' && p['thought'] !== true).map((p) => p['text'] as string).join('');
    const finish = String(candidate['finishReason'] ?? '');
    const stopReason: ModelStopReason =
      finish === 'STOP'
        ? 'end_turn'
        : finish === 'MAX_TOKENS'
          ? 'max_tokens'
          : ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(finish)
            ? 'refusal'
            : 'error';
    const usage = (json['usageMetadata'] ?? {}) as Record<string, unknown>;
    const prompt = num(usage['promptTokenCount']);
    const cached = num(usage['cachedContentTokenCount']);
    const candidates = num(usage['candidatesTokenCount']);
    const thoughts = num(usage['thoughtsTokenCount']);
    return {
      text,
      ...(stopReason === 'end_turn' && request.outputSchema ? { structuredOutput: parseStructured(text, request) } : {}),
      stopReason,
      telemetry: {
        modelRequested: request.model,
        modelResolved: typeof json['modelVersion'] === 'string' ? json['modelVersion'] : null,
        pinned: false,
        inputTokens: prompt === null ? null : Math.max(0, prompt - (cached ?? 0)),
        // Thinking tokens are billed as output.
        outputTokens: candidates === null ? null : candidates + (thoughts ?? 0),
        cachedInputTokens: cached ?? (prompt === null ? null : 0),
        providerCost: null,
      },
    };
  }
}
