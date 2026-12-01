import { fileURLToPath } from 'node:url';
import { Client, Connection, WorkflowExecutionAlreadyStartedError } from '@temporalio/client';
import { Context } from '@temporalio/activity';
import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities } from './activities.ts';
import { loadConfig } from './config.ts';
import { CoreApiClient } from './coreApi.ts';
import { createDispatcher, loadRepositoryRegistry } from './dispatcher.ts';
import { SOFTWARE_WORK_ORDER_WORKFLOW } from './names.ts';
import { createRadarScanner } from './radar/scan.ts';
import { HTTP_PLANNING_KEY_ENVS } from './httpPlanning.ts';
import { createScheduler } from './scheduler.ts';
import type { TelemetryHandle } from './telemetrySdk.ts';

/** The Temporal workflow id when called inside an activity; undefined elsewhere (dispatcher, scheduler ticks). */
export function activityWorkflowId(): string | undefined {
  try {
    return Context.current().info.workflowExecution?.workflowId;
  } catch {
    return undefined;
  }
}

/** Starts the AEOS Software Work Order worker (`pnpm --filter @aeos/workflow-worker worker`). */
export async function runWorker(): Promise<void> {
  const config = loadConfig();
  // Verification commands run agent-written code with this process's environment:
  // keep credentials only in the config object, never in process.env.
  delete process.env['AEOS_API_TOKEN'];
  delete process.env['ANTHROPIC_API_KEY'];
  delete process.env['CODEX_API_KEY'];
  delete process.env['GEMINI_API_KEY'];
  for (const name of HTTP_PLANNING_KEY_ENVS) Reflect.deleteProperty(process.env, name);
  // OpenTelemetry (ADR-0038): the SDK is loaded only when an OTEL_*_EXPORTER variable turns a signal on.
  const sdk = config.telemetry.traces || config.telemetry.metrics ? await import('./telemetrySdk.ts') : null;
  const telemetry: TelemetryHandle | null = sdk ? sdk.startTelemetry(config.telemetry) : null;
  const connection = await NativeConnection.connect({ address: config.temporalAddress });
  const clientConnection = await Connection.connect({ address: config.temporalAddress });
  const coreApi = new CoreApiClient({ baseUrl: config.coreApiUrl, token: config.apiToken, correlationId: activityWorkflowId });
  const clientInterceptors = sdk?.clientTracingInterceptors(telemetry);
  const client = new Client({ connection: clientConnection, namespace: config.temporalNamespace, ...(clientInterceptors ? { interceptors: clientInterceptors } : {}) });
  const dispatcher = createDispatcher({
    coreApi,
    repositories: () => loadRepositoryRegistry(config.repositoriesFile),
    startWorkflow: async (workflowId, input) => {
      try {
        await client.workflow.start(SOFTWARE_WORK_ORDER_WORKFLOW, { taskQueue: config.taskQueue, workflowId, args: [input] });
      } catch (error) {
        if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
      }
    },
    log: (message) => console.log(`[workflow-worker] ${message}`),
  });
  let ticking = false;
  const timer =
    config.dispatchIntervalMs > 0
      ? setInterval(() => {
          if (ticking) return;
          ticking = true;
          dispatcher
            .tick()
            .then((r) => r.errors.forEach((e) => console.error(`[workflow-worker] dispatch: ${e}`)))
            .catch((error: unknown) => console.error(`[workflow-worker] dispatch failed: ${error instanceof Error ? error.message : String(error)}`))
            .finally(() => {
              ticking = false;
            });
        }, config.dispatchIntervalMs)
      : null;
  // Scheduled operations (ADR-0023): its own interval, never overlapping itself.
  const scheduler = createScheduler({
    coreApi,
    scanRadar: createRadarScanner({ coreApi, selfRoot: config.registryRoot, repositoriesFile: config.repositoriesFile }),
    leaseSeconds: config.schedulerLeaseSeconds,
    log: (message) => console.log(`[workflow-worker] scheduler: ${message}`),
  });
  let scheduling = false;
  const schedulerTimer =
    config.schedulerIntervalMs > 0
      ? setInterval(() => {
          if (scheduling) return;
          scheduling = true;
          scheduler
            .tick()
            .then((r) => r.errors.forEach((e) => console.error(`[workflow-worker] scheduler: ${e}`)))
            .finally(() => {
              scheduling = false;
            });
        }, config.schedulerIntervalMs)
      : null;
  try {
    const worker = await Worker.create({
      connection,
      namespace: config.temporalNamespace,
      taskQueue: config.taskQueue,
      workflowsPath: fileURLToPath(new URL('./workflows.ts', import.meta.url)),
      activities: createActivities({
        coreApi,
        claude: config.claude,
        ...(config.codex ? { codex: config.codex } : {}),
        ...(config.gemini ? { gemini: config.gemini } : {}),
        httpPlanningKeys: config.httpPlanningKeys,
        registryRoot: config.registryRoot,
        isolation: config.isolation,
        ...(config.worktreeParentDir ? { worktreeParentDir: config.worktreeParentDir } : {}),
        runHeartbeatMs: config.runHeartbeatMs,
      }),
      // At most two activities at once (two agent sessions can overlap); this bounds subscription quota and host load.
      maxConcurrentActivityTaskExecutions: 2,
      // Workflow and activity spans; nothing when traces are off.
      ...(sdk ? sdk.workerTracingOptions(telemetry) : {}),
    });
    console.log(
      `[workflow-worker] polling ${config.taskQueue} on ${config.temporalAddress}/${config.temporalNamespace}; core-api ${config.coreApiUrl}; claude auth ${config.claude.bare ? 'ANTHROPIC_API_KEY (--bare)' : 'local CLI login'}; commands in containers via ${config.isolation.dockerBinary}${config.isolation.allowSupervisedHost ? ' (supervised host fallback allowed)' : ''}; claude bash sandbox ${config.claude.bashSandbox ?? 'native'}; repositories ${Object.keys(loadRepositoryRegistry(config.repositoriesFile)).join(', ') || 'none registered'}; scheduler ${config.schedulerIntervalMs > 0 ? `every ${config.schedulerIntervalMs} ms` : 'disabled'}; telemetry traces ${config.telemetry.traces ?? 'off'}, metrics ${config.telemetry.metrics ?? 'off'}`,
    );
    await worker.run();
  } finally {
    if (timer) clearInterval(timer);
    if (schedulerTimer) clearInterval(schedulerTimer);
    await clientConnection.close();
    await connection.close();
    await telemetry?.shutdown();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runWorker().catch((error: unknown) => {
    console.error(`[workflow-worker] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
