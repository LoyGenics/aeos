import { ApplicationFailure } from '@temporalio/common';
import {
  candidatesFromRecords,
  CLAUDE_CODE_BACKEND_KEY,
  ClaudeCodeSessionAdapter,
  CODEX_CLI_BACKEND_KEY,
  CODEX_UNCONFINED_READS_REASON,
  CodexCliSessionAdapter,
  GEMINI_CLI_BACKEND_KEY,
  GeminiCliSessionAdapter,
  predictImpact,
  routeTask,
  runClaudeStructured,
  runCodexStructured,
  runGeminiStructured,
  type AgentSessionAdapter,
  type ClaudeStructuredCallOptions,
  type ConnectionRecord,
  type DataSensitivity,
  type ExecutionBackend,
  type RoutingDecision,
  type StructuredCaller,
  type SuppliedModelContext,
  type TaskCapability,
} from '@aeos/execution';
import type { ClaudeRunnerConfig, CliRunnerConfig } from './config.ts';
import type { ExecutionBackendSummary } from './coreApi.ts';
import { HTTP_PLANNING_PROVIDERS, isHttpPlanningBackend, routeHttpPlanning } from './httpPlanning.ts';
import type { RoutedBackend } from './types.ts';

/**
 * Backend selection for a software Work Order (ADR-0022): the engineer session
 * and the read-only planning calls are routed by capability through
 * `@aeos/execution`'s router over the registered backends and active AI
 * connections, instead of a hard-coded provider. Only backends this worker has
 * an adapter for are eligible.
 */

export const WORKER_AGENT_BACKENDS: ReadonlyArray<string> = [CLAUDE_CODE_BACKEND_KEY, CODEX_CLI_BACKEND_KEY, GEMINI_CLI_BACKEND_KEY];

export interface RouteWorkOrderInput {
  backends: ReadonlyArray<ExecutionBackendSummary>;
  connections: ReadonlyArray<ConnectionRecord>;
  risk: 'low' | 'medium' | 'high' | 'critical';
  /** The Work Order's data classification (ADR-0040): a connection with a lower ceiling is refused. */
  dataClassification: DataSensitivity;
  supervised: boolean;
  preferredBackendKey?: string | null;
  /** HTTP planning backends whose dedicated worker-only key is configured (ADR-0022 amendment, ADR-0038). */
  httpPlanningKeysConfigured?: ReadonlyArray<string>;
}

function refusal(capability: TaskCapability, decision: Extract<RoutingDecision, { kind: 'refused' }>): ApplicationFailure {
  const relevant = decision.rejected.filter((r) => !r.reasons.some((x) => x.code === 'capability_missing' || x.code === 'no_adapter_on_runner'));
  const detail = decision.reasons.join(' | ');
  if (relevant.length === 0) {
    return ApplicationFailure.nonRetryable(
      `No execution backend offering "${capability}" is registered (${WORKER_AGENT_BACKENDS.join(', ')}). Run \`pnpm --filter @aeos/workflow-worker cli probe-backends --out <file>\` and \`bin/rails "aeos:execution_backends:register[<file>]"\`.`,
      'BackendNotRegistered',
    );
  }
  const all = (codes: ReadonlyArray<string>) => relevant.every((r) => r.reasons.some((x) => codes.includes(x.code)));
  if (all(['unavailable'])) return ApplicationFailure.nonRetryable(`Every backend offering "${capability}" is unavailable on this runner: ${detail}`, 'BackendUnavailable');
  // ADR-0040: the Work Order's data classification exceeds every connection's ceiling.
  if (all(['data_classification_exceeds_connection', 'restricted_data_requires_local', 'confidential_data_remote_runner'])) {
    return ApplicationFailure.nonRetryable(
      `No backend offering "${capability}" may receive this Work Order's data classification: ${detail}`,
      'DataClassificationNotPermitted',
    );
  }
  if (all(['unattended_not_permitted', 'unverified_requires_supervision'])) {
    return ApplicationFailure.nonRetryable(
      `Unattended dispatch is blocked: ${detail}. Start the run with --supervised while a person watches it.`,
      'UnattendedDispatchBlocked',
    );
  }
  return ApplicationFailure.nonRetryable(`No backend qualifies for "${capability}": ${detail}`, 'NoQualifiedBackend');
}

