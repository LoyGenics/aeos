import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { createActivities } from '../src/activities.ts';
import { buildStartInput, splitCommand } from '../src/cli.ts';
import { DEFAULT_COMMAND_ISOLATION, type CommandIsolationConfig } from '../src/config.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { runBudgetsFromWorkOrder } from '../src/executionPolicy.ts';
import { createRepo, fakeClaude, fakeCoreApi, HANDLES, startInput } from './helpers.ts';

/**
 * The fixture's verification commands invoke the host node binary (process.execPath),
 * so these tests run supervised with Docker made unavailable and the operator's host
 * opt-in set — exactly the path that is recorded as `isolation: host`.
 */
const SUPERVISED_HOST: CommandIsolationConfig = { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true };
const DOCKER_MISSING: CommandIsolationConfig = { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker' };

describe('workflow-worker activities', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function setup(
    options: Parameters<typeof fakeCoreApi>[0] = {},
    mode: 'success' | 'crash' = 'success',
    isolation: CommandIsolationConfig = SUPERVISED_HOST,
  ) {
    const repo = createRepo();
    const claude = fakeClaude(mode);
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi(options);
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false, sandboxDenyReadPaths: ['/srv/aeos/services/workflow-worker/.env.local'] },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation,
      spawnFn: claude.spawnFn,
    });
    return { repo, api, activities, claude, env: new MockActivityEnvironment() };
  }

  it('fails closed before any run or transition when commands cannot run in a container', async () => {
    // Unattended (backend available and permitted): never falls back to the host.
    const unattended = setup({ claudeAvailability: 'available', state: 'approved' }, 'success', SUPERVISED_HOST);
    await expect(
      unattended.env.run(unattended.activities.prepareSoftwareWorkOrder, startInput(unattended.repo.dir, { supervised: false })),
    ).rejects.toMatchObject({ type: 'CommandIsolationUnavailable', nonRetryable: true, message: expect.stringContaining('Unattended runs never fall back') });
    expect(unattended.api.runs.size).toBe(0);
    expect(unattended.api.transitions).toEqual([]);

    // Supervised without the operator's host opt-in: also refused.
    const supervised = setup({ state: 'approved' }, 'success', DOCKER_MISSING);
    await expect(supervised.env.run(supervised.activities.prepareSoftwareWorkOrder, startInput(supervised.repo.dir))).rejects.toMatchObject({
      type: 'CommandIsolationUnavailable',
      message: expect.stringContaining('AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1'),
    });
    expect(supervised.api.runs.size).toBe(0);
    expect(supervised.api.transitions).toEqual([]);
  });

  it('records supervised host execution honestly and passes the sandbox, budgets and limits to the engineer', async () => {
    const { repo, api, activities, claude, env } = setup({
      budget: { currency: 'USD', limit: '12.50', token_limit: null, max_retries: 2, max_rework_cycles: 3, max_delegation_depth: 3, max_wall_clock_minutes: 45 },
    });
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    expect(prepared.commandIsolation).toMatchObject({ mode: 'host', image: null, network: 'host' });
    expect(prepared.commandIsolation?.reason).toContain('AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1');
    expect(prepared.budgets).toEqual({ currency: 'USD', cost_limit: '12.5', token_limit: null, max_wall_clock_minutes: 45, max_retries: 2 });

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind !== 'completed') return;
    const enforcement = outcome.engineer.metadata.enforcement;
    expect(enforcement?.commands).toMatchObject({ isolation: 'host', image: null, resources: null });
    expect(enforcement?.agent_session).toMatchObject({ shell: 'sandboxed', network_egress: 'denied', network_enforced: true });
    expect(enforcement?.limits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'cost_limit', value: '12.5', enforcement: 'runtime' }),
        expect.objectContaining({ name: 'max_wall_clock_minutes', value: '45', enforcement: 'runtime' }),
      ]),
    );
    expect(outcome.qaMetadata.enforcement?.commands).toMatchObject({ isolation: 'host', workspace_mount: 'read_write' });

    const argv = claude.takeInvocations().find((i) => i.kind === 'engineer_session')?.argv ?? [];
    expect(argv).toContain('--restricted');
    expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('12.5');
    const settings = JSON.parse(argv[argv.indexOf('--settings') + 1] as string) as { sandbox: { failIfUnavailable: boolean; credentials: { files: Array<{ path: string }> } } };
    expect(settings.sandbox.failIfUnavailable).toBe(true);
    expect(settings.sandbox.credentials.files.map((f) => f.path)).toContain('/srv/aeos/services/workflow-worker/.env.local');

    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
  });

  it('maps Work Order budgets to run budgets and ignores invalid fields', () => {
    expect(runBudgetsFromWorkOrder({ currency: 'USD', limit: '050.2500', token_limit: 1000, max_wall_clock_minutes: 5000, max_retries: 3 })).toEqual({
      currency: 'USD', cost_limit: '50.25', token_limit: 1000, max_wall_clock_minutes: 1440, max_retries: 3,
    });
    expect(runBudgetsFromWorkOrder({ currency: 'usd', limit: '1e9', max_wall_clock_minutes: 0, max_retries: 99 })).toEqual({});
    expect(runBudgetsFromWorkOrder(undefined)).toEqual({});
  });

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
