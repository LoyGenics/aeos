import { describe, expect, it } from 'vitest';
import {
  BudgetExhaustedError,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  decimalToMicros,
  MeteredSessionAdapter,
  meterStructuredCaller,
  microsToDecimal,
  sessionUsageOf,
  validateExecutionMetadata,
  WorkflowBudgetLedger,
  type AgentSessionAdapter,
  type AgentSessionContext,
  type BudgetCostSource,
  type StructuredCaller,
  type UsageItem,
} from '../src/index.ts';
import { createSampleRunRequest } from './helpers.ts';

const tokens = (input: number, cached: number, output: number): UsageItem[] => [
  { kind: 'input_tokens', amount: String(input), unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' },
  { kind: 'cached_input_tokens', amount: String(cached), unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' },
  { kind: 'output_tokens', amount: String(output), unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' },
];
const estimatedCost = (usd: string): UsageItem => ({
  kind: 'cost', amount: usd, unit: 'USD', measurement: 'estimated', source: 'runner_measurement', phase: 'inference', rate_card_ref: 'claude-code-cli:total_cost_usd',
});
const unknownTokens: UsageItem[] = [{ kind: 'input_tokens', amount: null, unit: 'tokens', measurement: 'unknown', source: 'runner_measurement', phase: 'inference' }];
const REPORTED: BudgetCostSource = { kind: 'reported', ref: 'claude-code-cli:total_cost_usd' };
const NONE: BudgetCostSource = { kind: 'none', ref: null };

const call = (key: string, stage: 'business_analyst' | 'solution_architect' | 'impact_prediction' = 'business_analyst', cost: BudgetCostSource = REPORTED) => ({
  key, stage, executionId: '0193f3a0-0000-7000-8000-0000000000e1', inputTokens: 1000, maxOutputTokens: 1000, bounded: false, cost,
});

describe('workflow budget ledger (ADR-0030)', () => {
  it('reserves, reconciles with reported usage and refuses the next call once the USD limit is reached', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-1', tokenLimit: null, costLimit: '0.5', currency: 'USD' });
    const ba = ledger.reserve(call('ba:1'));
    expect(ba).toMatchObject({ status: 'reserved', cost_cap: '0.5', reserved_cost: null });
    ledger.reconcile('ba:1', [...tokens(100, 10, 20), estimatedCost('0.3')]);
    expect(ledger.remainingCost()).toBe('0.2');
    ledger.reserve(call('arch:1', 'solution_architect'));
    const arch = ledger.reconcile('arch:1', [...tokens(100, 0, 20), estimatedCost('0.25')]);
    expect(arch).toMatchObject({ status: 'reconciled', charged_cost: '0.25', cost_measurement: 'estimated', basis: 'reported' });
    expect(ledger.exhausted).toBe(true);
    expect(() => ledger.reserve(call('pred:1', 'impact_prediction'))).toThrow(BudgetExhaustedError);
    const record = ledger.record();
    expect(record.state).toBe('exhausted');
    expect(record.refusal).toMatch(/0.55 of 0.5 USD charged/);
    expect(record.entries.map((e) => e.status)).toEqual(['reconciled', 'reconciled', 'refused']);
    expect(record.totals).toMatchObject({ charged_tokens: 250, charged_cost: '0.55', cost_by_measurement: { estimated: '0.55', unknown: '0' } });
  });

  it('refuses a call whose reservation alone would exceed the token limit, before it starts', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-2', tokenLimit: 1500, costLimit: null, currency: 'USD' });
    expect(() => ledger.reserve(call('ba:1'))).toThrow(/needs about 2000 tokens and 1500 of the 1500 token limit remain/);
    expect(ledger.record().entries[0]).toMatchObject({ status: 'refused', charged_tokens: 0, basis: 'not_charged' });
  });

  it('never counts a reconciled, refused or restored record twice', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-3', tokenLimit: 100_000, costLimit: '5', currency: 'USD' });
    ledger.reserve(call('ba:1'));
    ledger.reconcile('ba:1', [...tokens(100, 0, 50), estimatedCost('0.1')]);
    ledger.reconcile('ba:1', [...tokens(9_999, 0, 9_999), estimatedCost('4')]);
    expect(ledger.reserve(call('ba:1')).status).toBe('reconciled');
    expect(ledger.record().totals).toMatchObject({ charged_tokens: 150, charged_cost: '0.1' });

    // A retried activity or replayed history restores the snapshot: the same keys change nothing.
    const restored = WorkflowBudgetLedger.restore(JSON.parse(JSON.stringify(ledger.snapshot())));
    restored.reconcile('ba:1', [...tokens(9_999, 0, 9_999), estimatedCost('4')]);
    expect(restored.record()).toEqual(ledger.record());
  });

  it('charges a call that reports no usage what it could have spent (conservative unknown)', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-4', tokenLimit: 50_000, costLimit: '2', currency: 'USD' });
    ledger.reserve(call('ba:1'));
    const entry = ledger.reconcile('ba:1', unknownTokens);
    expect(entry).toMatchObject({
      charged_tokens: 50_000, token_measurement: 'unknown', charged_cost: '2', cost_measurement: 'unknown', basis: 'remaining_budget',
    });
    expect(ledger.exhausted).toBe(true);
    expect(ledger.record().totals).toMatchObject({ unknown_token_calls: 1, unknown_cost_calls: 1, cost_by_measurement: { unknown: '2' } });
    expect(() => ledger.reserve(call('arch:1', 'solution_architect'))).toThrow(BudgetExhaustedError);
  });

  it('records unknown cost as unknown, never zero, when no USD limit is set', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-5', tokenLimit: null, costLimit: null, currency: 'USD' });
    ledger.reserve(call('ba:1', 'business_analyst', NONE));
    expect(ledger.reconcile('ba:1', tokens(10, 0, 5))).toMatchObject({ charged_tokens: 15, charged_cost: null, cost_measurement: 'unknown' });
    expect(ledger.exhausted).toBe(false);
  });

  it('refuses, under a USD limit, a backend that can neither report nor price its cost', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-6', tokenLimit: null, costLimit: '5', currency: 'USD' });
    expect(() => ledger.reserve(call('ba:1', 'business_analyst', NONE))).toThrow(/reports no cost and has no configured rate/);
    const eur = WorkflowBudgetLedger.open({ workflowRef: 'wf-7', tokenLimit: null, costLimit: '5', currency: 'EUR' });
    expect(() => eur.reserve(call('ba:1'))).toThrow(/EUR limit cannot be checked/);
  });

  it('prices tokens with a configured rate card, and subscriptions at no marginal USD', () => {
    const rate: BudgetCostSource = { kind: 'rate_card', inputPerMTokUsd: 3, outputPerMTokUsd: 15, ref: 'ai_connection:anthropic-planning' };
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-8', tokenLimit: null, costLimit: '1', currency: 'USD' });
    const reserved = ledger.reserve({ ...call('ba:1', 'business_analyst', rate), bounded: true, inputTokens: 10_000, maxOutputTokens: 4096 });
    expect(reserved.reserved_cost).toBe('0.09144');
    expect(ledger.reconcile('ba:1', tokens(1000, 0, 200))).toMatchObject({ charged_cost: '0.006', cost_measurement: 'estimated', basis: 'rate_card' });
    ledger.reserve({ ...call('arch:1', 'solution_architect', rate), bounded: true, inputTokens: 10_000, maxOutputTokens: 4096 });
    // Bounded call without usage: charged its reservation, not the whole remaining budget.
    expect(ledger.reconcile('arch:1', unknownTokens)).toMatchObject({ charged_tokens: 14_096, charged_cost: '0.09144', basis: 'reservation' });

    const sub = WorkflowBudgetLedger.open({ workflowRef: 'wf-9', tokenLimit: null, costLimit: '1', currency: 'USD' });
    sub.reserve(call('ba:1', 'business_analyst', { kind: 'subscription', ref: 'ai_connection:gemini-google-login' }));
    expect(sub.reconcile('ba:1', tokens(10, 0, 5))).toMatchObject({ charged_cost: '0', cost_measurement: 'allocated_subscription', basis: 'subscription' });
  });

  it('prices Anthropic prompt-cache writes and reads at their documented multipliers, conservatively when inconsistent (ADR-0033)', () => {
    const rate: BudgetCostSource = { kind: 'rate_card', inputPerMTokUsd: 4, outputPerMTokUsd: 20, ref: 'ai_connection:anthropic' };
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-cache', tokenLimit: null, costLimit: '10', currency: 'USD' });
    // Caching requested: input reserved at the 5-minute write rate (1000 * 1.25 * 4 + 1000 * 20 = 25000 micro-USD).
    expect(ledger.reserve({ ...call('ba:c', 'business_analyst', rate), bounded: true, promptCaching: true })).toMatchObject({ reserved_cost: '0.025' });
    expect(ledger.reserve({ ...call('ba:p', 'business_analyst', rate), bounded: true })).toMatchObject({ reserved_cost: '0.024' });
    // 100 uncached + 800 written (600 for 5 min, 200 for 1 h) as input, 1000 read: (100 + 600*1.25 + 200*2 + 1000*0.1) * 4 + 50 * 20.
    const write = ledger.reconcile('ba:c', tokens(900, 1000, 50), { promptCache: { pricing: 'anthropic', writeTokens5m: 600, writeTokens1h: 200, readTokens: 1000 } });
    expect(write).toMatchObject({ charged_tokens: 1950, charged_cost: '0.0064', basis: 'rate_card', cost_measurement: 'estimated' });
    // A cache record that disagrees with the token counts: every input token at the 1-hour write rate, reads at full price.
    const bad = ledger.reconcile('ba:p', tokens(900, 1000, 50), { promptCache: { pricing: 'anthropic', writeTokens5m: 0, writeTokens1h: 0, readTokens: 999 } });
    expect(bad).toMatchObject({ charged_cost: '0.0122' });
    // Without a cache record: unchanged pricing (cached input at the full input price).
    ledger.reserve({ ...call('arch:p', 'solution_architect', rate), bounded: true });
    expect(ledger.reconcile('arch:p', tokens(900, 1000, 50))).toMatchObject({ charged_cost: '0.0086' });
  });

  it('converts decimals without floating point drift and rounds up', () => {
    expect(decimalToMicros('0.0000001')).toBe(1);
    expect(decimalToMicros('12.5')).toBe(12_500_000);
    expect(microsToDecimal(12_500_000)).toBe('12.5');
    expect(microsToDecimal(0)).toBe('0');
  });
});