function routeOne(input: RouteWorkOrderInput, capability: TaskCapability): RoutedBackend {
  const records = input.backends.map((b) => ({ key: b.key, descriptor: b.descriptor }));
  const decision = routeTask(candidatesFromRecords(records, input.connections, capability), {
    capability,
    risk: input.risk,
    // The Work Order's classification (ADR-0040); descriptor-only candidates accept internal data only.
    dataClassification: input.dataClassification,
    unattended: !input.supervised,
    supportedBackendKeys: WORKER_AGENT_BACKENDS,
    preferredBackendKey: input.preferredBackendKey ?? null,
  });
  if (decision.kind === 'refused') throw refusal(capability, decision);
  const { candidate, rationale } = decision.primary;
  return {
    key: candidate.backendKey,
    connectionKey: candidate.connectionKey,
    model: candidate.model,
    availabilityStatus: candidate.availability,
    unattendedUse: candidate.unattendedUse,
    rationale,
    fallbacks: decision.fallbacks.map((f) => f.candidate.backendKey),
    billing: candidate.billing,
    price: candidate.price,
  };
}

/**
 * ADR-0021 amendment 1: Codex CLI's sandbox does not confine reads, so a Work Order routed
 * to Codex (engineer or planning) is refused unless the operator accepted unconfined reads.
 * Checked before any run is registered or the Work Order moves.
 */
export function assertRoutedBackendIsolation(routing: { engineer: RoutedBackend; planning: RoutedBackend }, deps: Pick<RunnerDeps, 'codex'>): void {
  if ([routing.engineer.key, routing.planning.key].includes(CODEX_CLI_BACKEND_KEY) && deps.codex?.allowUnconfinedReads !== true) {
    throw ApplicationFailure.nonRetryable(CODEX_UNCONFINED_READS_REASON, 'BackendIsolationUnavailable');
  }
}

/** Routes the engineer session (`coding_agent_session`) and planning calls (`structured_text`). */
export function routeWorkOrderBackends(input: RouteWorkOrderInput): { engineer: RoutedBackend; planning: RoutedBackend } {
  const preferred = input.preferredBackendKey;
  if (isHttpPlanningBackend(preferred)) {
    if (!input.supervised || !input.httpPlanningKeysConfigured?.includes(preferred)) {
      throw ApplicationFailure.nonRetryable(
        `HTTP planning on "${preferred}" requires a supervised Work Order and its dedicated runner-local key ${HTTP_PLANNING_PROVIDERS[preferred]?.keyEnv ?? ''}.`,
        'PlanningBackendUnavailable',
      );
    }
    return { engineer: routeOne(input, 'coding_agent_session'), planning: routeHttpPlanning(input, preferred).backend };
  }
  return { engineer: routeOne(input, 'coding_agent_session'), planning: routeOne(input, 'structured_text') };
}

export interface RunnerDeps {
  claude: ClaudeRunnerConfig;
  codex?: CliRunnerConfig;
  gemini?: CliRunnerConfig;
  spawnFn?: ClaudeStructuredCallOptions['spawnFn'];
}

export interface CallLimits {
  model?: string;
  maxTurns: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * Claude only: the call runs inside the engineer's worktree (impact prediction), so its reads are
   * confined there with the engineer's sandbox settings and Read deny rules (GAP E6, ADR-0038).
   */
  confineReadsToWorkspace?: boolean;
}

/** Read-only structured caller on the routed backend (planning and impact prediction). */
export function structuredCallerFor(key: string, deps: RunnerDeps, limits: CallLimits): StructuredCaller {
  const spawn = deps.spawnFn ? { spawnFn: deps.spawnFn } : {};
  const model = limits.model ? { model: limits.model } : {};
  const signalOf = (own: AbortSignal | undefined): { signal?: AbortSignal } => {
    const signal = own ?? limits.signal;
    return signal ? { signal } : {};
  };
  if (key === CODEX_CLI_BACKEND_KEY) {
    return (prompt, schema, o) =>
      runCodexStructured(prompt, schema, {
        cwd: o.cwd, binary: deps.codex?.binary ?? 'codex', env: deps.codex?.env ?? {}, timeoutMs: limits.timeoutMs,
        allowUnconfinedReads: deps.codex?.allowUnconfinedReads === true,
        ...signalOf(o.signal), ...model, ...spawn,
      });
  }
  if (key === GEMINI_CLI_BACKEND_KEY) {
    return (prompt, schema, o) =>
      runGeminiStructured(prompt, schema, {
        cwd: o.cwd, binary: deps.gemini?.binary ?? 'gemini', env: deps.gemini?.env ?? {}, timeoutMs: limits.timeoutMs,
        ...signalOf(o.signal), ...model, ...spawn,
      });
  }
  if (key === CLAUDE_CODE_BACKEND_KEY) {
    return (prompt, schema, o) =>
      runClaudeStructured(prompt, schema, {
        cwd: o.cwd, binary: deps.claude.binary, env: deps.claude.env, bare: deps.claude.bare, maxTurns: limits.maxTurns, timeoutMs: limits.timeoutMs,
        ...signalOf(o.signal), ...model, ...spawn,
        // The workflow budget that remains (ADR-0030), enforced by the CLI.
        ...(o.maxBudgetUsd !== undefined ? { maxBudgetUsd: o.maxBudgetUsd } : {}),
        ...(limits.confineReadsToWorkspace
          ? {
              readConfinement: {
                workspaceDir: o.cwd,
                ...(deps.claude.sandboxDenyReadPaths ? { denyReadPaths: deps.claude.sandboxDenyReadPaths } : {}),
                ...(deps.claude.bashSandbox ? { bashSandbox: deps.claude.bashSandbox } : {}),
              },
            }
          : {}),
      });
  }
  throw ApplicationFailure.nonRetryable(`This worker has no structured-call adapter for "${key}"`, 'BackendNotSupported');
}

