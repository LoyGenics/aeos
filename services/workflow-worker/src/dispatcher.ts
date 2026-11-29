import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { CoreApiError, type CoreApiClient, type ExecutionRequestRecord } from './coreApi.ts';
import type { RepositorySandboxPolicy, SoftwareWorkOrderInput } from './types.ts';

/**
 * Turns execution requests made in the manager UI into workflows (ADR-0017).
 * Repositories and their verification commands come only from the operator's
 * local registry file, never from the request, so the web can choose *which*
 * registered repository to work on but can never send a path or a command.
 */

export interface RegisteredRepository {
  path: string;
  repositoryRef: string;
  verificationCommands: string[][];
  /** Container policy for this repository's commands (ADR-0021). */
  sandbox?: RepositorySandboxPolicy;
}

export type RepositoryRegistry = Record<string, RegisteredRepository>;

/** Validates the optional `sandbox` block; returns null when it is malformed. */
function parseSandboxPolicy(raw: unknown): RepositorySandboxPolicy | null | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const known = new Set(['image', 'allowNetworkEgress', 'memory', 'cpus', 'pidsLimit', 'commandTimeoutMinutes']);
  if (Object.keys(entry).some((k) => !known.has(k))) return null;
  const policy: RepositorySandboxPolicy = {};
  if (entry['image'] !== undefined) {
    if (typeof entry['image'] !== 'string' || !/^[a-z0-9][a-z0-9._/:@-]{0,254}$/i.test(entry['image'])) return null;
    policy.image = entry['image'];
  }
  if (entry['allowNetworkEgress'] !== undefined) {
    if (typeof entry['allowNetworkEgress'] !== 'boolean') return null;
    policy.allowNetworkEgress = entry['allowNetworkEgress'];
  }
  if (entry['memory'] !== undefined) {
    if (typeof entry['memory'] !== 'string' || !/^[1-9][0-9]*[bkmg]$/i.test(entry['memory'])) return null;
    policy.memory = entry['memory'];
  }
  if (entry['cpus'] !== undefined) {
    if (typeof entry['cpus'] !== 'string' || !/^(0|[1-9][0-9]*)(\.[0-9]*[1-9])?$/.test(entry['cpus'])) return null;
    policy.cpus = entry['cpus'];
  }
  for (const key of ['pidsLimit', 'commandTimeoutMinutes'] as const) {
    if (entry[key] === undefined) continue;
    const value = entry[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return null;
    policy[key] = value;
  }
  return policy;
}

export function loadRepositoryRegistry(file: string): RepositoryRegistry {
  if (!existsSync(file)) return {};
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Partial<RegisteredRepository> & { sandbox?: unknown }>;
  const registry: RepositoryRegistry = {};
  for (const [key, entry] of Object.entries(raw)) {
    const commands = entry.verificationCommands;
    const sandbox = parseSandboxPolicy(entry.sandbox);
    if (
      !/^[a-z0-9][a-z0-9._-]{0,62}$/.test(key) ||
      typeof entry.path !== 'string' || !isAbsolute(entry.path) ||
      typeof entry.repositoryRef !== 'string' ||
      !Array.isArray(commands) || commands.length === 0 ||
      !commands.every((c) => Array.isArray(c) && c.length > 0 && c.every((a) => typeof a === 'string' && a.length > 0)) ||
      sandbox === null
    ) {
      throw new Error(`Invalid repository registry entry "${key}" in ${file}`);
    }
    registry[key] = { path: entry.path, repositoryRef: entry.repositoryRef, verificationCommands: commands, ...(sandbox ? { sandbox } : {}) };
  }
  return registry;
}

/** RFC 9562 version-8 UUID derived from the request id, so retries reuse the same run ids. */
export function derivedUuid(seed: string): string {
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function inputForRequest(request: ExecutionRequestRecord, repo: RegisteredRepository): SoftwareWorkOrderInput {
  return {
    workOrderKey: request.work_order_key,
    businessAnalystHandle: request.agents.business_analyst,
    architectHandle: request.agents.architect,
    engineerHandle: request.agents.engineer,
    qaHandle: request.agents.qa,
    repoDir: repo.path,
    repositoryRef: repo.repositoryRef,
    verificationCommands: repo.verificationCommands,
    dataOrigin: 'production',
    // A person asked for this run from the manager UI and follows it there.
    supervised: true,
    claude: { model: request.model, maxTurns: null },
    ...(repo.sandbox ? { sandbox: repo.sandbox } : {}),
    // The requester chose a run without prior experience (memory "none", ADR-0019).
    ...(request.skip_experience === true ? { skipExperience: true } : {}),
    businessAnalystRunId: derivedUuid(`${request.id}:business_analyst`),
    architectRunId: derivedUuid(`${request.id}:architect`),
    engineerRunId: derivedUuid(`${request.id}:engineer`),
    qaRunId: derivedUuid(`${request.id}:qa`),
  };
}

export interface DispatcherDeps {
  coreApi: CoreApiClient;
  repositories: () => RepositoryRegistry;
  /** Starts the workflow; must be idempotent for an existing workflow id. */
  startWorkflow: (workflowId: string, input: SoftwareWorkOrderInput) => Promise<void>;
  log?: (message: string) => void;
}

export interface TickResult {
  started: string[];
  rejected: string[];
  errors: string[];
}

export function createDispatcher(deps: DispatcherDeps) {
  const log = deps.log ?? (() => undefined);

  async function launch(request: ExecutionRequestRecord, repo: RegisteredRepository, result: TickResult) {
    const workflowId = request.workflow_id ?? `execution-request-${request.id}`;
    await deps.startWorkflow(workflowId, inputForRequest(request, repo));
    await deps.coreApi.startExecutionRequest(request.id);
    result.started.push(request.id);
    log(`started ${workflowId} for ${request.work_order_key}`);
  }

  return {
    async tick(): Promise<TickResult> {
      const result: TickResult = { started: [], rejected: [], errors: [] };
      const registry = deps.repositories();

      // Recover requests claimed earlier whose workflow start was not confirmed.
      for (const request of await deps.coreApi.listExecutionRequests('claimed')) {
        const repo = registry[request.repository_key];
        if (!repo) continue;
        try {
          await launch(request, repo, result);
        } catch (error) {
          // Another worker's claim (422) or a transient failure: leave it for the next tick.
          result.errors.push(`${request.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      for (const request of await deps.coreApi.listExecutionRequests('queued')) {
        const repo = registry[request.repository_key];
        try {
          if (!repo) {
            await deps.coreApi.rejectExecutionRequest(
              request.id,
              `Repository "${request.repository_key}" is not registered on this workflow worker.`,
            );
            result.rejected.push(request.id);
            log(`rejected ${request.id}: unknown repository ${request.repository_key}`);
            continue;
          }
          const claimed = await deps.coreApi.claimExecutionRequest(request.id);
          await launch(claimed, repo, result);
        } catch (error) {
          if (error instanceof CoreApiError && error.status === 422) continue; // claimed or rejected meanwhile
          result.errors.push(`${request.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return result;
    },
  };
}
