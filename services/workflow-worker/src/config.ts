import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANTHROPIC_PLANNING_KEY_ENV } from './httpPlanning.ts';
import { DEFAULT_RUN_HEARTBEAT_MS, MAX_RUN_HEARTBEAT_MS, MIN_RUN_HEARTBEAT_MS } from './runHeartbeat.ts';
import { telemetryConfigFromEnv, TelemetryConfigError, type TelemetryConfig } from './telemetry.ts';

/** Monorepo root (holds governance/ for standards resolution). */
export const AEOS_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const DEFAULT_TASK_QUEUE = 'aeos-software-work-orders';

export interface ClaudeRunnerConfig {
  binary: string;
  /** Only these variables reach the CLI besides PATH/HOME/LANG/TMPDIR/USER. */
  env: Record<string, string>;
  bare: boolean;
  /**
   * Bash boundary of engineer sessions (ADR-0021): `native` (default) runs Bash in
   * Claude Code's sandbox and fails closed without it; `remove` drops Bash from
   * egress-denied sessions (for hosts where the sandbox is unavailable).
   */
  bashSandbox?: 'native' | 'remove';
  /** Paths sandboxed Bash may not read (the worker's secrets), besides the built-in credential list. */
  sandboxDenyReadPaths?: string[];
}

/** Where agent-written commands run (ADR-0021). */
export interface CommandIsolationConfig {
  dockerBinary: string;
  /** Host execution when Docker is unusable — only for supervised runs, only with this operator opt-in. */
  allowSupervisedHost: boolean;
  memory: string;
  cpus: string;
  pidsLimit: number;
  commandTimeoutMs: number;
  /** Default image per detected stack; the repository registry's `sandbox.image` overrides it. */
  images: { node: string; ruby: string };
}

export const DEFAULT_COMMAND_ISOLATION: Readonly<CommandIsolationConfig> = Object.freeze({
  dockerBinary: 'docker',
  allowSupervisedHost: false,
  memory: '2g',
  cpus: '2',
  pidsLimit: 512,
  commandTimeoutMs: 10 * 60_000,
  images: { node: 'node:22-bookworm-slim', ruby: 'ruby:3.3-slim' },
});

/** Worker secrets inside the AEOS checkout that sandboxed Bash must never read. */
export function workerSecretPaths(root: string = AEOS_REPO_ROOT): string[] {
  return [
    resolve(root, 'services/workflow-worker/.env.local'),
    resolve(root, 'services/core-api/tmp'),
    resolve(root, 'services/core-api/config/master.key'),
    resolve(root, 'services/core-api/config/credentials'),
  ];
}

function positiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new ConfigError(`${name} must be a positive integer`);
  return parsed;
}

/** Run heartbeat interval: an integer number of milliseconds within the bounded range. */
export function runHeartbeatInterval(value: string | undefined): number {
  const ms = positiveInt(value, DEFAULT_RUN_HEARTBEAT_MS, 'AEOS_RUN_HEARTBEAT_MS');
  if (ms < MIN_RUN_HEARTBEAT_MS || ms > MAX_RUN_HEARTBEAT_MS) {
    throw new ConfigError(`AEOS_RUN_HEARTBEAT_MS must be between ${MIN_RUN_HEARTBEAT_MS} and ${MAX_RUN_HEARTBEAT_MS}`);
  }
  return ms;
}

export function loadCommandIsolation(env: NodeJS.ProcessEnv = process.env): CommandIsolationConfig {
  return {
    dockerBinary: env['AEOS_DOCKER_BINARY'] || DEFAULT_COMMAND_ISOLATION.dockerBinary,
    allowSupervisedHost: env['AEOS_ALLOW_SUPERVISED_HOST_EXECUTION'] === '1',
    memory: env['AEOS_SANDBOX_MEMORY'] || DEFAULT_COMMAND_ISOLATION.memory,
    cpus: env['AEOS_SANDBOX_CPUS'] || DEFAULT_COMMAND_ISOLATION.cpus,
    pidsLimit: positiveInt(env['AEOS_SANDBOX_PIDS_LIMIT'], DEFAULT_COMMAND_ISOLATION.pidsLimit, 'AEOS_SANDBOX_PIDS_LIMIT'),
    commandTimeoutMs:
      positiveInt(env['AEOS_SANDBOX_COMMAND_TIMEOUT_MINUTES'], DEFAULT_COMMAND_ISOLATION.commandTimeoutMs / 60_000, 'AEOS_SANDBOX_COMMAND_TIMEOUT_MINUTES') * 60_000,
    images: {
      node: env['AEOS_SANDBOX_NODE_IMAGE'] || DEFAULT_COMMAND_ISOLATION.images.node,
      ruby: env['AEOS_SANDBOX_RUBY_IMAGE'] || DEFAULT_COMMAND_ISOLATION.images.ruby,
    },
  };
}

