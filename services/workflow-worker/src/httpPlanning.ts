import { randomUUID } from 'node:crypto';
import { ApplicationFailure } from '@temporalio/common';
import {
  AnthropicMessagesAdapter,
  candidatesFromRecords,
  ModelCallError,
  routeTask,
  toModelSchema,
  toUtcSecondTimestamp,
  usageFromModelTelemetry,
  type ConnectionRecord,
  type ExecutionBackend,
  type FetchLike,
  type ModelMessage,
  type RiskLevel,
  type StructuredCaller,
  type StructuredCallResult,
} from '@aeos/execution';
import type { ExecutionBackendSummary } from './coreApi.ts';
import { runBudgetsFromWorkOrder } from './executionPolicy.ts';
import type { RoutedBackend } from './types.ts';

export const ANTHROPIC_PLANNING_BACKEND = 'anthropic-messages-api';
export const ANTHROPIC_PLANNING_KEY_ENV = 'AEOS_HTTP_PLANNING_ANTHROPIC_API_KEY';
const ANTHROPIC_ORIGIN = 'https://api.anthropic.com';
const MESSAGES_ENDPOINT = `${ANTHROPIC_ORIGIN}/v1/messages`;
const MAX_REQUEST_CONTENT_BYTES = 64 * 1024;
const MAX_OUTPUT_TOKENS = 4096;
const SYSTEM_MESSAGE = 'Use only the supplied context. No repository tools are available. State uncertainty when evidence is missing.';

export function assertAnthropicPlanningBudget(budget: Record<string, unknown> | null | undefined): void {
  const limits = runBudgetsFromWorkOrder(budget);
  if (limits.currency !== 'USD' || !limits.cost_limit || limits.cost_limit === '0' || limits.token_limit === 0) {
    throw ApplicationFailure.nonRetryable('HTTP planning requires a positive USD Work Order budget and a nonzero token budget when configured.', 'PlanningBackendUnavailable');
  }
}

export function anthropicPlanningDescriptor(keyConfigured: boolean): ExecutionBackend {
  return {
    schema: 'aeos.execution-backend/v1',
    key: ANTHROPIC_PLANNING_BACKEND,
    display_name: 'Anthropic Messages API (structured planning)',
    contract: 'model_execution',
    provider: 'anthropic',
    integration: { kind: 'provider_api', entrypoint: MESSAGES_ENDPOINT, client_version_verified: null },
    availability: {
      status: keyConfigured ? 'unverified' : 'unavailable',
      reason: keyConfigured ? 'Planning key is configured locally; authentication and execution are unverified.' : 'Dedicated planning key is not configured on this runner.',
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

interface AnthropicPlanningRouteInput {
  backends: ReadonlyArray<ExecutionBackendSummary>;
  connections: ReadonlyArray<ConnectionRecord>;
  risk: RiskLevel;
}

export function routeAnthropicPlanning(
  input: AnthropicPlanningRouteInput,
  expectedConnectionKey?: string,
): { backend: RoutedBackend; descriptor: ExecutionBackend; model: string } {
  const reject = (message: string) => ApplicationFailure.nonRetryable(message, 'PlanningBackendUnavailable');
  const record = input.backends.find((b) => b.key === ANTHROPIC_PLANNING_BACKEND);
  const descriptor = record?.descriptor;
  if (!record || !descriptor || descriptor.contract !== 'model_execution' || descriptor.provider !== 'anthropic' ||
      descriptor.integration.kind !== 'provider_api' || descriptor.integration.entrypoint !== MESSAGES_ENDPOINT) {
    throw reject(`Register "${ANTHROPIC_PLANNING_BACKEND}" using probe-backends --http-planning before requesting HTTP planning.`);
  }
  const connections = input.connections.filter((c) =>
    c.execution_backend_key === ANTHROPIC_PLANNING_BACKEND && c.provider === 'anthropic' &&
    c.auth_method === 'api_key_env' && c.billing_mode === 'metered_api' && c.credential_ref === `env:${ANTHROPIC_PLANNING_KEY_ENV}` &&
    Boolean(c.model_defaults.structured_text) && (!expectedConnectionKey || c.key === expectedConnectionKey),
  );
  const decision = routeTask(candidatesFromRecords([record], connections, 'structured_text'), {
    capability: 'structured_text', risk: input.risk, dataClassification: 'internal', unattended: false,
  });
  if (decision.kind === 'refused') {
    throw reject(`Anthropic HTTP planning requires an eligible metered API connection with a structured_text model and env:${ANTHROPIC_PLANNING_KEY_ENV}. ${decision.reasons.join(' | ')}`);
  }
  const { candidate, rationale } = decision.primary;
  if (!candidate.connectionKey || !candidate.model) throw reject('Anthropic HTTP planning requires a bound connection and model.');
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

export function createAnthropicPlanningCaller(options: {
  apiKey: string | undefined;
  timeoutMs: number;
  authorize: () => Promise<{ descriptor: ExecutionBackend; model: string }>;
  fetchFn?: FetchLike;
}): StructuredCaller {
  return async <T>(prompt: string, schema: unknown, call: { signal?: AbortSignal; stablePrefix?: string }): Promise<StructuredCallResult<T>> => {
    if (call.signal?.aborted) throw new ModelCallError('execution.cancelled', 'Model call cancelled');
    if (!options.apiKey?.trim()) throw new ModelCallError('credential.missing', 'Dedicated Anthropic planning key is not configured');
    const outputSchema = toModelSchema(schema) as Record<string, unknown>;
    if (Buffer.byteLength(prompt + SYSTEM_MESSAGE) + Buffer.byteLength(JSON.stringify(outputSchema)) > MAX_REQUEST_CONTENT_BYTES) {
      throw new ModelCallError('input.limit_exceeded', 'Planning input exceeded its 64 KiB content limit');
    }
    const { descriptor, model } = await options.authorize();
    if (call.signal?.aborted) throw new ModelCallError('execution.cancelled', 'Model call cancelled');
    const adapter = new AnthropicMessagesAdapter({
      descriptor,
      apiKeyEnv: ANTHROPIC_PLANNING_KEY_ENV,
      env: { [ANTHROPIC_PLANNING_KEY_ENV]: options.apiKey },
      baseUrl: ANTHROPIC_ORIGIN,
      timeoutMs: options.timeoutMs,
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
    });
    // Explicit prompt caching (ADR-0033): the system text and the prompt's stable prefix (the verified context's
    // governance, chosen by the packet's cache hint) end in cache breakpoints; the Work Order specifics follow.
    const stable = call.stablePrefix && call.stablePrefix.length > 0 && call.stablePrefix.length < prompt.length && prompt.startsWith(call.stablePrefix)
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
      parameters: { max_output_tokens: MAX_OUTPUT_TOKENS },
      ...(call.signal ? { signal: call.signal } : {}),
    });
    if (result.stopReason !== 'end_turn' || result.structuredOutput === undefined) {
      throw new ModelCallError('provider.incomplete_output', `Anthropic planning ended with "${result.stopReason}" before returning a structured result`);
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
