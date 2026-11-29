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
  let nativeConnection: NativeConnection;
  let connection: Connection;
  let worker: Worker;
  let running: Promise<void>;

  beforeAll(async () => {
    nativeConnection = await NativeConnection.connect({ address });
    connection = await Connection.connect({ address });
    worker = await Worker.create({
      connection: nativeConnection,
      namespace: 'default',
      taskQueue,
      workflowsPath: fileURLToPath(new URL('../src/workflows.ts', import.meta.url)),
      activities: createActivities({
        coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
        claude: { binary: 'claude', env: {}, bare: false },
        registryRoot: fileURLToPath(new URL('../../..', import.meta.url)),
        // Fixture commands use the host node binary: supervised host execution, recorded as such (ADR-0021).
        isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
        spawnFn: claude.spawnFn,
      }),
    });
    running = worker.run();
  }, 120_000);

  afterAll(async () => {
    worker?.shutdown();
    await running;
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
});