describe('metered calls', () => {
  const fakeCaller = (usage: UsageItem[], seen: Array<string | undefined>): StructuredCaller =>
    async <T>(_prompt: string, _schema: unknown, options: { cwd: string; maxBudgetUsd?: string }) => {
      seen.push(options.maxBudgetUsd);
      return { output: {} as T, resolvedModel: 'm', requestedModel: 'm', usage, sessionId: null, startedAt: '2026-12-01T00:00:00Z', endedAt: '2026-12-01T00:00:01Z', durationMs: 1000 };
    };

  it('passes the remaining USD as the call cap and stops before the call that would exceed the budget', async () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-10', tokenLimit: null, costLimit: '1', currency: 'USD' });
    const seen: Array<string | undefined> = [];
    const metered = meterStructuredCaller(fakeCaller([...tokens(10, 0, 5), estimatedCost('1')], seen), {
      ledger, stage: 'business_analyst', executionId: null, cost: REPORTED, maxOutputTokens: 100, bounded: false,
    });
    await metered.caller('prompt', { type: 'object' }, { cwd: '/tmp' });
    expect(seen).toEqual(['1']);
    await expect(metered.caller('prompt', { type: 'object' }, { cwd: '/tmp' })).rejects.toBeInstanceOf(BudgetExhaustedError);
    expect(seen).toHaveLength(1);
    expect(metered.lastUsage()).toHaveLength(4);
  });

  it('releases a reservation refused before the provider was contacted, and charges a failed call conservatively', async () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-11', tokenLimit: 10_000, costLimit: null, currency: 'USD' });
    const failing = (code: string): StructuredCaller => async () => {
      throw Object.assign(new Error(code), { code });
    };
    const preflight = meterStructuredCaller(failing('credential.missing'), {
      ledger, stage: 'business_analyst', executionId: null, cost: REPORTED, maxOutputTokens: 100, bounded: false,
      isPreflightRefusal: (error) => (error as { code?: string }).code === 'credential.missing',
    });
    await expect(preflight.caller('p', {}, { cwd: '/tmp' })).rejects.toThrow('credential.missing');
    expect(ledger.record().entries[0]).toMatchObject({ status: 'released', charged_tokens: 0 });
    const crash = meterStructuredCaller(failing('backend.process_failed'), {
      ledger, stage: 'solution_architect', executionId: null, cost: REPORTED, maxOutputTokens: 100, bounded: false,
    });
    await expect(crash.caller('p', {}, { cwd: '/tmp' })).rejects.toThrow('backend.process_failed');
    expect(ledger.record().entries[1]).toMatchObject({ status: 'reconciled', charged_tokens: 10_000, basis: 'remaining_budget' });
    expect(ledger.exhausted).toBe(true);
  });

  it('lets a call that settles on abort decide its charge (chargeOnAbort false, QA3-B1)', async () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-12', tokenLimit: null, costLimit: '5', currency: 'USD' });
    const RATE: BudgetCostSource = { kind: 'rate_card', inputPerMTokUsd: 3, outputPerMTokUsd: 15, ref: 'ai_connection:test' };
    // Aborted while still authorizing: the caller rejects with a pre-send failure.
    const notSent = (controller: AbortController): StructuredCaller => async () => {
      controller.abort(new Error('cancelled'));
      throw Object.assign(new Error('cancelled before send'), { code: 'execution.cancelled', preflight: true });
    };
    const options = (stage: 'business_analyst' | 'solution_architect', chargeOnAbort?: boolean) => ({
      ledger, stage, executionId: null, cost: RATE, maxOutputTokens: 4096, bounded: true,
      isPreflightRefusal: (error: unknown) => (error as { preflight?: boolean }).preflight === true,
      ...(chargeOnAbort === undefined ? {} : { chargeOnAbort }),
    });
    const deferred = new AbortController();
    await expect(meterStructuredCaller(notSent(deferred), options('business_analyst', false)).caller('p', {}, { cwd: '/tmp', signal: deferred.signal })).rejects.toThrow('before send');
    expect(ledger.record().entries[0]).toMatchObject({ status: 'released', charged_cost: '0' });
    // Default: the abort charges at once (a killed CLI process reports nothing), whatever the caller says later.
    const immediate = new AbortController();
    await expect(meterStructuredCaller(notSent(immediate), options('solution_architect')).caller('p', {}, { cwd: '/tmp', signal: immediate.signal })).rejects.toThrow('before send');
    expect(ledger.record().entries[1]).toMatchObject({ status: 'reconciled', basis: 'reservation' });
  });

  it('meters the engineer session without counting its prediction twice and caps the request at what remains', async () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-12', tokenLimit: null, costLimit: '5', currency: 'USD' });
    ledger.reserve(call('pred:1', 'impact_prediction'));
    const predictionUsage = [...tokens(10, 0, 5), estimatedCost('1')];
    ledger.reconcile('pred:1', predictionUsage);
    let seenBudget: string | null = null;
    const inner: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute(context) {
        seenBudget = context.request.budgets.cost_limit;
        return {
          status: 'completed', verifiedSummary: 'ok', decisions: [], unresolvedQuestions: [], failure: null,
          model: { provider: 'aeos', requested: 'm', resolved: null, pinned: false }, toolCalls: 1,
          usage: [...tokens(100, 0, 50), estimatedCost('2'), ...predictionUsage],
        };
      },
    };
    const adapter = new MeteredSessionAdapter(inner, {
      ledger, executionId: '0193f3a0-0000-7000-8000-0000000000e4', cost: REPORTED, inputTokens: 500, outputReserveTokens: 1000, predictionUsage: () => predictionUsage,
    });
    const request = createSampleRunRequest({ baseRevision: 'a'.repeat(40) });
    const context: AgentSessionContext = {
      request, workspaceDir: '/tmp', baseRevision: 'a'.repeat(40), allowedTools: [], approvalRequiredTools: [], networkEgress: 'denied', signal: new AbortController().signal,
    };
    await adapter.execute(context);
    expect(seenBudget).toBe('4');
    expect(ledger.record().totals).toMatchObject({ charged_cost: '3', charged_tokens: 165 });
    expect(sessionUsageOf([...predictionUsage], [...predictionUsage, ...predictionUsage])).toEqual(predictionUsage);
  });

  it('fails the run instead of treating a budget-refused prediction as a missing one', async () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-13', tokenLimit: 10, costLimit: null, currency: 'USD' });
    expect(() => ledger.reserve(call('pred:1', 'impact_prediction'))).toThrow(BudgetExhaustedError);
    const inner: AgentSessionAdapter = {
      contract: 'agent_session', descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      preparePrediction: () => null,
      execute: () => Promise.reject(new Error('never')),
    };
    const adapter = new MeteredSessionAdapter(inner, { ledger, executionId: 'x', cost: REPORTED, inputTokens: 1, outputReserveTokens: 1, predictionUsage: () => null });
    await expect(adapter.preparePrediction({ request: createSampleRunRequest({ baseRevision: 'a'.repeat(40) }), workspaceDir: '/tmp', baseRevision: 'a'.repeat(40), signal: new AbortController().signal }))
      .rejects.toBeInstanceOf(BudgetExhaustedError);
  });

  it('produces a ledger record the execution-metadata contract accepts', () => {
    const ledger = WorkflowBudgetLedger.open({ workflowRef: 'wf-14', tokenLimit: 5000, costLimit: '1', currency: 'USD' });
    ledger.reserve(call('ba:1'));
    ledger.reconcile('ba:1', unknownTokens);
    expect(() => ledger.reserve(call('arch:1', 'solution_architect'))).toThrow(BudgetExhaustedError);
    const metadata = {
      schema: 'aeos.execution-metadata/v1', execution_id: '0193f3a0-0000-7000-8000-0000000000e1', started_at: '2026-12-01T00:00:00Z', ended_at: '2026-12-01T00:00:01Z',
      scope: { enterprise_id: '0193f3a0-0000-7000-8000-0000000000aa', company_id: null, company_key: null, agent_handle: 'a', agent_id: null, work_order_id: null },
      backend: { key: 'claude-code-cli', contract: 'agent_session', client_version: null },
      model: { provider: 'anthropic', requested: 'm', resolved: null, pinned: false },
      harness: { name: 'h', version: '1', tools: [], memory_mode: 'none', experience_refs: [], skip_experience: true, standards_lock_digest: null },
      repository: { ref: 'github.com/a/b', revision: 'abcdef1', dirty: false },
      environment: { os: 'darwin', arch: 'arm64', runtimes: [] },
      budgets: { token_limit: 5000, cost_limit: '1', currency: 'USD', max_wall_clock_minutes: 15, max_retries: 0 },
      usage: [],
      research: { data_origin: 'production', experiment_id: null, condition: null, track: null, seed: null },
      enforcement: {
        agent_session: null,
        commands: { isolation: 'none', network: null, workspace_mount: null, image: null, image_digest: null, resources: null, timeout_seconds: null, host_execution_reason: null },
        limits: [],
        workflow_budget: ledger.record(),
      },
    };
    expect(validateExecutionMetadata(metadata)).toEqual([]);
  });
});
