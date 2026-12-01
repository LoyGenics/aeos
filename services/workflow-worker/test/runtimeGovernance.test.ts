import { afterEach, describe, expect, it } from 'vitest';
import { CancelledFailure } from '@temporalio/common';
import { MockActivityEnvironment } from '@temporalio/testing';
import { probeCliBackends, type ConnectionRecord, type ExecutionBackend, type ExecutionMetadata } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import type { SlicePartial } from '../src/types.ts';
import { costSourceFor, suppliedContextBudget } from '../src/workflowBudget.ts';
import { buildStartInput } from '../src/cli.ts';
import { selectOrchestrationStrategy } from '../src/orchestration.ts';
import { createRepo, fakeClaude, fakeCoreApi, REGISTRY_DIGEST, startInput, SUPERVISED_HOST_ISOLATION, type FakeClaudeMode } from './helpers.ts';

/**
 * ADR-0030 through the real activities (fake core-api, fake Claude CLI): the workflow
 * budget ledger, the standards pin, skill evidence and context limits.
 */

type Completion = { status: string; execution_metadata: ExecutionMetadata };
const BUDGET = (overrides: Record<string, unknown>) => ({
  currency: 'USD', limit: '50', token_limit: null, max_retries: 2, max_rework_cycles: 3, max_delegation_depth: 3, max_wall_clock_minutes: 60, ...overrides,
});

function geminiDescriptor(): ExecutionBackend {
  const probe = probeCliBackends({ probeFn: () => ({ status: 0, stdout: '0.46.0\n', stderr: '' }), verifiedAt: '2026-11-29' }).find((p) => p.descriptor.key === 'gemini-cli');
  if (!probe) throw new Error('no gemini descriptor');
  return probe.descriptor;
}

const geminiConnection: ConnectionRecord = {
  key: 'gemini-google-login', provider: 'google', status: 'active', auth_method: 'official_cli_login', execution_backend_key: 'gemini-cli',
  capabilities: ['coding_agent_session', 'structured_text'], health_status: 'healthy', quota_status: 'available', max_data_classification: 'confidential',
  data_residency: 'us', max_risk: 'high', billing_mode: 'subscription', pricing: null,
  model_defaults: { coding_agent_session: 'gemini-3-pro', structured_text: 'gemini-3-flash' }, backend_performance: { completed: 4, unsuccessful: 0 },
};

