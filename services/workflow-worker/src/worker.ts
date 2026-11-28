import { fileURLToPath } from 'node:url';
import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities } from './activities.ts';
import { loadConfig } from './config.ts';
import { CoreApiClient } from './coreApi.ts';

/** Starts the AEOS Software Work Order worker (`pnpm --filter @aeos/workflow-worker worker`). */
export async function runWorker(): Promise<void> {
  const config = loadConfig();
  // Verification commands run agent-written code with this process's environment:
  // keep credentials only in the config object, never in process.env.
  delete process.env['AEOS_API_TOKEN'];
  delete process.env['ANTHROPIC_API_KEY'];
  const connection = await NativeConnection.connect({ address: config.temporalAddress });
  try {
    const worker = await Worker.create({
      connection,
      namespace: config.temporalNamespace,
      taskQueue: config.taskQueue,
      workflowsPath: fileURLToPath(new URL('./workflows.ts', import.meta.url)),
      activities: createActivities({
        coreApi: new CoreApiClient({ baseUrl: config.coreApiUrl, token: config.apiToken }),
        claude: config.claude,
        registryRoot: config.registryRoot,
        ...(config.worktreeParentDir ? { worktreeParentDir: config.worktreeParentDir } : {}),
      }),
      // One agent session at a time per worker keeps subscription quota and the host predictable.
      maxConcurrentActivityTaskExecutions: 2,
    });
    console.log(
      `[workflow-worker] polling ${config.taskQueue} on ${config.temporalAddress}/${config.temporalNamespace}; core-api ${config.coreApiUrl}; claude auth ${config.claude.bare ? 'ANTHROPIC_API_KEY (--bare)' : 'local CLI login'}`,
    );
    await worker.run();
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runWorker().catch((error: unknown) => {
    console.error(`[workflow-worker] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
