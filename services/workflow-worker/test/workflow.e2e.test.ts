import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, Connection, WorkflowFailedError } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities } from '../src/activities.ts';
import { DEFAULT_COMMAND_ISOLATION } from '../src/config.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { SOFTWARE_WORK_ORDER_WORKFLOW, workflowIdFor } from '../src/names.ts';
import type { SoftwareWorkOrderResult } from '../src/types.ts';
import type { ExecutionMetadata } from '@aeos/execution';
import { createRepo, fakeClaude, fakeCoreApi, startInput } from './helpers.ts';

/**
 * Runs softwareWorkOrderWorkflow on a real Temporal server (the docker compose
 * `temporal` profile) with an in-memory core-api and a fake Claude CLI.
 * Enabled with AEOS_TEMPORAL_E2E=1 (`pnpm --filter @aeos/workflow-worker test:e2e`).
 */
const enabled = process.env['AEOS_TEMPORAL_E2E'] === '1';
const address = process.env['TEMPORAL_ADDRESS'] ?? '127.0.0.1:7233';

describe.skipIf(!enabled)('softwareWorkOrderWorkflow on Temporal', () => {
  const taskQueue = `aeos-e2e-${randomUUID()}`;
  const repo = createRepo();
  const claude = fakeClaude('success');
  const api = fakeCoreApi();
  const revokedWorkOrderKey = 'WO-REVOKED';
  // A second worker whose fake engineer session runs long enough to be cancelled (ADR-0030).
  const slowTaskQueue = `aeos-e2e-slow-${randomUUID()}`;
  const slowClaude = fakeClaude('slow_session');
  // ADR-0031: retired while the business analyst call runs (the next disclosure check must stop the slice).
  const midSliceWorkOrderKey = 'WO-MID-SLICE';
  // ADR-0032: a worker whose fake analyst asks a blocking question, against its own fake core-api.
  const clarifyTaskQueue = `aeos-e2e-clarify-${randomUUID()}`;
  const clarifyClaude = fakeClaude('clarify');
  const clarifyApi = fakeCoreApi();
  let nativeConnection: NativeConnection;
  let connection: Connection;
  let worker: Worker;
  let slowWorker: Worker;
  let clarifyWorker: Worker;
  let running: Promise<void>;
  let slowRunning: Promise<void>;
  let clarifyRunning: Promise<void>;

  beforeAll(async () => {
    nativeConnection = await NativeConnection.connect({ address });
    connection = await Connection.connect({ address });
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: fileURLToPath(new URL('../../..', import.meta.url)),
      // Fixture commands use the host node binary: supervised host execution, recorded as such (ADR-0021).
      isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
      spawnFn: (command, args, options) => {
        const prompt = args[args.indexOf('-p') + 1] ?? '';
        if (prompt.includes('Business Analyst') && prompt.includes(`work order ${midSliceWorkOrderKey}`)) {
          for (const lesson of api.lessons) if (lesson.key === 'mid-slice-lesson') lesson.status = 'retired';
        }
        return claude.spawnFn(command, args, options);
      },
    });
    worker = await Worker.create({
      connection: nativeConnection,
      namespace: 'default',
      taskQueue,
      workflowsPath: fileURLToPath(new URL('../src/workflows.ts', import.meta.url)),
      activities: {
        ...activities,
        async executeVerticalSlice(...[input, prepared]: Parameters<typeof activities.executeVerticalSlice>) {
          if (input.workOrderKey === revokedWorkOrderKey) {
            const pin = prepared.contextSupply.packet.experience_decision.selected_refs[0];
            const lesson = api.lessons.find((record) => record.id === pin?.id);
            if (!lesson) throw new Error('Test requires a prepared lesson pin');
            lesson.status = 'retired';
          }
          return activities.executeVerticalSlice(input, prepared);
        },
      },
    });
    running = worker.run();
    slowWorker = await Worker.create({
      connection: nativeConnection,
      namespace: 'default',
      taskQueue: slowTaskQueue,
      // Cancellation reaches an activity through heartbeat responses: heartbeat often in this test.
      maxHeartbeatThrottleInterval: '500 milliseconds',
      defaultHeartbeatThrottleInterval: '500 milliseconds',
      workflowsPath: fileURLToPath(new URL('../src/workflows.ts', import.meta.url)),
      activities: createActivities({
        coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
        claude: { binary: 'claude', env: {}, bare: false },
        registryRoot: fileURLToPath(new URL('../../..', import.meta.url)),
        isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
        spawnFn: slowClaude.spawnFn,
        activityHeartbeatMs: 500,
      }),
    });
    slowRunning = slowWorker.run();
    clarifyWorker = await Worker.create({
      connection: nativeConnection,
      namespace: 'default',
      taskQueue: clarifyTaskQueue,
      workflowsPath: fileURLToPath(new URL('../src/workflows.ts', import.meta.url)),
      activities: createActivities({
        coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: clarifyApi.fetchFn }),
        claude: { binary: 'claude', env: {}, bare: false },
        registryRoot: fileURLToPath(new URL('../../..', import.meta.url)),
        isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
        spawnFn: clarifyClaude.spawnFn,
      }),
    });
    clarifyRunning = clarifyWorker.run();
  }, 120_000);

  afterAll(async () => {
    worker?.shutdown();
    slowWorker?.shutdown();
    clarifyWorker?.shutdown();
    await running;
    await slowRunning;
    await clarifyRunning;
    slowClaude.cleanup();
    clarifyClaude.cleanup();
    await connection?.close();
    await nativeConnection?.close();
    repo.cleanup();
    claude.cleanup();
  });

  it('drives prepare → vertical slice → record and returns the recorded outcome', async () => {
    const client = new Client({ connection, namespace: 'default' });
    const input = startInput(repo.dir);
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, {
      taskQueue,
      workflowId: workflowIdFor(input.engineerRunId),
      args: [input],
    });
    const result: SoftwareWorkOrderResult = await handle.result();

    expect(api.problems).toEqual([]);
    expect(result).toMatchObject({ workOrderKey: 'WO-1', engineerStatus: 'completed', qaStatus: 'completed', verdict: 'accepted' });
    expect(api.runs.get(input.engineerRunId)?.status).toBe('completed');
    expect(api.episodes.map((e) => e.episode_id)).toEqual([result.episode?.episodeId]);

    const history = await handle.fetchHistory();
    const scheduled = (history.events ?? [])
      .map((event) => event.activityTaskScheduledEventAttributes?.activityType?.name)
      .filter((name): name is string => Boolean(name));
    expect(scheduled).toEqual(['prepareSoftwareWorkOrder', 'executeVerticalSlice', 'recordSliceOutcome']);
  }, 180_000);

  it('fails without retries and creates no runs when unattended dispatch is blocked', async () => {
    const client = new Client({ connection, namespace: 'default' });
    const input = startInput(repo.dir, { supervised: false });
    const before = api.runs.size;
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, {
      taskQueue,
      workflowId: workflowIdFor(input.engineerRunId),
      args: [input],
    });
    await expect(handle.result()).rejects.toBeInstanceOf(WorkflowFailedError);
    expect(api.runs.size).toBe(before);
  }, 120_000);

  it('abandons every registered run when a prepared lesson is retired before disclosure', async () => {
    const client = new Client({ connection, namespace: 'default' });
    const workOrder = api.addWorkOrder({ key: revokedWorkOrderKey, risk_classification: 'medium' });
    const input = startInput(repo.dir, { workOrderKey: workOrder.key });
    const lesson = api.addLesson({
      key: 'math-add-lesson', title: 'add() in the math module must sum its arguments',
      applicability: { repository_refs: [input.repositoryRef], tags: ['add', 'math', 'sum'] },
    });
    api.fixtureVerifyLesson(lesson.id);
    claude.takeInvocations();
    const existingEpisodes = api.episodes.length;
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, {
      taskQueue,
      workflowId: workflowIdFor(input.engineerRunId),
      args: [input],
    });

    await expect(handle.result()).rejects.toMatchObject({ cause: { cause: { type: 'LessonPinUnavailable', nonRetryable: true } } });
    expect(workOrder.state).toBe('failed');
    const ids = [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId];
    expect(ids.map((id) => api.runs.get(id)?.status)).toEqual(['cancelled', 'cancelled', 'cancelled', 'cancelled']);
    expect(api.episodes).toHaveLength(existingEpisodes);
    expect(claude.takeInvocations()).toEqual([]);
  }, 120_000);

  it('stops before the next provider call when the Work Order budget is exhausted after the architect (ADR-0030)', async () => {
    const client = new Client({ connection, namespace: 'default' });
    // The fake CLI reports 0.001 USD per planning call: after the BA and the architect nothing remains.
    const workOrder = api.addWorkOrder({ key: 'WO-BUDGET', budget: { ...api.workOrder.budget, limit: '0.002' } });
    const input = startInput(repo.dir, { workOrderKey: workOrder.key });
    claude.takeInvocations();
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, { taskQueue, workflowId: workflowIdFor(input.engineerRunId), args: [input] });

    await expect(handle.result()).rejects.toMatchObject({ cause: { cause: { type: 'BudgetExhausted', nonRetryable: true } } });
    expect(claude.takeInvocations().map((i) => i.kind)).toEqual(['business_analyst', 'solution_architect']);
    expect(api.problems).toEqual([]);
    const statuses = [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId].map((id) => api.runs.get(id)?.status);
    expect(statuses).toEqual(['completed', 'completed', 'cancelled', 'cancelled']);
    const ledger = (api.runs.get(input.architectRunId)?.completions[0] as { execution_metadata: ExecutionMetadata }).execution_metadata.enforcement?.workflow_budget;
    expect(ledger).toMatchObject({ state: 'exhausted', totals: { charged_cost: '0.002' } });
    expect(ledger?.entries.map((e) => [e.stage, e.status])).toEqual([['business_analyst', 'reconciled'], ['solution_architect', 'reconciled'], ['impact_prediction', 'refused']]);
    expect(workOrder.state).toBe('failed');

    const history = await handle.fetchHistory();
    const scheduled = (history.events ?? []).map((event) => event.activityTaskScheduledEventAttributes?.activityType?.name).filter((name): name is string => Boolean(name));
    expect(scheduled).toEqual(['prepareSoftwareWorkOrder', 'executeVerticalSlice', 'abandonRuns']);
  }, 180_000);

  it('records the real outcome when an operator cancels during the engineer session (ADR-0030)', async () => {
    const client = new Client({ connection, namespace: 'default' });
    const workOrder = api.addWorkOrder({ key: 'WO-CANCEL' });
    const input = startInput(repo.dir, { workOrderKey: workOrder.key });
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, { taskQueue: slowTaskQueue, workflowId: workflowIdFor(input.engineerRunId), args: [input] });
    const deadline = Date.now() + 60_000;
    while (!slowClaude.sessionStarted() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(slowClaude.sessionStarted()).toBe(true);
    await handle.cancel();

    await expect(handle.result()).rejects.toBeInstanceOf(WorkflowFailedError);
    const description = await handle.describe();
    expect(description.status.name).toBe('CANCELLED');
    expect(api.problems).toEqual([]);
    // Planning calls completed with their real usage; the engineer run is cancelled with its metadata, never left running.
    expect([input.businessAnalystRunId, input.architectRunId].map((id) => api.runs.get(id)?.status)).toEqual(['completed', 'completed']);
    const engineer = api.runs.get(input.engineerRunId);
    expect(engineer?.status).toBe('cancelled');
    expect(engineer?.completions).toHaveLength(1);
    const engineerLedger = (engineer?.completions[0] as { execution_metadata: ExecutionMetadata }).execution_metadata.enforcement?.workflow_budget;
    expect(engineerLedger?.entries.find((e) => e.stage === 'engineer_session')).toMatchObject({ status: 'reconciled', cost_measurement: 'unknown' });
    expect(api.runs.get(input.qaRunId)?.status).toBe('cancelled');
    expect(workOrder.state).toBe('failed');
    const history = await handle.fetchHistory();
    const scheduled = (history.events ?? []).map((event) => event.activityTaskScheduledEventAttributes?.activityType?.name).filter((name): name is string => Boolean(name));
    expect(scheduled).toEqual(['prepareSoftwareWorkOrder', 'executeVerticalSlice', 'recordSliceOutcome']);
  }, 180_000);

  it('abandons the slice when a lesson is retired between model calls (continuous revocation, ADR-0031)', async () => {
    const client = new Client({ connection, namespace: 'default' });
    const workOrder = api.addWorkOrder({ key: midSliceWorkOrderKey, risk_classification: 'medium' });
    const input = startInput(repo.dir, { workOrderKey: workOrder.key });
    const lesson = api.addLesson({
      key: 'mid-slice-lesson', title: 'add() in the math module must sum its arguments',
      applicability: { repository_refs: [input.repositoryRef], tags: ['add', 'math', 'sum'] },
    });
    api.fixtureVerifyLesson(lesson.id);
    claude.takeInvocations();
    const existingEpisodes = api.episodes.length;
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, { taskQueue, workflowId: workflowIdFor(input.engineerRunId), args: [input] });

    await expect(handle.result()).rejects.toMatchObject({ cause: { cause: { type: 'LessonPinUnavailable', nonRetryable: true } } });
    expect(workOrder.state).toBe('failed');
    const ids = [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId];
    // The business analyst's call finished before the retirement: it is recorded with its real usage (ADR-0030).
    // Every later run is cancelled before any model receives the lesson again (ADR-0031).
    expect(ids.map((id) => api.runs.get(id)?.status)).toEqual(['completed', 'cancelled', 'cancelled', 'cancelled']);
    const baMetadata = (api.runs.get(input.businessAnalystRunId)?.completions[0] as { execution_metadata: ExecutionMetadata }).execution_metadata;
    expect(baMetadata.harness.experience_refs.map((ref) => ref.id)).toContain(lesson.id);
    expect(api.episodes).toHaveLength(existingEpisodes);
    // The business analyst received the lesson before it was retired; no later call did.
    expect(claude.takeInvocations().map((invocation) => invocation.kind)).toEqual(['business_analyst']);
  }, 120_000);

  it('blocks the Work Order for clarification after the analyst and runs no later stage (ADR-0032)', async () => {
    const client = new Client({ connection, namespace: 'default' });
    const input = startInput(repo.dir);
    const handle = await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, {
      taskQueue: clarifyTaskQueue,
      workflowId: workflowIdFor(input.engineerRunId),
      args: [input],
    });
    const result: SoftwareWorkOrderResult = await handle.result();

    expect(clarifyApi.problems).toEqual([]);
    expect(result).toMatchObject({ clarification: { status: 'blocked', blocking: 1 }, engineerStatus: 'cancelled', qaStatus: 'cancelled', episode: null });
    expect(clarifyApi.workOrder.state).toBe('blocked');
    expect(clarifyApi.transitions.at(-1)).toMatchObject({ event: 'block', reason_code: 'clarification_required' });
    const ids = [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId];
    expect(ids.map((id) => clarifyApi.runs.get(id)?.status)).toEqual(['completed', 'cancelled', 'cancelled', 'cancelled']);
    expect(clarifyApi.currentClarifications('WO-1').map((c) => c.blocking)).toEqual([true, false]);
    expect(clarifyClaude.takeInvocations().map((invocation) => invocation.kind)).toEqual(['business_analyst']);
    const history = await handle.fetchHistory();
    const scheduled = (history.events ?? []).map((event) => event.activityTaskScheduledEventAttributes?.activityType?.name).filter((name): name is string => Boolean(name));
    expect(scheduled).toEqual(['prepareSoftwareWorkOrder', 'executeVerticalSlice', 'recordSliceOutcome']);
  }, 180_000);
});
