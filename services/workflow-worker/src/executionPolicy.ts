import {
  CommandSandboxUnavailableError,
  defaultImageForRepository,
  DockerCommandSandbox,
  HostCommandSandbox,
  probeDocker,
  type AgentRunRequest,
  type CommandSandbox,
} from '@aeos/execution';
import type { CommandIsolationConfig } from './config.ts';
import type { RepositorySandboxPolicy, ResolvedCommandIsolation, SoftwareWorkOrderInput } from './types.ts';

/**
 * Execution policy enforced by the worker at the boundary (ADR-0021):
 * where agent-written commands run, and which Work Order budgets reach the
 * engineer session.
 */

export class CommandIsolationUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandIsolationUnavailableError';
  }
}

function sandboxSettings(config: CommandIsolationConfig, policy: RepositorySandboxPolicy | undefined) {
  return {
    memory: policy?.memory ?? config.memory,
    cpus: policy?.cpus ?? config.cpus,
    pidsLimit: policy?.pidsLimit ?? config.pidsLimit,
    commandTimeoutMs: policy?.commandTimeoutMinutes ? policy.commandTimeoutMinutes * 60_000 : config.commandTimeoutMs,
  };
}

function containerSandbox(config: CommandIsolationConfig, input: SoftwareWorkOrderInput, image: string): DockerCommandSandbox {
  return new DockerCommandSandbox({
    image,
    dockerBinary: config.dockerBinary,
    // Egress only when the operator's repository registry explicitly allows it.
    network: input.sandbox?.allowNetworkEgress === true ? 'egress' : 'none',
    ...sandboxSettings(config, input.sandbox),
    labels: { 'aeos.engineer-run': input.engineerRunId },
  });
}

/**
 * Decides where verification, regression and QA commands run — before any run
 * is registered or the Work Order moves. Docker is required; when it is not
 * usable the run fails closed, unless a person supervises it AND the operator
 * opted in to host execution (`AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1`), in
 * which case the run is recorded as `host`.
 */
export async function resolveCommandIsolation(
  config: CommandIsolationConfig,
  input: SoftwareWorkOrderInput,
): Promise<ResolvedCommandIsolation> {
  const image = input.sandbox?.image ?? defaultImageForRepository(input.repoDir, config.images);
  let unavailable: string;
  if (!image) {
    unavailable = `No container image for repository ${input.repositoryRef}: set "sandbox.image" in the repository registry (no package.json or Gemfile to pick a default).`;
  } else {
    const probe = await probeDocker(config.dockerBinary);
    if (probe.available) {
      const sandbox = containerSandbox(config, input, image);
      try {
        await sandbox.prepare();
        return {
          mode: 'container',
          image,
          imageDigest: sandbox.imageDigest,
          network: input.sandbox?.allowNetworkEgress === true ? 'egress' : 'none',
          reason: `${probe.reason} Commands run in ${image}.`,
        };
      } catch (error) {
        unavailable = error instanceof CommandSandboxUnavailableError ? error.message : String(error);
      }
    } else {
      unavailable = probe.reason;
    }
  }
  if (input.supervised && config.allowSupervisedHost) {
    return {
      mode: 'host',
      image: null,
      imageDigest: null,
      network: 'host',
      reason: `Container isolation unavailable (${unavailable}). Supervised run; the operator allowed host execution (AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1).`.slice(0, 500),
    };
  }
  throw new CommandIsolationUnavailableError(
    `Agent-written commands must run in a container and none is available: ${unavailable} ` +
      (input.supervised
        ? 'To run this supervised Work Order on the host anyway, start the worker with AEOS_ALLOW_SUPERVISED_HOST_EXECUTION=1.'
        : 'Unattended runs never fall back to the host.'),
  );
}

/** Builds the command sandbox the vertical slice uses, from the decision made in prepare. */
export function createCommandSandbox(
  config: CommandIsolationConfig,
  input: SoftwareWorkOrderInput,
  resolved: ResolvedCommandIsolation,
): CommandSandbox {
  if (resolved.mode === 'host') {
    return new HostCommandSandbox({ reason: resolved.reason, commandTimeoutMs: sandboxSettings(config, input.sandbox).commandTimeoutMs });
  }
  // A container decision never degrades to the host: if Docker disappears, the commands fail.
  return containerSandbox(config, input, resolved.image as string);
}

const DECIMAL_LIMIT = /^[0-9]+(\.[0-9]{1,4})?$/;

function normalizeDecimal(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const intPart = whole.replace(/^0+(?=\d)/, '');
  const frac = fraction.replace(/0+$/, '');
  return frac.length > 0 ? `${intPart}.${frac}` : intPart;
}

const isInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * Maps a Work Order `budget` (work-order.v1) to engineer run budgets. Invalid or
 * missing fields keep the pipeline defaults. The whole Work Order limit caps the
 * engineer session; planning and prediction calls are capped by turns only.
 */
export function runBudgetsFromWorkOrder(budget: Record<string, unknown> | null | undefined): Partial<AgentRunRequest['budgets']> {
  if (!budget || typeof budget !== 'object') return {};
  const out: Partial<AgentRunRequest['budgets']> = {};
  if (typeof budget['currency'] === 'string' && /^[A-Z]{3}$/.test(budget['currency'])) out.currency = budget['currency'];
  if (typeof budget['limit'] === 'string' && DECIMAL_LIMIT.test(budget['limit'])) out.cost_limit = normalizeDecimal(budget['limit']);
  if (budget['token_limit'] === null || isInt(budget['token_limit'], 0, Number.MAX_SAFE_INTEGER)) {
    out.token_limit = budget['token_limit'] as number | null;
  }
  if (isInt(budget['max_wall_clock_minutes'], 1, Number.MAX_SAFE_INTEGER)) {
    out.max_wall_clock_minutes = Math.min(budget['max_wall_clock_minutes'], 1440);
  }
  if (isInt(budget['max_retries'], 0, 10)) out.max_retries = budget['max_retries'];
  return out;
}
