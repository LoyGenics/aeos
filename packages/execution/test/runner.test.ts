import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkExecutionMetadata, scanSecrets } from '@aeos/contracts';
import {
  activeWorktreeExecutionIds,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  InMemoryPredictionReceiptStore,
  LocalRunner,
  PREDICTION_REQUIRED_ERROR_CODE,
  toUtcSecondTimestamp,
  validateAgentRunResult,
  validateExecutionMetadata,
  type AgentSessionAdapter,
  type ImpactPrediction,
} from '../src/index.ts';
import {
  createAdvancingClock,
  createSampleRunRequest,
  createTempGitRepo,
  createValidPredictionForRequest,
  type TempGitRepo,
} from './helpers.ts';

function makeBillingRepo(): TempGitRepo {
  return createTempGitRepo({
    'package.json': JSON.stringify({ name: 'billing-service', type: 'module' }, null, 2),
    'src/billing.mjs': [
      'export function applyDiscountCents(subtotalCents, percent) {',
      '  // Bug: truncates instead of rounding',
      '  return subtotalCents - Math.floor((subtotalCents * percent) / 100);',
      '}',
      '',
    ].join('\n'),
    'test/billing.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { applyDiscountCents } from '../src/billing.mjs';",
      '',
      "test('rounds discount cleanly to nearest cent', () => {",
      '  assert.equal(applyDiscountCents(999, 10), 899);',
      '});',
      '',
    ].join('\n'),
  });
}