/** Harness name recorded in planning-call metadata (Claude keeps the existing default). */
export function harnessNameFor(key: string): string | undefined {
  if (key === CODEX_CLI_BACKEND_KEY) return '@aeos/execution-codex-structured';
  if (key === GEMINI_CLI_BACKEND_KEY) return '@aeos/execution-gemini-structured';
  if (isHttpPlanningBackend(key)) return HTTP_PLANNING_PROVIDERS[key]?.harnessName;
  return undefined;
}

/**
 * Engineer session adapter for the routed backend. Each prepares its sealed
 * impact prediction with a read-only call on the same backend, in the
 * engineer's worktree, before any change.
 */
export function engineerAdapterFor(
  key: string,
  descriptor: ExecutionBackend,
  deps: RunnerDeps,
  options: {
    model?: string;
    maxTurns: number;
    prediction: Omit<CallLimits, 'signal'>;
    onPredicting: () => void;
    modelContext?: SuppliedModelContext;
    /** Wraps the prediction's structured caller (the workflow budget ledger meters it, ADR-0030). */
    wrapPredictionCaller?: (caller: StructuredCaller) => StructuredCaller;
  },
): AgentSessionAdapter {
  const wrap = options.wrapPredictionCaller ?? ((caller: StructuredCaller) => caller);
  const spawn = deps.spawnFn ? { spawnFn: deps.spawnFn } : {};
  const model = options.model ? { model: options.model } : {};
  // Every backend receives the same verified context block (ADR-0019) in its session and prediction prompts.
  const context = options.modelContext ? { modelContext: options.modelContext } : {};
  if (key === CLAUDE_CODE_BACKEND_KEY) {
    return new ClaudeCodeSessionAdapter({
      descriptor, binary: deps.claude.binary, env: deps.claude.env, bare: deps.claude.bare, maxTurns: options.maxTurns, ...model, ...spawn, ...context,
      // ADR-0021: Bash in the native sandbox (or removed), credential paths unreadable.
      ...(deps.claude.bashSandbox ? { bashSandbox: deps.claude.bashSandbox } : {}),
      ...(deps.claude.sandboxDenyReadPaths ? { sandboxDenyReadPaths: deps.claude.sandboxDenyReadPaths } : {}),
      predictor: async (input) => {
        options.onPredicting();
        // The prediction reads the worktree only: same sandbox settings and credential denies as the session.
        const caller = structuredCallerFor(CLAUDE_CODE_BACKEND_KEY, deps, { ...options.prediction, confineReadsToWorkspace: true });
        const { prediction, call } = await predictImpact(input, wrap(caller));
        return { prediction, usage: call.usage };
      },
    });
  }
  const predictor = async (input: Parameters<typeof predictImpact>[0]) => {
    options.onPredicting();
    const { prediction, call } = await predictImpact(input, wrap(structuredCallerFor(key, deps, options.prediction)));
    return { prediction, usage: call.usage };
  };
  if (key === CODEX_CLI_BACKEND_KEY) {
    return new CodexCliSessionAdapter({
      descriptor, binary: deps.codex?.binary ?? 'codex', env: deps.codex?.env ?? {}, allowUnconfinedReads: deps.codex?.allowUnconfinedReads === true,
      ...model, ...spawn, ...context, predictor,
    });
  }
  if (key === GEMINI_CLI_BACKEND_KEY) {
    return new GeminiCliSessionAdapter({ descriptor, binary: deps.gemini?.binary ?? 'gemini', env: deps.gemini?.env ?? {}, ...model, ...spawn, ...context, predictor });
  }
  throw ApplicationFailure.nonRetryable(`This worker has no agent-session adapter for "${key}"`, 'BackendNotSupported');
}
