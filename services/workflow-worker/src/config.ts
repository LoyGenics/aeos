import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Monorepo root (holds governance/ for standards resolution). */
export const AEOS_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const DEFAULT_TASK_QUEUE = 'aeos-software-work-orders';

export interface ClaudeRunnerConfig {
  binary: string;
  /** Only these variables reach the CLI besides PATH/HOME/LANG/TMPDIR/USER. */
  env: Record<string, string>;
  bare: boolean;
}

export interface WorkerConfig {
  coreApiUrl: string;
  apiToken: string;
  temporalAddress: string;
  temporalNamespace: string;
  taskQueue: string;
  registryRoot: string;
  worktreeParentDir: string | undefined;
  claude: ClaudeRunnerConfig;
  /** Operator-local registry of repositories the manager UI may target (ADR-0017). */
  repositoriesFile: string;
  /** How often queued execution requests are polled; 0 disables the dispatcher. */
  dispatchIntervalMs: number;
  /** How often due schedule occurrences are claimed (ADR-0023); 0 disables the scheduler. */
  schedulerIntervalMs: number;
  /** Lease asked for when claiming schedule occurrences. */
  schedulerLeaseSeconds: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/**
 * Reads worker configuration from the environment. The API token is required
 * and never logged; `.env.local` (git-ignored, written by
 * `bin/rails aeos:workflow_worker:provision`) is loaded by the npm scripts.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const apiToken = env['AEOS_API_TOKEN']?.trim();
  if (!apiToken) {
    throw new ConfigError(
      'AEOS_API_TOKEN is required. Run `cd services/core-api && bin/rails aeos:workflow_worker:provision` to create the service principal and services/workflow-worker/.env.local.',
    );
  }
  const anthropicKey = env['ANTHROPIC_API_KEY']?.trim();
  return {
    coreApiUrl: (env['AEOS_CORE_API_URL'] ?? 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    apiToken,
    temporalAddress: env['TEMPORAL_ADDRESS'] ?? '127.0.0.1:7233',
    temporalNamespace: env['TEMPORAL_NAMESPACE'] ?? 'default',
    taskQueue: env['AEOS_TASK_QUEUE'] ?? DEFAULT_TASK_QUEUE,
    registryRoot: env['AEOS_REGISTRY_ROOT'] ?? AEOS_REPO_ROOT,
    worktreeParentDir: env['AEOS_WORKTREE_PARENT_DIR'] || undefined,
    repositoriesFile: env['AEOS_REPOSITORIES_FILE'] ?? resolve(AEOS_REPO_ROOT, 'services/workflow-worker/repositories.local.json'),
    dispatchIntervalMs: Number(env['AEOS_DISPATCH_INTERVAL_MS'] ?? '10000'),
    schedulerIntervalMs: Number(env['AEOS_SCHEDULER_INTERVAL_MS'] ?? '30000'),
    schedulerLeaseSeconds: Number(env['AEOS_SCHEDULER_LEASE_SECONDS'] ?? '900'),
    claude: {
      binary: env['AEOS_CLAUDE_BINARY'] ?? 'claude',
      env: anthropicKey ? { ANTHROPIC_API_KEY: anthropicKey } : {},
      bare: Boolean(anthropicKey),
    },
  };
}
