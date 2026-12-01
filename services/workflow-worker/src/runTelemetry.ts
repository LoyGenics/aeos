import type { AgentSessionAdapter, ExecutionMetadata, StructuredCaller, UsageItem, WorkflowBudgetState } from '@aeos/execution';
import { inSpan, meter, SpanKind } from './telemetry.ts';

/**
 * Model-call spans and run metrics of the vertical slice (ADR-0038). Attributes are
 * identifiers and counts only (stage, backend key, model names, token counts, outcome);
 * prompts, outputs and requester text are never read here. With telemetry off every call
 * below is a no-op of the OpenTelemetry API.
 */

type Stage = 'business_analyst' | 'solution_architect' | 'impact_prediction' | 'engineer_session' | 'independent_qa';

function tokens(usage: ReadonlyArray<UsageItem>, kind: UsageItem['kind']): number | undefined {
  const item = usage.find((u) => u.kind === kind && u.amount !== null);
  const value = item?.amount ? Number(item.amount) : NaN;
  return Number.isFinite(value) ? value : undefined;
}

function tokenAttributes(usage: ReadonlyArray<UsageItem>): Record<string, number> {
  const out: Record<string, number> = {};
  const input = tokens(usage, 'input_tokens');
  const cached = tokens(usage, 'cached_input_tokens');
  const output = tokens(usage, 'output_tokens');
  if (input !== undefined) out['aeos.tokens.input'] = input;
  if (cached !== undefined) out['aeos.tokens.cached_input'] = cached;
  if (output !== undefined) out['aeos.tokens.output'] = output;
  return out;
}

/** One span per read-only structured call (planning or impact prediction). */
export function traceStructuredCaller(caller: StructuredCaller, attributes: { stage: Stage; backend: string }): StructuredCaller {
  return <T>(prompt: string, schema: unknown, options: Parameters<StructuredCaller>[2]) =>
    inSpan('aeos.model_call', SpanKind.INTERNAL, { 'aeos.stage': attributes.stage, 'aeos.backend': attributes.backend }, async (span) => {
      const result = await caller<T>(prompt, schema, options);
      span.setAttributes({
        'aeos.outcome': 'completed',
        'aeos.model.requested': result.requestedModel,
        ...(result.resolvedModel ? { 'aeos.model.resolved': result.resolvedModel } : {}),
        ...tokenAttributes(result.usage),
      });
      return result;
    });
}

/** One span around the engineer session (the prediction inside it has its own span). */
export function traceSessionAdapter(adapter: AgentSessionAdapter, backend: string): AgentSessionAdapter {
  const traced: AgentSessionAdapter = {
    contract: adapter.contract,
    descriptor: adapter.descriptor,
    execute: (sessionContext) =>
      inSpan('aeos.agent_session', SpanKind.INTERNAL, { 'aeos.stage': 'engineer_session', 'aeos.backend': backend }, async (span) => {
        const outcome = await adapter.execute(sessionContext);
        span.setAttributes({
          'aeos.outcome': outcome.status,
          'aeos.model.requested': outcome.model.requested,
          ...(outcome.model.resolved ? { 'aeos.model.resolved': outcome.model.resolved } : {}),
          ...(outcome.failure ? { 'aeos.failure_type': outcome.failure.code } : {}),
          ...tokenAttributes(outcome.usage ?? []),
        });
        return outcome;
      }),
  };
  if (adapter.preparePrediction) traced.preparePrediction = adapter.preparePrediction.bind(adapter);
  if (adapter.describeEnforcement) traced.describeEnforcement = adapter.describeEnforcement.bind(adapter);
  return traced;
}

// ------------------------------------------------------------------ metrics

let instruments: ReturnType<typeof createInstruments> | null = null;
let instrumentsMeter: ReturnType<typeof meter> | null = null;