/** An official CLI runner other than Claude Code (Codex, Gemini) — ADR-0022. */
export interface CliRunnerConfig {
  binary: string;
  /** Only these variables reach the CLI besides PATH/HOME/LANG/TMPDIR/USER (an API key when configured). */
  env: Record<string, string>;
  /**
   * Codex only: the operator accepts that Codex's sandbox does not confine reads
   * (`AEOS_CODEX_ALLOW_UNCONFINED_READS=1`, ADR-0021 amendment 1). Without it a Work Order
   * routed to Codex is refused before any run is registered.
   */
  allowUnconfinedReads?: boolean;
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
  codex?: CliRunnerConfig;
  gemini?: CliRunnerConfig;
  /** Dedicated key for an explicitly requested supervised HTTP planning call. */
  anthropicPlanningKey?: string;
  /** Command isolation (ADR-0021). */
  isolation: CommandIsolationConfig;
  /** Operator-local registry of repositories the manager UI may target (ADR-0017). */
  repositoriesFile: string;
  /** How often queued execution requests are polled; 0 disables the dispatcher. */
  dispatchIntervalMs: number;
  /** How often due schedule occurrences are claimed (ADR-0023); 0 disables the scheduler. */
  schedulerIntervalMs: number;
  /** Lease asked for when claiming schedule occurrences. */
  schedulerLeaseSeconds: number;
  /** Interval of run heartbeats to core-api during an activity (AEOS_RUN_HEARTBEAT_MS, 10–60 s). */
  runHeartbeatMs: number;
  /** OpenTelemetry signals (ADR-0038): off unless OTEL_TRACES_EXPORTER / OTEL_METRICS_EXPORTER name an exporter. */
  telemetry: TelemetryConfig;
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
  const anthropicPlanningKey = env[ANTHROPIC_PLANNING_KEY_ENV]?.trim();
  const codexKey = env['CODEX_API_KEY']?.trim();
  const geminiKey = env['GEMINI_API_KEY']?.trim();
  const bashSandbox = env['AEOS_CLAUDE_BASH_SANDBOX'] ?? 'native';
  if (bashSandbox !== 'native' && bashSandbox !== 'remove') {
    throw new ConfigError('AEOS_CLAUDE_BASH_SANDBOX must be "native" or "remove"');
  }
  const repositoriesFile = env['AEOS_REPOSITORIES_FILE'] ?? resolve(AEOS_REPO_ROOT, 'services/workflow-worker/repositories.local.json');
  let telemetry: TelemetryConfig;
  try {
    telemetry = telemetryConfigFromEnv(env);
  } catch (error) {
    if (error instanceof TelemetryConfigError) throw new ConfigError(error.message);
    throw error;
  }
  return {
    codex: {
      binary: env['AEOS_CODEX_BINARY'] ?? 'codex',
      env: codexKey ? { CODEX_API_KEY: codexKey } : {},
      ...(env['AEOS_CODEX_ALLOW_UNCONFINED_READS'] === '1' ? { allowUnconfinedReads: true } : {}),
    },
    gemini: { binary: env['AEOS_GEMINI_BINARY'] ?? 'gemini', env: geminiKey ? { GEMINI_API_KEY: geminiKey } : {} },
    ...(anthropicPlanningKey ? { anthropicPlanningKey } : {}),
    coreApiUrl: (env['AEOS_CORE_API_URL'] ?? 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    apiToken,
    temporalAddress: env['TEMPORAL_ADDRESS'] ?? '127.0.0.1:7233',
    temporalNamespace: env['TEMPORAL_NAMESPACE'] ?? 'default',
    taskQueue: env['AEOS_TASK_QUEUE'] ?? DEFAULT_TASK_QUEUE,
    registryRoot: env['AEOS_REGISTRY_ROOT'] ?? AEOS_REPO_ROOT,
    worktreeParentDir: env['AEOS_WORKTREE_PARENT_DIR'] || undefined,
    repositoriesFile,
    dispatchIntervalMs: Number(env['AEOS_DISPATCH_INTERVAL_MS'] ?? '10000'),
    schedulerIntervalMs: Number(env['AEOS_SCHEDULER_INTERVAL_MS'] ?? '30000'),
    schedulerLeaseSeconds: Number(env['AEOS_SCHEDULER_LEASE_SECONDS'] ?? '900'),
    runHeartbeatMs: runHeartbeatInterval(env['AEOS_RUN_HEARTBEAT_MS']),
    telemetry,
    claude: {
      binary: env['AEOS_CLAUDE_BINARY'] ?? 'claude',
      env: anthropicKey ? { ANTHROPIC_API_KEY: anthropicKey } : {},
      bare: Boolean(anthropicKey),
      bashSandbox,
      sandboxDenyReadPaths: [...new Set([...workerSecretPaths(), repositoriesFile])],
    },
    isolation: loadCommandIsolation(env),
  };
}
