import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { CoreApiError, type CoreApiClient, type ExecutionRequestRecord } from './coreApi.ts';
import type { SoftwareWorkOrderInput } from './types.ts';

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
}

export type RepositoryRegistry = Record<string, RegisteredRepository>;

export function loadRepositoryRegistry(file: string): RepositoryRegistry {
  if (!existsSync(file)) return {};
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Partial<RegisteredRepository>>;
  const registry: RepositoryRegistry = {};
  for (const [key, entry] of Object.entries(raw)) {
    const commands = entry.verificationCommands;
    if (
      !/^[a-z0-9][a-z0-9._-]{0,62}$/.test(key) ||
      typeof entry.path !== 'string' || !isAbsolute(entry.path) ||
      typeof entry.repositoryRef !== 'string' ||
      !Array.isArray(commands) || commands.length === 0 ||
      !commands.every((c) => Array.isArray(c) && c.length > 0 && c.every((a) => typeof a === 'string' && a.length > 0))
    ) {
      throw new Error(`Invalid repository registry entry "${key}" in ${file}`);
    }
    registry[key] = { path: entry.path, repositoryRef: entry.repositoryRef, verificationCommands: commands };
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