describe('runtime governance in the workflow activities (ADR-0030)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(options: Parameters<typeof fakeCoreApi>[0] = {}, mode: FakeClaudeMode = 'success') {
    const repo = createRepo();
    const claude = fakeClaude(mode);
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi(options);
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST_ISOLATION,
      spawnFn: claude.spawnFn,
    });
    return { repo, api, activities, claude, env: new MockActivityEnvironment() };
  }

  const completionOf = (api: ReturnType<typeof fakeCoreApi>, id: string) => api.runs.get(id)?.completions[0] as Completion | undefined;

  describe('workflow budget ledger', () => {
    it('stops before the impact prediction once the BA and architect calls exhaust the USD limit, and records what was spent', async () => {
      // The fake CLI reports 0.001 USD (client estimate) for each planning call.
      const { repo, api, activities, claude, env } = setup({ budget: BUDGET({ limit: '0.002' }) });
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      expect(prepared.workflowBudget).toMatchObject({ limits: { cost_limit: '0.002', currency: 'USD' }, state: 'open', entries: [] });

      const failure = await env.run(activities.executeVerticalSlice, input, prepared).catch((error: unknown) => error);
      expect(failure).toMatchObject({ type: 'BudgetExhausted', nonRetryable: true, message: expect.stringContaining('before impact_prediction') });
      // No provider call after the architect: neither the prediction nor the engineer session ran.
      expect(claude.takeInvocations().map((i) => i.kind)).toEqual(['business_analyst', 'solution_architect']);
      const partial = (failure as { details: [SlicePartial] }).details[0];
      expect(partial.planningCalls.map((c) => c.stage)).toEqual(['business_analyst', 'solution_architect']);
      expect(partial.budgetLedger?.entries.map((e) => [e.stage, e.status])).toEqual([
        ['business_analyst', 'reconciled'], ['solution_architect', 'reconciled'], ['impact_prediction', 'refused'],
      ]);

      // The workflow's abandon path records the two real calls and cancels the rest.
      await env.run(activities.abandonRuns, prepared, 'Stopped before the next model call: budget exhausted', partial);
      expect(api.problems).toEqual([]);
      for (const id of [input.businessAnalystRunId, input.architectRunId]) {
        const completion = completionOf(api, id);
        expect(completion?.status).toBe('completed');
        expect(completion?.execution_metadata.enforcement?.workflow_budget).toMatchObject({ state: 'exhausted', totals: { charged_cost: '0.002' } });
        expect(completion?.execution_metadata.budgets).toMatchObject({ cost_limit: '0.002', currency: 'USD', max_retries: 0 });
        expect(completion?.execution_metadata.enforcement?.limits).toEqual(expect.arrayContaining([
          expect.objectContaining({ name: 'cost_limit', enforcement: 'runtime' }),
          expect.objectContaining({ name: 'token_limit', enforcement: 'not_set' }),
        ]));
      }
      expect([input.engineerRunId, input.qaRunId].map((id) => api.runs.get(id)?.status)).toEqual(['cancelled', 'cancelled']);
      expect(api.workOrder.state).toBe('failed');

      // A retried abandon (Temporal activity retry) records nothing twice.
      await env.run(activities.abandonRuns, prepared, 'retry', partial);
      for (const id of [input.businessAnalystRunId, input.architectRunId]) expect(api.runs.get(id)?.completions).toHaveLength(1);
    });

    it('refuses the first call when even its reservation exceeds the token limit (no provider call at all)', async () => {
      const { repo, api, activities, claude, env } = setup({ budget: BUDGET({ token_limit: 2_000 }) });
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({
        type: 'BudgetExhausted', nonRetryable: true, message: expect.stringContaining('token limit'),
      });
      expect(claude.takeInvocations()).toEqual([]);
      expect(api.runs.get(input.businessAnalystRunId)?.status).toBe('running');
    });

    it('charges a call that reports no usage what it could have spent, so the next call is refused', async () => {
      const { repo, activities, claude, env } = setup({ budget: BUDGET({ limit: '5' }) }, 'no_usage');
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const failure = await env.run(activities.executeVerticalSlice, input, prepared).catch((error: unknown) => error);
      expect(failure).toMatchObject({ type: 'BudgetExhausted', message: expect.stringContaining('before solution_architect') });
      expect(claude.takeInvocations().map((i) => i.kind)).toEqual(['business_analyst']);
      const ledger = (failure as { details: [SlicePartial] }).details[0].budgetLedger;
      expect(ledger?.entries[0]).toMatchObject({
        stage: 'business_analyst', charged_cost: '5', cost_measurement: 'unknown', token_measurement: 'unknown', basis: 'remaining_budget',
      });
      expect(ledger?.totals).toMatchObject({ unknown_cost_calls: 1, cost_by_measurement: { unknown: '5', estimated: '0' } });
    });

    it('does not double count when the outcome is recorded again or the slice activity is retried', async () => {
      const { repo, api, activities, claude, env } = setup();
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      expect(outcome.kind).toBe('completed');
      const first = await env.run(activities.recordSliceOutcome, prepared, outcome);
      const second = await env.run(activities.recordSliceOutcome, prepared, outcome);
      expect(second.budget).toEqual(first.budget);
      expect(first.budget).toMatchObject({ state: 'open', totals: { charged_cost: '0.005', charged_tokens: 720 } });
      for (const id of [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId]) {
        expect(api.runs.get(id)?.completions).toHaveLength(1);
      }
      claude.takeInvocations();

      // A second attempt of the slice (it is configured never to retry) makes no model call and reports the
      // previous attempt's spend from its heartbeat details instead.
      const heartbeatPartial: SlicePartial = { kind: 'aeos.slice-partial/v1', planningCalls: outcome.planningCalls, budgetLedger: outcome.budgetLedger ?? null };
      const retry = new MockActivityEnvironment({ attempt: 2, heartbeatDetails: { phase: 'session_started', partial: heartbeatPartial } });
      const refused = await retry.run(activities.executeVerticalSlice, input, prepared).catch((error: unknown) => error);
      expect(refused).toMatchObject({ type: 'SliceNotRetryable', nonRetryable: true, details: [heartbeatPartial] });
      expect(claude.takeInvocations()).toEqual([]);
    });

    it('leaves accurate state when the engineer session is cancelled: real planning usage, the engineer run cancelled with its metadata', async () => {
      const { repo, api, activities, claude, env } = setup({}, 'slow_session');
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const running = env.run(activities.executeVerticalSlice, input, prepared);
      const deadline = Date.now() + 20_000;
      while (!claude.sessionStarted() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      env.cancel('CANCELLED');
      const outcome = await running;
      expect(outcome.kind).toBe('engineer_unsuccessful');
      if (outcome.kind !== 'engineer_unsuccessful') return;
      expect(outcome.engineer.status).toBe('cancelled');
      expect(outcome.budgetLedger?.entries.find((e) => e.stage === 'engineer_session')).toMatchObject({ status: 'reconciled', basis: 'remaining_budget' });

      const result = await new MockActivityEnvironment().run(activities.recordSliceOutcome, prepared, outcome);
      expect(api.problems).toEqual([]);
      expect(result.engineerStatus).toBe('cancelled');
      expect(api.runs.get(input.engineerRunId)?.status).toBe('cancelled');
      expect(completionOf(api, input.engineerRunId)?.execution_metadata.enforcement?.workflow_budget?.entries).toHaveLength(4);
      expect([input.businessAnalystRunId, input.architectRunId].map((id) => api.runs.get(id)?.status)).toEqual(['completed', 'completed']);
      expect(api.runs.get(input.qaRunId)?.status).toBe('cancelled');
      expect(api.workOrder.state).toBe('failed');
    }, 30_000);

    it('reports a cancellation during planning with what was spent, and abandoning records the completed call', async () => {
      const { repo, api, activities, claude, env } = setup({}, 'slow_architect');
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const running = env.run(activities.executeVerticalSlice, input, prepared).catch((error: unknown) => error);
      const deadline = Date.now() + 20_000;
      while (claude.takeInvocations().length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      await new Promise((resolve) => setTimeout(resolve, 500));
      env.cancel('CANCELLED');
      const failure = await running;
      expect(failure).toBeInstanceOf(CancelledFailure);
      const partial = (failure as CancelledFailure).details[0] as SlicePartial;
      expect(partial.planningCalls.map((c) => c.stage)).toEqual(['business_analyst']);
      await new MockActivityEnvironment().run(activities.abandonRuns, prepared, 'Workflow cancelled by an operator before the vertical slice finished.', partial);
      expect(api.problems).toEqual([]);
      expect(api.runs.get(input.businessAnalystRunId)?.status).toBe('completed');
      expect([input.architectRunId, input.engineerRunId, input.qaRunId].map((id) => api.runs.get(id)?.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
    }, 30_000);

    it('ends the slice at the workflow wall clock with an explicit failure', async () => {
      const { repo, activities, claude, env } = setup();
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      expect(prepared.wallClockMinutes).toBe(60);
      await expect(env.run(activities.executeVerticalSlice, input, prepared, { deadlineAt: Date.now() - 60_000 })).rejects.toMatchObject({
        type: 'WorkflowWallClockExceeded', nonRetryable: true,
      });
      expect(claude.takeInvocations()).toEqual([]);
    });

    it('refuses a Work Order whose budget cannot be enforced before registering any run', async () => {
      const eur = setup({ budget: BUDGET({ currency: 'EUR' }) });
      await expect(eur.env.run(eur.activities.prepareSoftwareWorkOrder, startInput(eur.repo.dir))).rejects.toMatchObject({ type: 'BudgetUnenforceable', nonRetryable: true });
      expect(eur.api.runs.size).toBe(0);

      const zero = setup({ budget: BUDGET({ limit: '0' }) });
      await expect(zero.env.run(zero.activities.prepareSoftwareWorkOrder, startInput(zero.repo.dir))).rejects.toMatchObject({ type: 'BudgetExhausted' });
      expect(zero.api.runs.size).toBe(0);

      // Gemini without an AI connection: no reported cost, no rate, unknown billing.
      const unpriced = setup({ claudeAvailability: 'unregistered', extraBackends: [geminiDescriptor()] });
      await expect(unpriced.env.run(unpriced.activities.prepareSoftwareWorkOrder, startInput(unpriced.repo.dir))).rejects.toMatchObject({
        type: 'BudgetUnenforceable', message: expect.stringContaining('gemini-cli'),
      });
      expect(unpriced.api.runs.size).toBe(0);
    });

    it('derives how each backend reports cost', () => {
      expect(costSourceFor({ key: 'claude-code-cli', connectionKey: null }).kind).toBe('reported');
      expect(costSourceFor({ key: 'gemini-cli', connectionKey: 'g', billing: 'subscription' })).toEqual({ kind: 'subscription', ref: 'ai_connection:g' });
      expect(costSourceFor({ key: 'anthropic-messages-api', connectionKey: 'a', billing: 'metered_api', price: { inputPerMTokUsd: 3, outputPerMTokUsd: 15 } }).kind).toBe('rate_card');
      expect(costSourceFor({ key: 'anthropic-messages-api', connectionKey: 'a', billing: 'metered_api', price: { inputPerMTokUsd: null, outputPerMTokUsd: null } }).kind).toBe('none');
      expect(costSourceFor({ key: 'codex-cli', connectionKey: null, billing: 'unknown' }).kind).toBe('none');
    });
  });

  describe('standards pinned into the engineer worktree', () => {
    it('compiles the registered lock into the worktree, records its digests and keeps it out of the revision', async () => {
      const { repo, api, activities, claude, env } = setup();
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      expect(outcome.kind).toBe('completed');
      if (outcome.kind !== 'completed') return;
      const harness = outcome.engineer.metadata.harness;
      expect(harness.standards_lock_digest).toBe(REGISTRY_DIGEST);
      expect(harness.standards_pin).toMatchObject({ registry_digest: REGISTRY_DIGEST });
      expect(harness.standards_pin?.files.map((f) => f.path)).toEqual(expect.arrayContaining(['AGENTS.md', 'CLAUDE.md', '.aeos/standards.lock.json']));
      // The engineer session ran with the files present; the committed revision does not contain them.
      const session = claude.takeInvocations().find((i) => i.kind === 'engineer_session');
      expect(session).toBeDefined();
      expect(outcome.engineer.result.workspace_outcome?.changed_files).toEqual(['src/math.mjs']);
      await env.run(activities.recordSliceOutcome, prepared, outcome);
      expect(api.problems).toEqual([]);
    });

    it('fails closed when core-api registered another registry digest', async () => {
      const prepareMismatch = setup({ registryDigest: `sha256:${'a'.repeat(64)}` });
      await expect(prepareMismatch.env.run(prepareMismatch.activities.prepareSoftwareWorkOrder, startInput(prepareMismatch.repo.dir))).rejects.toMatchObject({
        type: 'StandardsLockMismatch', nonRetryable: true,
      });
      expect(prepareMismatch.api.runs.size).toBe(0);

      // The run's registered lock changed after preparation: no model call, no worktree instructions.
      const { repo, api, activities, claude, env } = setup();
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const run = api.runs.get(input.engineerRunId);
      if (run) run.standards_lock_digest = `sha256:${'b'.repeat(64)}`;
      await expect(env.run(activities.executeVerticalSlice, input, prepared)).rejects.toMatchObject({ type: 'StandardsLockMismatch', nonRetryable: true });
      expect(claude.takeInvocations()).toEqual([]);
    });
  });

  describe('skill evaluators on real outputs', () => {
    it('records advisory evaluations on the BA, engineer and QA runs without changing the outcome', async () => {
      const { repo, api, activities, env } = setup({ risk: 'medium' });
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      expect(outcome.kind).toBe('completed');
      const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
      expect(api.problems).toEqual([]);
      expect(result.skillEvaluations).toEqual([
        { runId: input.businessAnalystRunId, skillKey: 'requirements-analysis', subject: 'requirements_analysis', verdict: 'pass' },
        { runId: input.engineerRunId, skillKey: 'impact-analysis', subject: 'impact_prediction', verdict: 'pass' },
        { runId: input.qaRunId, skillKey: 'independent-verification', subject: 'verification_report', verdict: 'pass' },
      ]);
      expect(completionOf(api, input.businessAnalystRunId)?.execution_metadata.skill_evaluations).toEqual([
        expect.objectContaining({ skill_key: 'requirements-analysis', skill_status: 'candidate', effect: 'advisory', subject_digest: expect.stringMatching(/^sha256:/) }),
      ]);
      expect(completionOf(api, input.qaRunId)?.execution_metadata.skill_evaluations?.[0]).toMatchObject({ evaluator: 'verification-report/v1', verdict: 'pass' });
    });

    it('surfaces a failing evaluation to the reviewer but never blocks or changes the verdict', async () => {
      const { repo, api, activities, env } = setup({}, 'vague');
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      expect(outcome.kind).toBe('completed');
      if (outcome.kind !== 'completed') return;
      expect(outcome.verdict).toBe('accepted');
      const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
      expect(result.skillEvaluations?.[0]).toMatchObject({ skillKey: 'requirements-analysis', verdict: 'fail' });
      expect(completionOf(api, input.businessAnalystRunId)?.execution_metadata.skill_evaluations?.[0]?.findings).toEqual([
        expect.stringContaining('unmeasurable wording: fast'),
      ]);
      expect(api.workOrder.state).toBe('review');
      expect(api.transitions.at(-1)?.reason).toContain('Advisory skill evaluations failed: requirements-analysis');
    });
  });

  describe('context limits from the routed backend and model', () => {
    it('sizes the packet for Claude Code at its 200,000-token floor when the CLI chooses the model', async () => {
      const { repo, activities, env } = setup();
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir));
      expect(prepared.contextLimits?.roles.map((r) => [r.role, r.limits.basis, r.limits.contextWindow, r.suppliedContextTokens])).toEqual([
        ['business_analyst', 'backend_floor', 200_000, 100_000],
        ['solution_architect', 'backend_floor', 200_000, 100_000],
        ['impact_prediction', 'backend_floor', 200_000, 100_000],
        ['engineer_session', 'backend_floor', 200_000, 50_000],
      ]);
      expect(prepared.contextSupply.packet.budget_plan).toMatchObject({ model_context_window: 200_000, output_reserve_tokens: 32_000 });
      expect(prepared.contextSupply.packet.budget_plan.total_allocated_tokens).toBeLessThanOrEqual(50_000);
    });

    it('treats an unknown model as unknown and sizes the packet with the conservative window', async () => {
      const { repo, activities, env } = setup({ claudeAvailability: 'unregistered', extraBackends: [geminiDescriptor()], connections: [geminiConnection] });
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir));
      expect(prepared.engineerBackend.key).toBe('gemini-cli');
      expect(new Set(prepared.contextLimits?.roles.map((r) => r.limits.basis))).toEqual(new Set(['unknown_model']));
      expect(prepared.contextSupply.packet.budget_plan).toMatchObject({ model_context_window: 32_000, output_reserve_tokens: 8_000 });
      expect(prepared.contextLimits?.packet.maxInputTokens).toBe(8_000);

      const claudeUnknown = setup();
      const pinned = await claudeUnknown.env.run(claudeUnknown.activities.prepareSoftwareWorkOrder, startInput(claudeUnknown.repo.dir, { claude: { model: 'claude-test-model' } }));
      expect(pinned.contextLimits?.roles.every((r) => r.limits.basis === 'unknown_model')).toBe(true);
    });

    it('gives each role its own budget and caps HTTP planning by its request limit', () => {
      const budget = suppliedContextBudget({
        engineer: { key: 'claude-code-cli', model: 'claude-sonnet-5-5' },
        planning: { key: 'anthropic-messages-api', model: 'claude-opus-5-5' },
      });
      expect(budget.roles.map((r) => [r.role, r.limits.contextWindow, r.outputReserveTokens, r.suppliedContextTokens])).toEqual([
        ['business_analyst', 1_000_000, 8_000, 12_000],
        ['solution_architect', 1_000_000, 8_000, 12_000],
        ['impact_prediction', 200_000, 8_000, 100_000],
        ['engineer_session', 200_000, 32_000, 50_000],
      ]);
      expect(budget.packet).toEqual({ modelContextWindow: 200_000, outputReserveTokens: 32_000, maxInputTokens: 12_000 });
      expect(budget.qa).toBe('not_applicable');
    });
  });

  describe('orchestration strategy', () => {
    it('keeps the full strategy by default and records it', async () => {
      const { repo, activities, claude, env } = setup();
      const input = startInput(repo.dir);
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      expect(prepared.orchestration).toEqual({ requested: 'full', ran: 'full', reason: 'Default strategy.' });
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
      expect(result.orchestration?.ran).toBe('full');
      expect(claude.takeInvocations().map((i) => i.kind)).toEqual(['business_analyst', 'solution_architect', 'impact_prediction', 'engineer_session']);
    });

    it('skips only the architect call for an eligible low-risk Work Order; prediction, regression check and QA still run', async () => {
      const { repo, api, activities, claude, env } = setup();
      const input = startInput(repo.dir, { orchestrationStrategy: 'compact' });
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      expect(prepared.orchestration).toMatchObject({ requested: 'compact', ran: 'compact' });
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      expect(outcome.kind).toBe('completed');
      if (outcome.kind !== 'completed') return;
      expect(claude.takeInvocations().map((i) => i.kind)).toEqual(['business_analyst', 'impact_prediction', 'engineer_session']);
      expect(outcome.verdict).toBe('accepted');
      expect(outcome.engineer.result.impact_prediction_refs).toHaveLength(1);
      expect(outcome.qaMetadata.usage).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'tool_calls', amount: '1' })]));
      const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
      expect(api.problems).toEqual([]);
      expect(result.orchestration?.ran).toBe('compact');
      expect(api.runs.get(input.architectRunId)?.status).toBe('cancelled');
      expect(api.runs.get(input.architectRunId)?.cancel_reason).toContain('compact orchestration strategy');
      expect(api.runs.get(input.qaRunId)?.status).toBe('completed');
      expect(api.transitions.at(-1)?.reason).toContain('Orchestration: compact');
    });

    it('runs full, recording why, when compact is requested for work that is not eligible', async () => {
      const { repo, activities, claude, env } = setup({ risk: 'medium' });
      const input = startInput(repo.dir, { orchestrationStrategy: 'compact' });
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      expect(prepared.orchestration).toMatchObject({ requested: 'compact', ran: 'full', reason: expect.stringContaining('medium risk') });
      await env.run(activities.executeVerticalSlice, input, prepared);
      expect(claude.takeInvocations().map((i) => i.kind)).toContain('solution_architect');
      expect(selectOrchestrationStrategy({ requested: 'compact', risk: 'low', acceptanceCriteria: 4 })).toMatchObject({ ran: 'full' });
      expect(selectOrchestrationStrategy({ requested: 'compact', risk: 'low', acceptanceCriteria: 0 })).toMatchObject({ ran: 'full' });
      await expect(env.run(activities.prepareSoftwareWorkOrder, { ...input, orchestrationStrategy: 'turbo' as never })).rejects.toMatchObject({ type: 'InvalidInput' });
      expect(buildStartInput({ 'work-order': 'WO-1', repo: repo.dir, 'repository-ref': 'github.com/a/b', verify: ['node --test'], strategy: 'compact', 'business-analyst': 'a', architect: 'b', engineer: 'c', qa: 'd' }).orchestrationStrategy).toBe('compact');
    });
  });
});
