import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { createActivities } from '../src/activities.ts';
import { buildStartInput, splitCommand } from '../src/cli.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { createRepo, fakeClaude, fakeCoreApi, HANDLES, startInput } from './helpers.ts';

describe('workflow-worker activities', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(options: Parameters<typeof fakeCoreApi>[0] = {}, mode: 'success' | 'crash' = 'success') {
    const repo = createRepo();
    const claude = fakeClaude(mode);
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi(options);
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      spawnFn: claude.spawnFn,
    });
    return { repo, api, activities, env: new MockActivityEnvironment() };
  }

  it('blocks unattended dispatch to an unverified backend', async () => {
    const { repo, api, activities, env } = setup();
    await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir, { supervised: false }))).rejects.toMatchObject({
      type: 'UnattendedDispatchBlocked',
      nonRetryable: true,
    });
    expect(api.runs.size).toBe(0);
  });

  it('refuses critical-risk work orders', async () => {
    const { repo, api, activities, env } = setup({ risk: 'critical' });
    await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir))).rejects.toMatchObject({ type: 'RiskNotSupported' });
    expect(api.runs.size).toBe(0);
  });

  it('runs a high-risk work order only after core-api receipts the sealed impact prediction', async () => {
    const { repo, api, activities, env } = setup({ risk: 'high' });
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    const engineerRun = api.runs.get(input.engineerRunId);
    expect(engineerRun?.impact_predictions).toHaveLength(1);
    expect(engineerRun?.impact_predictions[0]).toMatchObject({ risk_level: 'high' });
    expect((engineerRun?.impact_predictions[0]?.payload as { depth: string }).depth).toBe('deep');
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(api.workOrder.state).toBe('review');
  });

  it('requires an independent QA agent', async () => {
    const { repo, activities, env } = setup();
    await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir, { qaHandle: HANDLES.engineer }))).rejects.toMatchObject({
      type: 'InvalidInput',
    });
  });

  it('runs the vertical slice end to end and reports runs and the episode to core-api', async () => {
    const { repo, api, activities, env } = setup();
    const input = startInput(repo.dir);

    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const again = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(again.contextPacketRef).toEqual(prepared.contextPacketRef);
    expect([...api.runs.values()].map((r) => [r.id, r.backend_key, r.agent_handle])).toEqual([
      [input.engineerRunId, 'claude-code-cli', HANDLES.engineer],
      [input.businessAnalystRunId, 'claude-code-cli', HANDLES.ba],
      [input.architectRunId, 'claude-code-cli', HANDLES.architect],
      [input.qaRunId, 'deterministic-local-runner', HANDLES.qa],
    ]);

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind !== 'completed') return;
    expect(outcome.verdict).toBe('accepted');
    expect(outcome.engineer.result.workspace_outcome?.changed_files).toEqual(['src/math.mjs']);
    expect(outcome.planningCalls.map((c) => c.stage)).toEqual(['business_analyst', 'solution_architect']);

    const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(result).toMatchObject({ engineerStatus: 'completed', qaStatus: 'completed', verdict: 'accepted', regressionsDetected: 0 });
    expect(result.episode?.episodeId).toBe(outcome.episode.id);
    expect(api.runs.get(input.engineerRunId)?.status).toBe('completed');
    expect(api.runs.get(input.qaRunId)?.status).toBe('completed');
    for (const id of [input.businessAnalystRunId, input.architectRunId]) {
      const run = api.runs.get(id);
      expect(run?.status).toBe('completed');
      const metadata = (run?.completions[0] as { execution_metadata: { usage: Array<{ kind: string; amount: string | null }> } }).execution_metadata;
      expect(metadata.usage).toEqual(expect.arrayContaining([{ kind: 'input_tokens', amount: '110', unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' }]));
    }
    expect(api.episodes).toHaveLength(1);
    expect(api.transitions.map((t) => [t.event, t.to])).toEqual([['start', 'running'], ['submit_for_review', 'review']]);
    expect(api.workOrder.state).toBe('review');

    // Recording again is a no-op: completed runs and the existing episode are left alone.
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.episodes).toHaveLength(1);
  });

  it('records a crashed engineer session as failed and cancels QA without an episode', async () => {
    const { repo, api, activities, env } = setup({}, 'crash');
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('engineer_unsuccessful');

    const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
    expect(result).toMatchObject({ engineerStatus: 'failed', qaStatus: 'cancelled', episode: null, verdict: null });
    expect(result.failure?.code).toBe('backend.process_failed');
    expect(api.runs.get(input.qaRunId)?.cancel_reason).toMatch(/not executed/);
    expect(api.episodes).toHaveLength(0);
    expect(api.workOrder.state).toBe('failed');
  });

  it('refuses work orders a person has not approved', async () => {
    for (const state of ['draft', 'ready']) {
      const { repo, api, activities, env } = setup({ state });
      await expect(env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir))).rejects.toMatchObject({ type: 'WorkOrderNotApproved' });
      expect(api.runs.size).toBe(0);
    }
  });

  it('enqueues and starts an approved work order', async () => {
    const { repo, api, activities, env } = setup({ state: 'approved' });
    await env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir));
    expect(api.transitions.map((t) => t.event)).toEqual(['enqueue', 'start']);
    expect(api.workOrder.state).toBe('running');
  });

  it('abandons active runs without deleting them', async () => {
    const { repo, api, activities, env } = setup();
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    await env.run(activities.abandonRuns, prepared, 'Workflow cancelled by an operator.');
    expect([...api.runs.values()].map((r) => r.status)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(api.workOrder.state).toBe('failed');
  });
});

describe('start-run CLI input', () => {
  it('splits verification commands without a shell and allocates run ids', () => {
    expect(splitCommand('  bin/rails   test test/models ')).toEqual(['bin/rails', 'test', 'test/models']);
    const input = buildStartInput(
      {
        'work-order': 'WO-1', repo: '/tmp/repo', 'repository-ref': 'github.com/a/b',
        'business-analyst': 'a', architect: 'b', engineer: 'c', qa: 'd', verify: ['node --test'], supervised: true,
      },
      { engineerRunId: 'e', qaRunId: 'q', businessAnalystRunId: 'b', architectRunId: 'a' },
    );
    expect(input).toMatchObject({ verificationCommands: [['node', '--test']], supervised: true, dataOrigin: 'production', engineerRunId: 'e' });
    expect(() => buildStartInput({ 'work-order': 'WO-1' })).toThrow(/--verify|--repo/);
  });
});
