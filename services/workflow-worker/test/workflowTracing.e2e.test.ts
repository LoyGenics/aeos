import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities } from '../src/activities.ts';
import { DEFAULT_COMMAND_ISOLATION } from '../src/config.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { SOFTWARE_WORK_ORDER_WORKFLOW, workflowIdFor } from '../src/names.ts';
import { clientTracingInterceptors, startTelemetry, workerTracingOptions, type TelemetryHandle } from '../src/telemetrySdk.ts';
import type { SoftwareWorkOrderResult } from '../src/types.ts';
import { activityWorkflowId } from '../src/worker.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput } from './helpers.ts';

/**
 * ADR-0038 on a real Temporal server: with traces on, the workflow span (exported from the
 * sandbox through the sink), the activity spans and the core-api client spans form one trace,
 * and every core-api request carries that trace's `traceparent`. Enabled with
 * AEOS_TEMPORAL_E2E=1 (`pnpm --filter @aeos/workflow-worker test:e2e`).
 */
const enabled = process.env['AEOS_TEMPORAL_E2E'] === '1';
const address = process.env['TEMPORAL_ADDRESS'] ?? '127.0.0.1:7233';

describe.skipIf(!enabled)('tracing softwareWorkOrderWorkflow on Temporal', () => {
  const taskQueue = `aeos-e2e-tracing-${randomUUID()}`;
  const repo = createRepo();
  const claude = fakeClaude('success');
  const api = fakeCoreApi();
  const spans = new InMemorySpanExporter();
  const sent: Array<Record<string, string>> = [];
  let telemetry: TelemetryHandle;
  let nativeConnection: NativeConnection;
  let connection: Connection;
  let worker: Worker;
  let running: Promise<void>;

  beforeAll(async () => {
    telemetry = startTelemetry({ traces: 'console', metrics: null, serviceName: 'aeos-workflow-worker-e2e' }, { spanExporter: spans });
    api.workOrder.title = 'Tracing canary title';
    nativeConnection = await NativeConnection.connect({ address });
    connection = await Connection.connect({ address });
    worker = await Worker.create({
      connection: nativeConnection,
      namespace: 'default',
      taskQueue,
      workflowsPath: fileURLToPath(new URL('../src/workflows.ts', import.meta.url)),
      activities: createActivities({
        coreApi: new CoreApiClient({
          baseUrl: 'http://core-api.test', token: 'aeos_test', correlationId: activityWorkflowId,
          fetchFn: (url, init) => {
            sent.push({ ...(init.headers as Record<string, string>) });
            return api.fetchFn(url, init);
          },
        }),
        claude: { binary: 'claude', env: {}, bare: false },
        registryRoot: fileURLToPath(new URL('../../..', import.meta.url)),
        isolation: { ...DEFAULT_COMMAND_ISOLATION, dockerBinary: '/nonexistent/aeos-docker', allowSupervisedHost: true },
        spawnFn: claude.spawnFn,
      }),
      ...workerTracingOptions(telemetry),
    });
    running = worker.run();
  }, 120_000);

  afterAll(async () => {
    worker?.shutdown();
    await running;
    await connection?.close();
    await nativeConnection?.close();
    await telemetry?.shutdown();
    repo.cleanup();
    claude.cleanup();
  });

  it('exports one trace from the client start through the workflow, activities and core-api requests', async () => {
    const interceptors = clientTracingInterceptors(telemetry);
    const client = new Client({ connection, namespace: 'default', ...(interceptors ? { interceptors } : {}) });
    const input = startInput(repo.dir);
    const workflowId = workflowIdFor(input.engineerRunId);
    const result: SoftwareWorkOrderResult = await client.workflow.execute(SOFTWARE_WORK_ORDER_WORKFLOW, { taskQueue, workflowId, args: [input] });
    expect(result.engineerStatus).toBe('completed');
    await telemetry.forceFlush();

    const exported = spans.getFinishedSpans();
    const start = exported.find((s) => s.name === `StartWorkflow:${SOFTWARE_WORK_ORDER_WORKFLOW}`);
    const run = exported.find((s) => s.name === `RunWorkflow:${SOFTWARE_WORK_ORDER_WORKFLOW}`);
    expect(start).toBeDefined();
    expect(run).toBeDefined();
    const traceId = start?.spanContext().traceId;
    expect(run?.spanContext().traceId).toBe(traceId);
    expect(exported.filter((s) => s.name.startsWith('RunActivity:')).every((s) => s.spanContext().traceId === traceId)).toBe(true);
    expect(sent.length).toBeGreaterThan(0);
    for (const headers of sent) {
      expect(headers['X-Correlation-Id']).toBe(workflowId);
      expect(headers['traceparent']).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
    }
    expect(JSON.stringify(exported.map((s) => [s.name, s.attributes, s.events, s.status]))).not.toMatch(/canary|You are|Business Analyst|aeos_test/i);
  }, 120_000);
});
