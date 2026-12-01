import { afterEach, describe, expect, it } from 'vitest';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  LocalRunner,
  MeteredSessionAdapter,
  meterStructuredCaller,
  validateExecutionMetadata,
  WorkflowBudgetLedger,
  type AgentSessionAdapter,
  type BudgetCostSource,
  type StructuredCaller,
  type UsageItem,
} from '../src/index.ts';
import { createAdvancingClock, createSampleRunRequest, createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * QA2 (independent AI review of ADR-0030 §1/§2): attacks on the workflow budget ledger.
 */

const REPORTED: BudgetCostSource = { kind: 'reported', ref: 'claude-code-cli:total_cost_usd' };
const usd = (amount: string): UsageItem => ({ kind: 'cost', amount, unit: 'USD', measurement: 'estimated', source: 'runner_measurement', phase: 'inference' });
const tokens = (kind: 'input_tokens' | 'output_tokens', amount: string): UsageItem => ({ kind, amount, unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' });

function open(tokenLimit: number | null, costLimit: string | null): WorkflowBudgetLedger {
  return WorkflowBudgetLedger.open({ workflowRef: 'workflow qa2', tokenLimit, costLimit, currency: 'USD' });
}

describe('QA2 workflow budget ledger attacks', () => {
  const repos: TempGitRepo[] = [];
  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
  });

  it('QA2-R4 refuses (or rejects) a reservation whose token estimate is not a finite number', () => {
    const ledger = open(1_000, null);
    // A NaN estimate (e.g. from a non-numeric output allowance) must not slip past the token limit.
    const attempt = () => ledger.reserve({ key: 'a', stage: 'business_analyst', executionId: null, inputTokens: Number.NaN, maxOutputTokens: 500, bounded: true, cost: REPORTED });
    let refused = false;
    try {
      attempt();
    } catch {
      refused = true;
    }
    // Whatever happened to the first call, the 1,000-token limit must still refuse a 1,000,000-token call.
    let laterRefused = false;
    try {
      ledger.reserve({ key: 'b', stage: 'solution_architect', executionId: null, inputTokens: 1_000_000, maxOutputTokens: 0, bounded: true, cost: REPORTED });
    } catch {
      laterRefused = true;
    }
    expect({ nanReservationRefused: refused, remainingTokens: ledger.remainingTokens(), millionTokenCallRefused: laterRefused }).toEqual({
      nanReservationRefused: true,
      remainingTokens: 1_000,
      millionTokenCallRefused: true,
    });
  });

  it('QA2-R5 charges (never forgets) a call whose reported cost is not a normalized decimal', () => {
    const ledger = open(null, '1');
    ledger.reserve({ key: 'call', stage: 'business_analyst', executionId: null, inputTokens: 100, maxOutputTokens: 100, bounded: false, cost: REPORTED });
    let threw: string | null = null;
    try {
      // The call ran and spent money; its backend reported the cost in a non-normalized form.
      ledger.reconcile('call', [tokens('input_tokens', '100'), tokens('output_tokens', '50'), usd('9e-1')]);
    } catch (error) {
      threw = error instanceof Error ? error.name : String(error);
    }
    expect({ threw, status: ledger.entry('call')?.status, remainingCost: ledger.remainingCost() }).toEqual({
      threw: null,
      status: 'reconciled',
      // Unknown or malformed cost is charged what the call could have spent: nothing remains.
      remainingCost: '0',
    });
  });

  it('QA2-R6 records an impact prediction aborted by cancellation as charged, like an aborted session', async () => {
    const repo = createTempGitRepo({ 'package.json': JSON.stringify({ name: 'm', type: 'module' }), 'src/a.mjs': 'export const a = 1;\n' });
    repos.push(repo);
    const request = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const ledger = open(null, '5');

    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    // A CLI prediction call: it was spawned (and may have spent), and is killed when the run aborts;
    // the killed process is reaped a little later, as with a real child process.
    const killedCli: StructuredCaller = (_prompt, _schema, options) =>
      new Promise((_resolve, reject) => {
        markStarted();
        options.signal?.addEventListener('abort', () => setTimeout(() => reject(new Error('claude exited with signal SIGTERM')), 50), { once: true });
      });
    const meter = meterStructuredCaller(killedCli, { ledger, stage: 'impact_prediction', executionId: request.execution_id, cost: REPORTED, maxOutputTokens: 8_000, bounded: false });
    const inner: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async preparePrediction(input) {
        try {
          await meter.caller('predict the impact', {}, { cwd: input.workspaceDir, signal: input.signal });
        } catch {
          return null;
        }
        return null;
      },
      async execute() {
        throw new Error('the session never starts in this test');
      },
    };
    const adapter = new MeteredSessionAdapter(inner, {
      ledger, executionId: request.execution_id, cost: REPORTED, inputTokens: 2_000, outputReserveTokens: 32_000, predictionUsage: () => meter.lastUsage(),
    });

    const controller = new AbortController();
    const running = new LocalRunner({ clock: createAdvancingClock() }).run(request, adapter, {
      repoDir: repo.dir,
      signal: controller.signal,
      workflowBudget: () => ledger.record(),
    });
    await started;
    controller.abort();
    const output = await running;
    expect(output.result.status).toBe('cancelled');
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 200));

    const recorded = output.metadata.enforcement?.workflow_budget;
    const recordedEntry = recorded?.entries.find((e) => e.stage === 'impact_prediction');
    // The ledger itself charges the killed call later (5 USD, remaining_budget) — after the run was recorded.
    expect(ledger.entry(`impact_prediction:${request.execution_id}:1`)).toMatchObject({ status: 'reconciled', charged_cost: '5', basis: 'remaining_budget' });
    // What the run records (and core-api / the workflow result keep) must include that charge.
    expect({ status: recordedEntry?.status, charged_cost: recordedEntry?.charged_cost, total: recorded?.totals.charged_cost }).toEqual({
      status: 'reconciled',
      charged_cost: '5',
      total: '5',
    });
  });

  it('never counts a replayed reconcile twice and refuses after exhaustion (correctly handled)', () => {
    const ledger = open(1_000, '1');
    ledger.reserve({ key: 'a', stage: 'business_analyst', executionId: null, inputTokens: 100, maxOutputTokens: 100, bounded: false, cost: REPORTED });
    ledger.reconcile('a', [tokens('input_tokens', '600'), tokens('output_tokens', '400'), usd('0.2')]);
    ledger.reconcile('a', [tokens('input_tokens', '1'), usd('0.0001')]);
    expect(ledger.snapshot().totals).toMatchObject({ charged_tokens: 1_000, charged_cost: '0.2' });
    expect(ledger.exhausted).toBe(true);
    // Negative or fractional token reports are not counts: the call is charged what it could have used.
    const other = open(10_000, null);
    other.reserve({ key: 'n', stage: 'business_analyst', executionId: null, inputTokens: 10, maxOutputTokens: 10, bounded: false, cost: REPORTED });
    expect(other.reconcile('n', [tokens('input_tokens', '-5000'), tokens('output_tokens', '1')])).toMatchObject({ charged_tokens: 10_000, token_measurement: 'unknown' });
    expect(() => ledger.reserve({ key: 'b', stage: 'solution_architect', executionId: null, inputTokens: 1, maxOutputTokens: 1, bounded: true, cost: REPORTED })).toThrow(/exhausted/);
  });
});