function createInstruments(m: ReturnType<typeof meter>) {
  return {
    runDuration: m.createHistogram('aeos.agent_run.duration', {
      unit: 's',
      description: 'Wall-clock duration of an agent run (planning call, engineer session, independent QA).',
    }),
    tokens: m.createCounter('aeos.model.tokens', {
      unit: '{token}',
      description: 'Model tokens charged to the workflow budget ledger, by stage and measurement class.',
    }),
    cost: m.createCounter('aeos.model.cost', {
      unit: 'USD',
      description: 'Model cost charged to the workflow budget ledger (USD), by stage and measurement class; estimates are not invoices.',
    }),
    budgetExhausted: m.createCounter('aeos.budget.exhausted', {
      unit: '{workflow}',
      description: 'Vertical slices whose workflow budget was exhausted (a call refused or the limit reached).',
    }),
  };
}

/** Instruments of the current global meter provider (re-created if the provider changed, e.g. in tests). */
function current() {
  const m = meter();
  if (!instruments || instrumentsMeter !== m) {
    instruments = createInstruments(m);
    instrumentsMeter = m;
  }
  return instruments;
}

function wallClockSeconds(metadata: Pick<ExecutionMetadata, 'usage'> | null | undefined): number | null {
  const item = metadata?.usage.find((u) => u.kind === 'wall_clock_seconds' && u.amount !== null);
  const value = item?.amount ? Number(item.amount) : NaN;
  return Number.isFinite(value) ? value : null;
}

export interface SliceMetricsInput {
  planningBackend: string;
  engineerBackend: string;
  planningCalls: ReadonlyArray<{ stage: 'business_analyst' | 'solution_architect'; durationMs: number }>;
  engineer?: { status: string; metadata: Pick<ExecutionMetadata, 'usage'> } | null;
  qa?: { status: string; metadata: Pick<ExecutionMetadata, 'usage'> } | null;
  ledger: WorkflowBudgetState | null;
}

/**
 * Records the metrics of one vertical slice once, when it ends (the slice is never
 * retried, so nothing is counted twice). Tokens and cost come from the workflow budget
 * ledger, the same numbers the budget is enforced with.
 */
export function recordSliceMetrics(input: SliceMetricsInput): void {
  const { runDuration, tokens: tokenCounter, cost, budgetExhausted } = current();
  for (const call of input.planningCalls) {
    runDuration.record(call.durationMs / 1000, { 'aeos.stage': call.stage, 'aeos.backend': input.planningBackend, 'aeos.outcome': 'completed' });
  }
  const engineerSeconds = wallClockSeconds(input.engineer?.metadata);
  if (input.engineer && engineerSeconds !== null) {
    runDuration.record(engineerSeconds, { 'aeos.stage': 'engineer_session', 'aeos.backend': input.engineerBackend, 'aeos.outcome': input.engineer.status });
  }
  const qaSeconds = wallClockSeconds(input.qa?.metadata);
  if (input.qa && qaSeconds !== null) {
    runDuration.record(qaSeconds, { 'aeos.stage': 'independent_qa', 'aeos.backend': 'deterministic-local-runner', 'aeos.outcome': input.qa.status });
  }
  if (!input.ledger) return;
  for (const entry of input.ledger.entries) {
    if (entry.status !== 'reconciled') continue;
    if (entry.charged_tokens !== null) {
      tokenCounter.add(entry.charged_tokens, { 'aeos.stage': entry.stage, 'aeos.measurement': entry.token_measurement ?? 'unknown' });
    }
    const usd = entry.charged_cost === null ? NaN : Number(entry.charged_cost);
    if (Number.isFinite(usd)) {
      cost.add(usd, { 'aeos.stage': entry.stage, 'aeos.measurement': entry.cost_measurement ?? 'unknown', 'aeos.cost.basis': entry.basis ?? 'unknown' });
    }
  }
  if (input.ledger.state === 'exhausted') {
    const refused = input.ledger.entries.find((e) => e.status === 'refused');
    const last = [...input.ledger.entries].reverse().find((e) => e.status === 'reconciled');
    budgetExhausted.add(1, { 'aeos.stage': refused?.stage ?? last?.stage ?? 'unknown', 'aeos.refused': Boolean(refused) });
  }
}