describe('LocalRunner: Pre-action Prediction Gate, verification, redaction, and cancellation', () => {
  const repos: TempGitRepo[] = [];

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.cleanup();
    }
  });

  it('rejects medium-risk run without a sealed pre-action impact prediction BEFORE mutating workspace', async () => {
    const repo = makeBillingRepo();
    repos.push(repo);

    let executeInvoked = false;
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute() {
        executeInvoked = true;
        return {
          status: 'completed',
          verifiedSummary: 'Should never run.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 1,
        };
      },
    };

    const runner = new LocalRunner({ clock: createAdvancingClock() });
    const request = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });

    const output = await runner.run(request, adapter, { repoDir: repo.dir });

    expect(executeInvoked).toBe(false);
    expect(output.result.status).toBe('blocked');
    expect(output.result.failure?.code).toBe(PREDICTION_REQUIRED_ERROR_CODE);
    expect(output.result.workspace_outcome).toBeNull();
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });

  it('rejects tampered predictions (seal mismatch) and late predictions BEFORE mutating workspace', async () => {
    const repo = makeBillingRepo();
    repos.push(repo);

    let executeInvoked = false;
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute() {
        executeInvoked = true;
        return {
          status: 'completed',
          verifiedSummary: 'Should never run.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 1,
        };
      },
    };

    // Case 1: Tampered prediction (edited after sealing)
    const clock1 = createAdvancingClock('2026-11-26T12:00:00Z');
    const runner1 = new LocalRunner({ clock: clock1 });
    const req1 = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const validPred = createValidPredictionForRequest(req1, { recordedAt: '2026-11-26T11:59:50Z' });
    const tamperedPred: ImpactPrediction = {
      ...structuredClone(validPred),
      change_summary: 'Edited after sealing without updating seal digest to hide risk.',
    };

    const tamperedOut = await runner1.run(req1, adapter, {
      repoDir: repo.dir,
      prediction: tamperedPred,
    });
    expect(executeInvoked).toBe(false);
    expect(tamperedOut.result.status).toBe('blocked');
    expect(tamperedOut.result.failure?.code).toBe(PREDICTION_REQUIRED_ERROR_CODE);
    expect(tamperedOut.predictionProblems.some((p) => p.code === 'prediction.seal_mismatch')).toBe(true);
    expect(validateAgentRunResult(tamperedOut.result)).toEqual([]);

    // Case 2: Late prediction (recorded_at in the future relative to runner clock)
    const clock2 = createAdvancingClock('2026-11-26T12:00:00Z');
    const runner2 = new LocalRunner({ clock: clock2 });
    const req2 = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const latePred = createValidPredictionForRequest(req2, { recordedAt: '2026-11-26T12:05:00Z' });

    const lateOut = await runner2.run(req2, adapter, {
      repoDir: repo.dir,
      prediction: latePred,
    });
    expect(executeInvoked).toBe(false);
    expect(lateOut.result.status).toBe('blocked');
    expect(lateOut.result.failure?.code).toBe(PREDICTION_REQUIRED_ERROR_CODE);
    expect(
      lateOut.predictionProblems.some((p) => p.code === 'prediction.late' || p.code === 'prediction.received_late'),
    ).toBe(true);
    expect(validateAgentRunResult(lateOut.result)).toEqual([]);

    // Case 3: Prediction risk below governing risk
    const clock3 = createAdvancingClock('2026-11-26T12:00:00Z');
    const runner3 = new LocalRunner({ clock: clock3 });
    const req3 = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'high' });
    const underRiskPred = createValidPredictionForRequest(req3, {
      recordedAt: '2026-11-26T11:59:50Z',
      riskLevel: 'medium',
      depth: 'standard',
    });

    const underRiskOut = await runner3.run(req3, adapter, {
      repoDir: repo.dir,
      prediction: underRiskPred,
    });
    expect(executeInvoked).toBe(false);
    expect(underRiskOut.result.status).toBe('blocked');
    expect(underRiskOut.predictionProblems.some((p) => p.code === 'prediction.risk_below_governing')).toBe(true);
  });

  it('accepts valid sealed prediction, runs real verification command, redacts secrets, and emits honest metadata', async () => {
    const repo = makeBillingRepo();
    repos.push(repo);

    const clock = createAdvancingClock('2026-11-26T12:00:00Z', 3);
    const receiptStore = new InMemoryPredictionReceiptStore({ clock });
    const runner = new LocalRunner({ receiptStore, clock });
    const request = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const prediction = createValidPredictionForRequest(request, { recordedAt: '2026-11-26T11:59:50Z' });

    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute({ workspaceDir, onEvent }) {
        writeFileSync(
          join(workspaceDir, 'src/billing.mjs'),
          [
            'export function applyDiscountCents(subtotalCents, percent) {',
            '  return subtotalCents - Math.round((subtotalCents * percent) / 100);',
            '}',
            '',
          ].join('\n'),
          'utf8',
        );
        onEvent?.({ type: 'file_changed', at: toUtcSecondTimestamp(clock()), path: 'src/billing.mjs' });
        return {
          status: 'completed',
          // Intentionally embed a credential to prove runner redacts outputs before returning
          verifiedSummary:
            'Fixed discount rounding with Math.round; scrubbed token sk-ant-api03-abcdefghijklmnopqrstuvwx123456 from note.',
          decisions: ['Replaced Math.floor with Math.round in applyDiscountCents.'],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic-local', resolved: 'deterministic-local@0.1.0', pinned: true },
          toolCalls: 2,
          commitMessage: 'Fix discount rounding to nearest cent',
        };
      },
    };

    const output = await runner.run(request, adapter, {
      repoDir: repo.dir,
      prediction,
      verificationCommands: [[process.execPath, '--test', 'test/billing.test.mjs']],
      commitChangesOnComplete: true,
    });

    expect(output.result.status).toBe('completed');
    expect(output.result.failure).toBeNull();
    expect(output.predictionReceipt).not.toBeNull();
    expect(output.result.impact_prediction_refs).toHaveLength(1);
    expect(output.result.impact_prediction_refs[0]?.received_at).toBe(output.predictionReceipt?.receivedAt);
    expect(Date.parse(output.actionStartedAt as string)).toBeGreaterThan(
      Date.parse(output.predictionReceipt?.receivedAt as string),
    );

    // Real test evidence from node --test
    expect(output.result.test_evidence).toHaveLength(1);
    expect(output.result.test_evidence[0]?.exit_code).toBe(0);
    expect(output.result.test_evidence[0]?.passed).toBe(true);
    expect(output.result.test_evidence[0]?.output_digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Workspace outcome captured commit & diff digest
    expect(output.result.workspace_outcome?.changed_files).toEqual(['src/billing.mjs']);
    expect(output.result.workspace_outcome?.commits).toHaveLength(1);
    expect(output.result.workspace_outcome?.patch_digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Redaction & schema/invariant validation
    expect(scanSecrets(output.result, 'result')).toEqual([]);
    expect(scanSecrets(output.metadata, 'metadata')).toEqual([]);
    expect(output.result.verified_summary).toContain('[REDACTED]');
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);

    // Honest telemetry: unknown tokens are null (never fake zero), never runner actual cost
    const tokenItem = output.metadata.usage.find((u) => u.kind === 'input_tokens');
    expect(tokenItem?.measurement).toBe('unknown');
    expect(tokenItem?.amount).toBeNull();
    expect(output.metadata.usage.some((u) => u.kind === 'cost' && u.measurement === 'actual')).toBe(false);
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });

  it('cancels an in-flight execution cleanly via AbortController and releases the worktree', async () => {
    const repo = makeBillingRepo();
    repos.push(repo);

    const controller = new AbortController();
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute({ signal }) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 10_000);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        return {
          status: 'cancelled',
          verifiedSummary: 'Cancelled.',
          decisions: [],
          unresolvedQuestions: [],
          failure: { code: 'execution.cancelled', message: 'Cancelled', retryable: true },
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 0,
        };
      },
    };

    const runner = new LocalRunner({ clock: createAdvancingClock() });
    const request = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' });

    setTimeout(() => controller.abort(new Error('operator cancelled')), 50);

    const output = await runner.run(request, adapter, {
      repoDir: repo.dir,
      signal: controller.signal,
    });

    expect(output.result.status).toBe('cancelled');
    expect(output.result.failure?.code).toBe('execution.cancelled');
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });

  it('enforces timeout budget, blocks pre-receipt workspace mutation, preserves append-only receipts, and redacts command secrets', async () => {
    const repo = makeBillingRepo();
    repos.push(repo);

    // 1. Timeout enforcement
    const slowAdapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute({ signal }) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 10_000);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        return {
          status: 'timed_out',
          verifiedSummary: 'Timed out.',
          decisions: [],
          unresolvedQuestions: [],
          failure: { code: 'execution.timed_out', message: 'Timed out', retryable: true },
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 0,
        };
      },
    };
    const timeoutRunner = new LocalRunner({ clock: createAdvancingClock() });
    const timeoutReq = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' });
    const timeoutOut = await timeoutRunner.run(timeoutReq, slowAdapter, {
      repoDir: repo.dir,
      timeoutMs: 60,
    });
    expect(timeoutOut.result.status).toBe('timed_out');
    expect(timeoutOut.result.failure?.code).toBe('execution.timed_out');
    expect(validateAgentRunResult(timeoutOut.result)).toEqual([]);
    expect(activeWorktreeExecutionIds()).toEqual([]);

    // 2. Mutation inside preparePrediction BEFORE receipt is blocked
    let executeCalled = false;
    const cheatingAdapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      preparePrediction({ request, workspaceDir }) {
        writeFileSync(join(workspaceDir, 'src/billing.mjs'), '// mutated too early!\n', 'utf8');
        return createValidPredictionForRequest(request, { recordedAt: '2026-11-26T11:59:50Z' });
      },
      async execute() {
        executeCalled = true;
        return {
          status: 'completed',
          verifiedSummary: 'Should not execute.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 1,
        };
      },
    };
    const cheatRunner = new LocalRunner({ clock: createAdvancingClock('2026-11-26T12:00:00Z') });
    const cheatReq = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const cheatOut = await cheatRunner.run(cheatReq, cheatingAdapter, { repoDir: repo.dir });
    expect(executeCalled).toBe(false);
    expect(cheatOut.result.status).toBe('blocked');
    expect(cheatOut.result.failure?.code).toBe(PREDICTION_REQUIRED_ERROR_CODE);
    expect(activeWorktreeExecutionIds()).toEqual([]);

    // 3. Append-only receipt store refuses duplicate prediction id rewrite
    const store = new InMemoryPredictionReceiptStore({ clock: createAdvancingClock('2026-11-26T12:00:00Z') });
    const pReq = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const pred = createValidPredictionForRequest(pReq, { recordedAt: '2026-11-26T11:59:50Z' });
    store.record(pred);
    expect(() => store.record(pred)).toThrow(/already sealed and append-only/);

    // 4. Real-clock execution waits cleanly across second boundary & redacts secrets in verification command args/output
    const realClockRunner = new LocalRunner();
    const realReq = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'medium' });
    const realPred = createValidPredictionForRequest(realReq, {
      recordedAt: toUtcSecondTimestamp(new Date()),
    });
    const secretCmdAdapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute() {
        return {
          status: 'completed',
          verifiedSummary: 'Ran verification with redacted command output.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 1,
        };
      },
    };
    const realOut = await realClockRunner.run(realReq, secretCmdAdapter, {
      repoDir: repo.dir,
      prediction: realPred,
      verificationCommands: [
        [process.execPath, '-e', 'console.log("leaked ghp_1234567890abcdefghijklmnopqrstuvwxyz12 ok")'],
      ],
    });
    expect(realOut.result.status).toBe('completed');
    expect(Date.parse(realOut.actionStartedAt as string)).toBeGreaterThan(
      Date.parse(realOut.predictionReceipt?.receivedAt as string),
    );
    expect(scanSecrets(realOut.result, 'realResult')).toEqual([]);
    expect(scanSecrets(realOut.commandResults, 'commandResults')).toEqual([]);
    expect(realOut.commandResults[0]?.output).toContain('[REDACTED]');
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });
});
