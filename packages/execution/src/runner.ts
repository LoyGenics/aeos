import {
  checkExecutionMetadata,
  checkPrediction,
  digestOf,
  sealDigest,
  type InvariantProblem,
} from '@aeos/contracts';
import type { AgentSessionAdapter, AgentSessionContext, AgentSessionEvent, AgentSessionOutcome } from './adapters.ts';
import type { SuppliedCodeContext } from './codeContext.ts';
import { harnessContextFields, type SuppliedModelContext } from './modelContext.ts';
import { redactSecrets } from './redactor.ts';
import {
  advisoryLimit,
  commandTimeoutLimit,
  HostCommandSandbox,
  mergeLimits,
  NO_COMMANDS_ENFORCEMENT,
  runtimeLimit,
  type CommandSandbox,
  type WorkspaceAccess,
  type WorkspaceCommandResult,
} from './sandbox.ts';
import {
  assertAgentRunRequest,
  assertAgentRunResult,
  assertExecutionBackend,
  assertExecutionMetadata,
  assertImpactPrediction,
  validateImpactPrediction,
} from './schemas.ts';
import {
  compareRiskLevel,
  formatNormalizedDecimal,
  isUuid,
  toUtcSecondTimestamp,
  type AgentRunRequest,
  type AgentRunResult,
  type ExecutionMetadata,
  type ImpactPrediction,
  type LimitEnforcement,
  type RunArtifact,
  type RunFailure,
  type RunStatus,
  type RunTestEvidence,
  type SkillEvaluationRecord,
  type StandardsPinRecord,
  type UsageItem,
  type WorkflowBudgetRecord,
} from './types.ts';
import {
  createIsolatedWorktree,
  StandardsPinError,
  type CreateWorktreeOptions,
  type GitCommitAuthor,
  type WorktreeLease,
  type WorktreeOutcome,
} from './workspace.ts';

export const PREDICTION_REQUIRED_ERROR_CODE = 'prediction.required_before_mutation';
export const DEFAULT_HARNESS_NAME = '@aeos/execution-local-runner';
export const DEFAULT_HARNESS_VERSION = '0.1.0';

/** Failure for standards files changed during the run (ADR-0030): the instructions the agent saw are not trusted. */
function standardsTamperedFailure(problem: string): RunFailure {
  return {
    code: 'standards.pin_tampered',
    message: `${problem}; the worktree outcome is not trusted and nothing was committed or captured.`.slice(0, 500),
    retryable: false,
  };
}

/** Failure for a worktree whose `.git` pointer changed after creation (ADR-0021 amendment 1). */
function workspaceTamperedFailure(problem: string): RunFailure {
  return {
    code: 'isolation.workspace_tampered',
    message: `${problem}; the worktree outcome is not trusted and nothing was committed or captured.`,
    retryable: false,
  };
}

// ------------------------------------------------------------------ Impact prediction sealing & receipt store

export type UnsignedImpactPrediction = Omit<ImpactPrediction, 'seal'>;

/**
 * Seals an `impact-prediction.v1` record with its canonical-JSON sha256 digest
 * and validates both JSON Schema and `@aeos/contracts` `checkPrediction`.
 */
export function sealImpactPrediction(unsigned: UnsignedImpactPrediction): ImpactPrediction {
  const sealed: ImpactPrediction = {
    ...unsigned,
    seal: {
      algorithm: 'sha256-canonical-json',
      digest: digestOf(unsigned),
    },
  };
  assertImpactPrediction(sealed);
  const problems = checkPrediction(sealed);
  if (problems.length > 0) {
    throw new Error(
      `Invalid impact prediction (${sealed.id}): ${problems.map((p) => `${p.code}: ${p.message}`).join('; ')}`,
    );
  }
  return sealed;
}

export interface ImpactPredictionReceipt {
  predictionId: string;
  digest: string;
  recordedAt: string;
  receivedAt: string;
  prediction: ImpactPrediction;
}

export interface ImpactPredictionReceiptStore {
  record(prediction: ImpactPrediction): Promise<ImpactPredictionReceipt> | ImpactPredictionReceipt;
  get(predictionId: string): Promise<ImpactPredictionReceipt | null> | ImpactPredictionReceipt | null;
  listByExecution(executionId: string): Promise<ImpactPredictionReceipt[]> | ImpactPredictionReceipt[];
}

/**
 * Append-only in-memory simulation of the Control Plane's Milestone 3
 * impact-prediction receipt store. Validates schema, seal, and invariants,
 * refuses overwrites, stores verbatim, and stamps authoritative `received_at`.
 */
export class InMemoryPredictionReceiptStore implements ImpactPredictionReceiptStore {
  private readonly receipts = new Map<string, ImpactPredictionReceipt>();
  private readonly clock: () => Date;

  constructor(options: { clock?: () => Date } = {}) {
    this.clock = options.clock ?? (() => new Date());
  }

  record(prediction: ImpactPrediction): ImpactPredictionReceipt {
    assertImpactPrediction(prediction);
    const problems = checkPrediction(prediction);
    if (problems.length > 0) {
      throw new Error(
        `Impact prediction rejected by receipt store: ${problems.map((p) => `${p.code}: ${p.message}`).join('; ')}`,
      );
    }
    if (this.receipts.has(prediction.id)) {
      throw new Error(
        `Prediction ${prediction.id} is already sealed and append-only; submit a new prediction with supersedes`,
      );
    }
    const receivedAt = toUtcSecondTimestamp(this.clock());
    if (Date.parse(receivedAt) < Date.parse(prediction.recorded_at)) {
      throw new Error(
        `prediction.received_late: receipt time ${receivedAt} precedes prediction recorded_at ${prediction.recorded_at}`,
      );
    }
    const storedCopy = structuredClone(prediction);
    const receipt: ImpactPredictionReceipt = {
      predictionId: storedCopy.id,
      digest: storedCopy.seal.digest,
      recordedAt: storedCopy.recorded_at,
      receivedAt,
      prediction: storedCopy,
    };
    this.receipts.set(storedCopy.id, receipt);
    return structuredClone(receipt);
  }

  get(predictionId: string): ImpactPredictionReceipt | null {
    const receipt = this.receipts.get(predictionId);
    return receipt ? structuredClone(receipt) : null;
  }

  listByExecution(executionId: string): ImpactPredictionReceipt[] {
    return [...this.receipts.values()]
      .filter((receipt) => receipt.prediction.scope.execution_id === executionId)
      .map((receipt) => structuredClone(receipt));
  }
}

// ------------------------------------------------------------------ No-shell command runner

export type { WorkspaceCommandResult } from './sandbox.ts';

export interface RunCommandOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /**
   * Exact environment for an unsandboxed host run (only used without `sandbox`);
   * defaults to a minimal environment, never the runner's full `process.env`.
   */
  env?: Record<string, string>;
  clock?: () => Date;
  /** Boundary the command runs in (ADR-0021). Without one the command runs on the host. */
  sandbox?: CommandSandbox;
  /** Workspace access inside the sandbox (default `read_write`). */
  access?: WorkspaceAccess;
}

/**
 * Executes a verification command WITHOUT a shell (`shell: false`) inside the
 * given command sandbox (container by default in the worker, ADR-0021), honoring
 * AbortSignal and timeout, and redacting both the command string and output.
 * Without a sandbox it runs on the host with a minimal environment and records
 * `isolation.mode: host`.
 */
export async function runCommandInWorkspace(
  workspaceDir: string,
  argv: ReadonlyArray<string>,
  options: RunCommandOptions = {},
): Promise<WorkspaceCommandResult> {
  const sandbox =
    options.sandbox ??
    new HostCommandSandbox({
      reason: 'runCommandInWorkspace called without a command sandbox',
      ...(options.env ? { env: options.env } : {}),
    });
  return sandbox.run(workspaceDir, argv, {
    access: options.access ?? 'read_write',
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.clock ? { clock: options.clock } : {}),
  });
}

// ------------------------------------------------------------------ LocalRunner

export interface LocalRunnerConfig {
  receiptStore?: ImpactPredictionReceiptStore;
  clock?: () => Date;
  harnessName?: string;
  harnessVersion?: string;
}

export interface LocalRunResearchConfig {
  experimentId: string | null;
  condition: string | null;
  track: 'model_capability' | 'adaptive_agent' | null;
  seed: number | null;
}

export interface LocalRunOptions {
  repoDir: string;
  prediction?: ImpactPrediction;
  predictionReceipt?: ImpactPredictionReceipt;
  receiptStore?: ImpactPredictionReceiptStore;
  verificationCommands?: ReadonlyArray<ReadonlyArray<string>>;
  /**
   * Boundary for verification commands (ADR-0021); they get read-write access to
   * the worktree. Without one they run on the host and metadata records `host`.
   */
  commandSandbox?: CommandSandbox;
  failOnVerificationFailure?: boolean;
  commitChangesOnComplete?: boolean;
  gitAuthor?: GitCommitAuthor;
  worktreeOptions?: CreateWorktreeOptions;
  signal?: AbortSignal;
  timeoutMs?: number;
  onEvent?: (event: AgentSessionEvent) => void;
  research?: LocalRunResearchConfig;
  /** Context supplied to the agent's model input; recorded in the harness metadata (ADR-0019). */
  suppliedContext?: SuppliedModelContext | null;
  /** Skill evaluations of the receipted impact prediction (ADR-0030), recorded in the metadata; advisory. */
  evaluatePrediction?: (prediction: ImpactPrediction) => SkillEvaluationRecord[];
  /** Workflow budget ledger as of the end of the run (ADR-0030), recorded in `enforcement.workflow_budget`. */
  workflowBudget?: () => WorkflowBudgetRecord | null;
  /** Limits enforced by the caller (e.g. the workflow), merged last into `enforcement.limits`. */
  limitOverrides?: LimitEnforcement[];
  /**
   * Builds the code context for the session (ADR-0033) after the prediction gate and
   * before the session starts, from the worktree's base revision and the sealed
   * prediction. Its block is placed in the session prompt; its record goes into
   * `harness.code_context`. A failure is logged and nothing is delivered.
   */
  codeContext?: (input: { worktreeDir: string; gitDir: string; baseRevision: string; prediction: ImpactPrediction | null }) => SuppliedCodeContext | null;
}

export interface LocalRunOutput {
  result: AgentRunResult;
  metadata: ExecutionMetadata;
  metadataDigest: string;
  predictionReceipt: ImpactPredictionReceipt | null;
  actionStartedAt: string | null;
  worktreeOutcome: WorktreeOutcome | null;
  commandResults: WorkspaceCommandResult[];
  events: AgentSessionEvent[];
  predictionProblems: InvariantProblem[];
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  if (signal.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolvePromise) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolvePromise(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolvePromise(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<{ aborted: true } | { aborted: false; value: T }> {
  if (signal.aborted) return Promise.resolve({ aborted: true });
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => resolvePromise({ aborted: true });
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolvePromise({ aborted: false, value });
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          resolvePromise({ aborted: true });
        } else {
          rejectPromise(error);
        }
      },
    );
  });
}

export class LocalRunner {
  private readonly defaultReceiptStore: ImpactPredictionReceiptStore;
  private readonly clock: () => Date;
  private readonly hasCustomClock: boolean;
  private readonly harnessName: string;
  private readonly harnessVersion: string;

  constructor(config: LocalRunnerConfig = {}) {
    this.hasCustomClock = config.clock !== undefined;
    this.clock = config.clock ?? (() => new Date());
    this.defaultReceiptStore = config.receiptStore ?? new InMemoryPredictionReceiptStore({ clock: this.clock });
    this.harnessName = config.harnessName ?? DEFAULT_HARNESS_NAME;
    this.harnessVersion = config.harnessVersion ?? DEFAULT_HARNESS_VERSION;
  }

  private now(): Date {
    return this.clock();
  }

  async run(
    request: AgentRunRequest,
    adapter: AgentSessionAdapter,
    options: LocalRunOptions,
  ): Promise<LocalRunOutput> {
    assertAgentRunRequest(request);
    assertExecutionBackend(adapter.descriptor);
    if (request.contract !== 'agent_session') {
      throw new Error(`LocalRunner requires contract "agent_session", got "${request.contract}"`);
    }

    const receiptStore = options.receiptStore ?? this.defaultReceiptStore;
    const events: AgentSessionEvent[] = [];
    const emit = (event: AgentSessionEvent) => {
      events.push(event);
      options.onEvent?.(event);
    };

    const runController = new AbortController();
    let cancelledByCaller = false;
    // Code placed in the session prompt (ADR-0033); recorded in every metadata finalized after it was built.
    let suppliedCode: SuppliedCodeContext | null = null;
    let timedOut = false;

    const onCallerAbort = () => {
      cancelledByCaller = true;
      runController.abort(options.signal?.reason ?? new Error('Execution cancelled'));
    };
    if (options.signal?.aborted) {
      cancelledByCaller = true;
      runController.abort(options.signal.reason ?? new Error('Execution cancelled'));
    } else if (options.signal) {
      options.signal.addEventListener('abort', onCallerAbort, { once: true });
    }

    const effectiveTimeoutMs = options.timeoutMs ?? request.budgets.max_wall_clock_minutes * 60_000;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      runController.abort(new Error(`Execution timed out after ${effectiveTimeoutMs}ms`));
    }, effectiveTimeoutMs);

    const getAbortStatus = (): 'cancelled' | 'timed_out' =>
      timedOut && !cancelledByCaller ? 'timed_out' : 'cancelled';

    const startedAt = toUtcSecondTimestamp(this.now());
    const startWallMs = Date.now();
    const commandResults: WorkspaceCommandResult[] = [];
    const predictionProblems: InvariantProblem[] = [];
    const commandSandbox: CommandSandbox =
      options.commandSandbox ??
      new HostCommandSandbox({ reason: 'LocalRunner was given no command sandbox; verification commands ran on the host.' });
    const commandAccess: WorkspaceAccess = 'read_write';

    const finalize = (params: {
      status: RunStatus;
      failure: RunFailure | null;
      verifiedSummary: string;
      decisions: string[];
      unresolvedQuestions: string[];
      worktreeOutcome: WorktreeOutcome | null;
      predictionReceipt: ImpactPredictionReceipt | null;
      actionStartedAt: string | null;
      standardsPin: StandardsPinRecord | null;
      baseRevision: string;
      model: AgentSessionOutcome['model'];
      toolCalls: number;
      adapterUsage?: UsageItem[];
      adapterEnforcement?: AgentSessionOutcome['enforcement'];
      validationMs: number;
    }): LocalRunOutput => {
      const completedDate = this.now();
      const rawEndedAt = toUtcSecondTimestamp(completedDate);
      const endedAt = Date.parse(rawEndedAt) < Date.parse(startedAt) ? startedAt : rawEndedAt;
      const totalSeconds = Math.max(0, (Date.now() - startWallMs) / 1000);
      const validationSeconds = Math.max(0, params.validationMs / 1000);

      const usage: UsageItem[] = [
        {
          kind: 'wall_clock_seconds',
          amount: formatNormalizedDecimal(totalSeconds, 3),
          unit: 's',
          measurement: 'actual',
          source: 'runner_measurement',
          phase: 'inference',
        },
      ];
      if (params.validationMs > 0 || commandResults.length > 0) {
        usage.push({
          kind: 'wall_clock_seconds',
          amount: formatNormalizedDecimal(validationSeconds, 3),
          unit: 's',
          measurement: 'actual',
          source: 'runner_measurement',
          phase: 'validation',
        });
      }
      if (params.toolCalls > 0) {
        usage.push({
          kind: 'tool_calls',
          amount: String(params.toolCalls),
          unit: 'calls',
          measurement: 'actual',
          source: 'runner_measurement',
          phase: 'tool_calls',
        });
      }
      if (params.adapterUsage && params.adapterUsage.length > 0) {
        usage.push(...params.adapterUsage);
      } else {
        // Honest unknown token telemetry: never fabricate zero tokens or API cost for local runs.
        usage.push({
          kind: 'input_tokens',
          amount: null,
          unit: 'tokens',
          measurement: 'unknown',
          source: 'runner_measurement',
          phase: 'inference',
        });
      }

      const workflowBudget = options.workflowBudget?.() ?? null;
      const skillEvaluations =
        params.predictionReceipt && options.evaluatePrediction ? options.evaluatePrediction(params.predictionReceipt.prediction) : [];

      const researchConfig: LocalRunResearchConfig =
        options.research ??
        (request.data_origin === 'research'
          ? {
              experimentId: 'exp-unlabelled',
              condition: 'default',
              track: 'adaptive_agent',
              seed: null,
            }
          : {
              experimentId: null,
              condition: null,
              track: null,
              seed: null,
            });

      const rawMetadata: ExecutionMetadata = {
        schema: 'aeos.execution-metadata/v1',
        execution_id: request.execution_id,
        started_at: startedAt,
        ended_at: endedAt,
        scope: {
          enterprise_id: request.scope.enterprise_id,
          company_id: request.scope.company_id,
          company_key: request.scope.company_key,
          agent_handle: request.scope.agent_handle,
          agent_id: request.scope.agent_id,
          work_order_id: isUuid(request.scope.work_order_id) ? request.scope.work_order_id : null,
        },
        backend: {
          key: adapter.descriptor.key,
          contract: adapter.descriptor.contract,
          client_version: adapter.descriptor.integration.client_version_verified ?? null,
        },
        model: params.model,
        harness: {
          name: this.harnessName,
          version: this.harnessVersion,
          prompt_template_digest: null,
          tools: [...request.tool_policy.allowed_tools],
          ...harnessContextFields(options.suppliedContext),
          // The registry digest the control plane registered; a pinned lock was verified against it at creation.
          standards_lock_digest: request.standards_lock_digest,
          ...(params.standardsPin ? { standards_pin: params.standardsPin } : {}),
          // What the session prompt carried as code (and what was refused), so the episode shows what the agent saw.
          ...(suppliedCode ? { code_context: suppliedCode.record } : {}),
        },
        repository: {
          ref: redactSecrets(request.workspace.repository_ref),
          revision: params.baseRevision,
          dirty: params.worktreeOutcome?.dirty ?? false,
        },
        environment: {
          os: process.platform,
          arch: process.arch,
          runtimes: [{ name: 'node', version: process.versions.node }],
          container_image_digest: null,
        },
        budgets: {
          token_limit: request.budgets.token_limit,
          cost_limit: request.budgets.cost_limit,
          currency: request.budgets.currency,
          max_wall_clock_minutes: request.budgets.max_wall_clock_minutes,
          max_retries: request.budgets.max_retries,
        },
        usage,
        research: {
          data_origin: request.data_origin,
          experiment_id: researchConfig.experimentId,
          condition: researchConfig.condition,
          track: researchConfig.track,
          seed: researchConfig.seed,
        },
        enforcement: {
          agent_session: params.adapterEnforcement?.agentSession ?? null,
          commands: commandResults.length > 0 ? commandSandbox.describe(commandAccess) : { ...NO_COMMANDS_ENFORCEMENT },
          limits: mergeLimits(
            [
              advisoryLimit('cost_limit', request.budgets.cost_limit),
              advisoryLimit('token_limit', request.budgets.token_limit),
              advisoryLimit('max_tool_calls', request.budgets.max_tool_calls),
              runtimeLimit(
                'max_wall_clock_minutes',
                formatNormalizedDecimal(effectiveTimeoutMs / 60_000, 4),
                'aeos-local-runner run timer: aborts the agent session and its commands',
              ),
              advisoryLimit('max_retries', request.budgets.max_retries),
            ],
            params.adapterEnforcement?.limits ?? [],
            commandResults.length > 0 ? [commandTimeoutLimit(commandSandbox)] : [],
            options.limitOverrides ?? [],
          ),
          ...(workflowBudget ? { workflow_budget: workflowBudget } : {}),
        },
        ...(skillEvaluations.length > 0 ? { skill_evaluations: skillEvaluations } : {}),
      };

      const metadata = redactSecrets(rawMetadata);
      assertExecutionMetadata(metadata);
      const metadataProblems = checkExecutionMetadata(metadata);
      if (metadataProblems.length > 0) {
        throw new Error(
          `Finalized execution metadata failed invariants: ${metadataProblems.map((p) => `${p.code}: ${p.message}`).join('; ')}`,
        );
      }
      const metadataDigest = digestOf(metadata);

      const artifacts: RunArtifact[] = [];
      if (params.worktreeOutcome?.patchDigest) {
        artifacts.push({
          id: 'art-patch-01',
          kind: 'git_patch',
          path: `artifacts/${request.scope.work_order_id}/${request.execution_id}.patch`,
          digest: params.worktreeOutcome.patchDigest,
          size_bytes: params.worktreeOutcome.patchSizeBytes,
        });
      }

      const testEvidence: RunTestEvidence[] = commandResults.map((cmd) => ({
        command: cmd.command,
        exit_code: cmd.exitCode,
        passed: cmd.passed,
        output_digest: cmd.outputDigest,
        captured_at: cmd.capturedAt,
      }));

      const rawResult: AgentRunResult = {
        schema: 'aeos.agent-run-result/v1',
        execution_id: request.execution_id,
        request_id: request.id,
        completed_at: endedAt,
        data_origin: request.data_origin,
        status: params.status,
        execution_metadata_digest: metadataDigest,
        impact_prediction_refs: params.predictionReceipt
          ? [
              {
                prediction_id: params.predictionReceipt.predictionId,
                digest: params.predictionReceipt.digest,
                received_at: params.predictionReceipt.receivedAt,
              },
            ]
          : [],
        workspace_outcome: params.worktreeOutcome
          ? {
              head_revision: params.worktreeOutcome.headRevision,
              patch_digest: params.worktreeOutcome.patchDigest,
              changed_files: params.worktreeOutcome.changedFiles,
              commits: params.worktreeOutcome.commits,
            }
          : null,
        artifacts,
        test_evidence: testEvidence,
        decisions: params.decisions,
        unresolved_questions: params.unresolvedQuestions,
        verified_summary: params.verifiedSummary,
        failure: params.failure,
      };

      const result = redactSecrets(rawResult);
      assertAgentRunResult(result);
      emit({ type: 'session_finished', at: result.completed_at, status: result.status });

      return {
        result,
        metadata,
        metadataDigest,
        predictionReceipt: params.predictionReceipt,
        actionStartedAt: params.actionStartedAt,
        worktreeOutcome: params.worktreeOutcome,
        commandResults,
        events,
        predictionProblems,
      };
    };

    const defaultModel: AgentSessionOutcome['model'] = {
      provider: adapter.descriptor.provider,
      requested: adapter.descriptor.key,
      resolved: `${adapter.descriptor.key}@${adapter.descriptor.integration.client_version_verified ?? '0.1.0'}`,
      pinned: adapter.descriptor.models.pinned_versions_supported ?? false,
    };

    try {
      if (runController.signal.aborted) {
        const status = getAbortStatus();
        return finalize({
          status,
          failure: {
            code: status === 'cancelled' ? 'execution.cancelled' : 'execution.timed_out',
            message:
              status === 'cancelled'
                ? 'Execution cancelled via AbortSignal before workspace creation.'
                : 'Execution timed out before workspace creation.',
            retryable: true,
          },
          verifiedSummary:
            status === 'cancelled'
              ? 'Execution cancelled prior to workspace checkout.'
              : 'Execution timed out prior to workspace checkout.',
          decisions: [],
          unresolvedQuestions: [],
          worktreeOutcome: null,
          predictionReceipt: null,
          actionStartedAt: null,
          standardsPin: null,
          baseRevision: request.workspace.base_revision,
          model: defaultModel,
          toolCalls: 0,
          validationMs: 0,
        });
      }

      // A pinned standards lock must match the registry digest registered for the run (ADR-0030).
      const pin = options.worktreeOptions?.pinStandards;
      const worktreeOptions: CreateWorktreeOptions | undefined = pin
        ? {
            ...options.worktreeOptions,
            pinStandards: { ...(typeof pin === 'object' ? pin : {}), expectedRegistryDigest: (typeof pin === 'object' ? pin.expectedRegistryDigest : undefined) ?? request.standards_lock_digest },
          }
        : options.worktreeOptions;
      let lease: WorktreeLease;
      try {
        lease = createIsolatedWorktree(options.repoDir, request.execution_id, request.workspace.base_revision, worktreeOptions);
      } catch (error) {
        if (!(error instanceof StandardsPinError)) throw error;
        return finalize({
          status: 'failed',
          failure: { code: error.code, message: redactSecrets(error.message).slice(0, 500), retryable: false },
          verifiedSummary: 'Execution failed before any agent action: the standards compiled for the worktree did not match the lock registered for the run.',
          decisions: [],
          unresolvedQuestions: [],
          worktreeOutcome: null,
          predictionReceipt: null,
          actionStartedAt: null,
          standardsPin: null,
          baseRevision: request.workspace.base_revision,
          model: defaultModel,
          toolCalls: 0,
          validationMs: 0,
        });
      }

      try {
        // ---------------------------------------------------------------- Pre-Action Prediction Gate
        const predictionRequired =
          request.pre_action_prediction_required || request.governing_risk !== 'low';

        let candidatePrediction: ImpactPrediction | null =
          options.predictionReceipt?.prediction ?? options.prediction ?? null;
        const providedReceipt: ImpactPredictionReceipt | null = options.predictionReceipt ?? null;

        if (!candidatePrediction && !providedReceipt && adapter.preparePrediction) {
          const preparedRace = await raceWithAbort(
            Promise.resolve(
              adapter.preparePrediction({
                request,
                workspaceDir: lease.worktreeDir,
                baseRevision: lease.baseRevision,
                signal: runController.signal,
              }),
            ),
            runController.signal,
          );
          if (preparedRace.aborted) {
            const status = getAbortStatus();
            return finalize({
              status,
              failure: {
                code: status === 'cancelled' ? 'execution.cancelled' : 'execution.timed_out',
                message:
                  status === 'cancelled'
                    ? 'Execution cancelled while preparing pre-action impact prediction.'
                    : 'Execution timed out while preparing pre-action impact prediction.',
                retryable: true,
              },
              verifiedSummary: 'Execution interrupted during pre-action prediction phase.',
              decisions: [],
              unresolvedQuestions: [],
              worktreeOutcome: null,
              predictionReceipt: null,
              actionStartedAt: null,
              standardsPin: lease.standardsPin,
              baseRevision: lease.baseRevision,
              model: defaultModel,
              toolCalls: 0,
              validationMs: 0,
            });
          }
          candidatePrediction = preparedRace.value;

          const predictionPinTamper = lease.standardsPinProblem();
          if (predictionPinTamper) {
            return finalize({
              status: 'failed',
              failure: standardsTamperedFailure(predictionPinTamper),
              verifiedSummary: `Execution failed: ${predictionPinTamper} while preparing the pre-action impact prediction.`.slice(0, 2000),
              decisions: [],
              unresolvedQuestions: [],
              worktreeOutcome: null,
              predictionReceipt: null,
              actionStartedAt: null,
              standardsPin: lease.standardsPin,
              baseRevision: lease.baseRevision,
              model: defaultModel,
              toolCalls: 0,
              validationMs: 0,
            });
          }

          const predictionTamper = lease.integrityProblem();
          if (predictionTamper) {
            return finalize({
              status: 'failed',
              failure: workspaceTamperedFailure(predictionTamper),
              verifiedSummary: `Execution failed: ${predictionTamper} while preparing the pre-action impact prediction; the workspace is not trusted.`,
              decisions: [],
              unresolvedQuestions: [],
              worktreeOutcome: null,
              predictionReceipt: null,
              actionStartedAt: null,
              standardsPin: lease.standardsPin,
              baseRevision: lease.baseRevision,
              model: defaultModel,
              toolCalls: 0,
              validationMs: 0,
            });
          }

          // Committed or staged edits of the standards files count as tampering too (ADR-0030 amendment).
          const predictionCommittedPinTamper = lease.committedStandardsPinProblem();
          if (predictionCommittedPinTamper) {
            return finalize({
              status: 'failed',
              failure: standardsTamperedFailure(predictionCommittedPinTamper),
              verifiedSummary: `Execution failed: ${predictionCommittedPinTamper} while preparing the pre-action impact prediction.`.slice(0, 2000),
              decisions: [],
              unresolvedQuestions: [],
              worktreeOutcome: null,
              predictionReceipt: null,
              actionStartedAt: null,
              standardsPin: lease.standardsPin,
              baseRevision: lease.baseRevision,
              model: defaultModel,
              toolCalls: 0,
              validationMs: 0,
            });
          }

          // A commit made while predicting is a mutation too, although it leaves the working tree clean.
          if (lease.isDirty() || lease.getHeadRevision() !== lease.baseRevision) {
            predictionProblems.push({
              code: 'prediction.late',
              message: 'Workspace was modified during preparePrediction before impact-prediction receipt.',
            });
            return finalize({
              status: 'blocked',
              failure: {
                code: PREDICTION_REQUIRED_ERROR_CODE,
                message: 'Workspace mutation detected before pre-action impact prediction was sealed and receipted.',
                retryable: false,
              },
              verifiedSummary: 'Execution blocked because workspace mutation occurred prior to impact prediction receipt.',
              decisions: [],
              unresolvedQuestions: [],
              worktreeOutcome: null,
              predictionReceipt: null,
              actionStartedAt: null,
              standardsPin: lease.standardsPin,
              baseRevision: lease.baseRevision,
              model: defaultModel,
              toolCalls: 0,
              validationMs: 0,
            });
          }
        }

        let predictionReceipt: ImpactPredictionReceipt | null = null;
        let actionStartedAt: string | null = null;

        if (predictionRequired || candidatePrediction !== null || providedReceipt !== null) {
          const blockForPrediction = (reasonMessage: string): LocalRunOutput =>
            finalize({
              status: 'blocked',
              failure: {
                code: PREDICTION_REQUIRED_ERROR_CODE,
                message: reasonMessage,
                retryable: true,
              },
              verifiedSummary: `Execution blocked before workspace mutation: ${reasonMessage}`,
              decisions: [],
              unresolvedQuestions: [],
              worktreeOutcome: null,
              predictionReceipt: null,
              actionStartedAt: null,
              standardsPin: lease.standardsPin,
              baseRevision: lease.baseRevision,
              model: defaultModel,
              toolCalls: 0,
              validationMs: 0,
            });

          if (!candidatePrediction) {
            return blockForPrediction(
              `Governing risk "${request.governing_risk}" requires a sealed impact-prediction.v1 receipt before any file- or state-changing action.`,
            );
          }

          const schemaErrors = validateImpactPrediction(candidatePrediction);
          if (schemaErrors.length > 0) {
            return blockForPrediction(`Impact prediction failed schema validation: ${schemaErrors.join('; ')}`);
          }

          const checkProblems = checkPrediction(candidatePrediction);
          if (checkProblems.length > 0) {
            predictionProblems.push(...checkProblems);
            return blockForPrediction(
              `Impact prediction failed invariants: ${checkProblems.map((p) => `${p.code} (${p.message})`).join('; ')}`,
            );
          }

          if (compareRiskLevel(candidatePrediction.risk_level, request.governing_risk) < 0) {
            const problem: InvariantProblem = {
              code: 'prediction.risk_below_governing',
              message: `prediction ${candidatePrediction.id} is ${candidatePrediction.risk_level} risk but request governing_risk is ${request.governing_risk}`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }

          if (
            candidatePrediction.scope.enterprise_id !== request.scope.enterprise_id ||
            (candidatePrediction.scope.company_id !== null &&
              candidatePrediction.scope.company_id !== request.scope.company_id) ||
            (candidatePrediction.scope.company_key !== null &&
              candidatePrediction.scope.company_key !== request.scope.company_key) ||
            (candidatePrediction.scope.work_order_id !== null &&
              isUuid(request.scope.work_order_id) &&
              candidatePrediction.scope.work_order_id !== request.scope.work_order_id)
          ) {
            const problem: InvariantProblem = {
              code: 'tenant.mismatch',
              message: `prediction ${candidatePrediction.id} scope does not match run request tenant scope`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }

          if (candidatePrediction.scope.execution_id !== request.execution_id) {
            const problem: InvariantProblem = {
              code: 'prediction.execution_not_in_episode',
              message: `prediction ${candidatePrediction.id} belongs to execution ${candidatePrediction.scope.execution_id}, not ${request.execution_id}`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }

          if (providedReceipt) {
            const expectedDigest = sealDigest(candidatePrediction);
            if (
              providedReceipt.predictionId !== candidatePrediction.id ||
              providedReceipt.digest !== candidatePrediction.seal.digest ||
              providedReceipt.digest !== expectedDigest
            ) {
              const problem: InvariantProblem = {
                code: 'prediction.digest_mismatch',
                message: `prediction ${candidatePrediction.id} digest does not match control-plane receipt`,
              };
              predictionProblems.push(problem);
              return blockForPrediction(`${problem.code}: ${problem.message}`);
            }
            if (providedReceipt.recordedAt !== candidatePrediction.recorded_at) {
              const problem: InvariantProblem = {
                code: 'prediction.recorded_at_mismatch',
                message: `prediction ${candidatePrediction.id} recorded_at does not match receipt`,
              };
              predictionProblems.push(problem);
              return blockForPrediction(`${problem.code}: ${problem.message}`);
            }
            if (Date.parse(providedReceipt.receivedAt) < Date.parse(candidatePrediction.recorded_at)) {
              const problem: InvariantProblem = {
                code: 'prediction.received_late',
                message: `prediction ${candidatePrediction.id} received_at precedes recorded_at`,
              };
              predictionProblems.push(problem);
              return blockForPrediction(`${problem.code}: ${problem.message}`);
            }
            const stored = await receiptStore.get(candidatePrediction.id);
            if (stored && stored.digest !== providedReceipt.digest) {
              const problem: InvariantProblem = {
                code: 'prediction.digest_mismatch',
                message: `prediction ${candidatePrediction.id} does not match append-only store digest`,
              };
              predictionProblems.push(problem);
              return blockForPrediction(`${problem.code}: ${problem.message}`);
            }
            predictionReceipt = providedReceipt;
          } else {
            try {
              predictionReceipt = await receiptStore.record(candidatePrediction);
            } catch (error: unknown) {
              const message = error instanceof Error ? error.message : String(error);
              if (message.includes('prediction.received_late')) {
                predictionProblems.push({ code: 'prediction.received_late', message });
              }
              return blockForPrediction(`Control-plane receipt store rejected prediction: ${message}`);
            }
          }

          // Verify prediction timing BEFORE first file-/state-changing action.
          const recordedMs = Date.parse(candidatePrediction.recorded_at);
          const receivedMs = Date.parse(predictionReceipt.receivedAt);
          const gateNowMs = this.now().getTime();
          const gateNowSecMs = Math.floor(gateNowMs / 1000) * 1000;

          if (recordedMs > gateNowSecMs) {
            const problem: InvariantProblem = {
              code: 'prediction.late',
              message: `prediction ${candidatePrediction.id} recorded_at (${candidatePrediction.recorded_at}) is in the future relative to execution start`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }
          if (receivedMs > gateNowSecMs) {
            const problem: InvariantProblem = {
              code: 'prediction.received_late',
              message: `prediction ${candidatePrediction.id} received_at (${predictionReceipt.receivedAt}) is in the future relative to execution start`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }

          const latestPredictionBoundaryMs = Math.max(recordedMs, receivedMs);
          if (!this.hasCustomClock && gateNowSecMs === latestPredictionBoundaryMs) {
            // Wait honestly for the next UTC second boundary so actionStartedAt is
            // strictly > receivedAt at canonical UTC second precision (ADR-0012).
            const waitMs = Math.max(5, 1005 - (gateNowMs % 1000));
            const waitedOk = await waitAbortable(waitMs, runController.signal);
            if (!waitedOk) {
              const status = getAbortStatus();
              return finalize({
                status,
                failure: {
                  code: status === 'cancelled' ? 'execution.cancelled' : 'execution.timed_out',
                  message:
                    status === 'cancelled'
                      ? 'Execution cancelled while awaiting pre-action receipt second boundary.'
                      : 'Execution timed out while awaiting pre-action receipt second boundary.',
                  retryable: true,
                },
                verifiedSummary: 'Execution interrupted after prediction receipt and before workspace mutation.',
                decisions: [],
                unresolvedQuestions: [],
                worktreeOutcome: null,
                predictionReceipt,
                actionStartedAt: null,
                standardsPin: lease.standardsPin,
                baseRevision: lease.baseRevision,
                model: defaultModel,
                toolCalls: 0,
                validationMs: 0,
              });
            }
          }

          actionStartedAt = toUtcSecondTimestamp(this.now());
          const actionMs = Date.parse(actionStartedAt);
          if (actionMs <= recordedMs) {
            const problem: InvariantProblem = {
              code: 'prediction.late',
              message: `prediction ${candidatePrediction.id} was recorded at or after the first change (${actionStartedAt})`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }
          if (actionMs <= receivedMs) {
            const problem: InvariantProblem = {
              code: 'prediction.received_late',
              message: `prediction ${candidatePrediction.id} was received at or after the first change (${actionStartedAt})`,
            };
            predictionProblems.push(problem);
            return blockForPrediction(`${problem.code}: ${problem.message}`);
          }

          emit({
            type: 'prediction_prepared',
            at: predictionReceipt.receivedAt,
            predictionId: predictionReceipt.predictionId,
          });
        } else {
          actionStartedAt = toUtcSecondTimestamp(this.now());
        }

        // ---------------------------------------------------------------- Code context (ADR-0033)
        // Read-only: files the plan and the sealed prediction name, from the object database at the base revision.
        if (options.codeContext) {
          try {
            suppliedCode = options.codeContext({
              worktreeDir: lease.worktreeDir,
              gitDir: lease.gitDir,
              baseRevision: lease.baseRevision,
              prediction: candidatePrediction,
            });
          } catch (error) {
            // Agents read the repository themselves; a block that could not be built is recorded as not delivered.
            suppliedCode = null;
            emit({ type: 'log', at: toUtcSecondTimestamp(this.now()), message: `Code context not delivered: ${redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 300)}` });
          }
        }

        // ---------------------------------------------------------------- Execute Agent Session
        emit({
          type: 'session_started',
          at: actionStartedAt,
          sessionId: request.execution_id,
          workspaceDir: lease.worktreeDir,
        });

        const sessionContext: AgentSessionContext = {
          request,
          workspaceDir: lease.worktreeDir,
          baseRevision: lease.baseRevision,
          allowedTools: request.tool_policy.allowed_tools,
          approvalRequiredTools: request.tool_policy.approval_required_tools,
          networkEgress: request.tool_policy.network_egress,
          signal: runController.signal,
          onEvent: emit,
          ...(suppliedCode && suppliedCode.text.length > 0 ? { codeContext: suppliedCode } : {}),
        };
        const plannedEnforcement = adapter.describeEnforcement?.(sessionContext);
        const execRace = await raceWithAbort(adapter.execute(sessionContext), runController.signal);

        if (execRace.aborted) {
          const status = getAbortStatus();
          return finalize({
            status,
            failure: {
              code: status === 'cancelled' ? 'execution.cancelled' : 'execution.timed_out',
              message:
                status === 'cancelled'
                  ? 'Execution cancelled via AbortSignal.'
                  : `Execution exceeded max_wall_clock_minutes (${request.budgets.max_wall_clock_minutes}m).`,
              retryable: true,
            },
            verifiedSummary:
              status === 'cancelled'
                ? 'Execution cancelled via AbortSignal.'
                : 'Execution timed out before completion.',
            decisions: [],
            unresolvedQuestions: [],
            worktreeOutcome: null,
            predictionReceipt,
            actionStartedAt,
            standardsPin: lease.standardsPin,
            baseRevision: lease.baseRevision,
            model: defaultModel,
            toolCalls: 0,
            adapterEnforcement: plannedEnforcement,
            validationMs: 0,
          });
        }

        const adapterOutcome = execRace.value;
        let finalStatus: RunStatus = adapterOutcome.status;
        let finalFailure: RunFailure | null = adapterOutcome.failure;
        let validationMs = 0;

        // ---------------------------------------------------------------- Real Verification Commands (no shell)
        const commandsToRun =
          options.verificationCommands ?? adapterOutcome.verificationCommands ?? [];

        if (finalStatus === 'completed' && commandsToRun.length > 0) {
          for (const argv of commandsToRun) {
            if (runController.signal.aborted) {
              finalStatus = cancelledByCaller ? 'cancelled' : 'timed_out';
              finalFailure = {
                code: cancelledByCaller ? 'execution.cancelled' : 'execution.timed_out',
                message: cancelledByCaller
                  ? 'Execution cancelled during verification.'
                  : 'Execution timed out during verification.',
                retryable: true,
              };
              break;
            }

            let cmdRes: WorkspaceCommandResult;
            try {
              cmdRes = await runCommandInWorkspace(lease.worktreeDir, argv, {
                signal: runController.signal,
                clock: this.clock,
                sandbox: commandSandbox,
                access: commandAccess,
              });
            } catch (error) {
              // The boundary itself failed (e.g. Docker went away): fail closed, never fall back to the host.
              finalStatus = 'failed';
              finalFailure = {
                code: 'isolation.command_sandbox_failed',
                message: redactSecrets(
                  `Verification commands could not run in the ${commandSandbox.mode} sandbox: ${error instanceof Error ? error.message : String(error)}`,
                ).slice(0, 500),
                retryable: true,
              };
              break;
            }
            commandResults.push(cmdRes);
            validationMs += cmdRes.durationMs;
            emit({
              type: 'command_completed',
              at: cmdRes.capturedAt,
              command: cmdRes.command,
              exitCode: cmdRes.exitCode,
            });

            if (cmdRes.aborted || cmdRes.timedOut) {
              const status = cmdRes.timedOut ? 'timed_out' : getAbortStatus();
              finalStatus = status;
              finalFailure = {
                code: status === 'cancelled' ? 'execution.cancelled' : 'execution.timed_out',
                message:
                  status === 'cancelled'
                    ? 'Verification command cancelled via AbortSignal.'
                    : 'Verification command timed out.',
                retryable: true,
              };
              break;
            }
          }

          if (
            finalStatus === 'completed' &&
            options.failOnVerificationFailure &&
            commandResults.some((cmd) => !cmd.passed)
          ) {
            const firstFailure = commandResults.find((cmd) => !cmd.passed);
            finalStatus = 'failed';
            finalFailure = {
              code: 'verification.failed',
              message: `Verification command exited with code ${String(firstFailure?.exitCode ?? 1)}: ${firstFailure?.command ?? 'unknown'}`,
              retryable: true,
            };
          }
        }

        // ADR-0021 amendment 1: the `.git` pointer sits in the agent-writable tree. If the session (or a
        // host command) changed it, nothing is committed or captured from this worktree.
        const sessionTamper = lease.integrityProblem();
        if (sessionTamper) {
          return finalize({
            status: 'failed',
            failure: workspaceTamperedFailure(sessionTamper),
            verifiedSummary: `Execution failed: ${sessionTamper} during the agent session; no revision or patch was recorded. ${adapterOutcome.verifiedSummary}`.slice(0, 2000),
            decisions: adapterOutcome.decisions,
            unresolvedQuestions: adapterOutcome.unresolvedQuestions,
            worktreeOutcome: null,
            predictionReceipt,
            actionStartedAt,
            standardsPin: lease.standardsPin,
            baseRevision: lease.baseRevision,
            model: adapterOutcome.model,
            toolCalls: adapterOutcome.toolCalls,
            adapterUsage: adapterOutcome.usage,
            adapterEnforcement: adapterOutcome.enforcement ?? plannedEnforcement,
            validationMs,
          });
        }

        // ADR-0030: the standards files are generated from the registry only; a changed file is never committed.
        const pinTamper = lease.standardsPinProblem();
        if (pinTamper) {
          return finalize({
            status: 'failed',
            failure: standardsTamperedFailure(pinTamper),
            verifiedSummary: `Execution failed: ${pinTamper} during the agent session; no revision or patch was recorded. ${adapterOutcome.verifiedSummary}`.slice(0, 2000),
            decisions: adapterOutcome.decisions,
            unresolvedQuestions: adapterOutcome.unresolvedQuestions,
            worktreeOutcome: null,
            predictionReceipt,
            actionStartedAt,
            standardsPin: lease.standardsPin,
            baseRevision: lease.baseRevision,
            model: adapterOutcome.model,
            toolCalls: adapterOutcome.toolCalls,
            adapterUsage: adapterOutcome.usage,
            adapterEnforcement: adapterOutcome.enforcement ?? plannedEnforcement,
            validationMs,
          });
        }

        // ADR-0030 amendment (QA2-R1): an agent with git can commit an edited standards file and put the compiled
        // bytes back in the working tree; every commit since the base and the index are checked as well.
        const committedPinTamper = lease.committedStandardsPinProblem();
        if (committedPinTamper) {
          return finalize({
            status: 'failed',
            failure: standardsTamperedFailure(committedPinTamper),
            verifiedSummary: `Execution failed: ${committedPinTamper} during the agent session; no revision or patch was recorded. ${adapterOutcome.verifiedSummary}`.slice(0, 2000),
            decisions: adapterOutcome.decisions,
            unresolvedQuestions: adapterOutcome.unresolvedQuestions,
            worktreeOutcome: null,
            predictionReceipt,
            actionStartedAt,
            standardsPin: lease.standardsPin,
            baseRevision: lease.baseRevision,
            model: adapterOutcome.model,
            toolCalls: adapterOutcome.toolCalls,
            adapterUsage: adapterOutcome.usage,
            adapterEnforcement: adapterOutcome.enforcement ?? plannedEnforcement,
            validationMs,
          });
        }

        // The compiled standards files are never the agent's work product: commits that carry them (e.g. after
        // `git add -A`) are rebuilt with their base-revision content, so the revision under review is base + the change.
        lease.excludeStandardsFromRevision(options.gitAuthor);

        // Commit changes into detached worktree if requested so head_revision is a distinct git commit.
        if (
          finalStatus === 'completed' &&
          !lease.readOnly &&
          (options.commitChangesOnComplete || adapterOutcome.commitMessage !== undefined) &&
          lease.isDirty()
        ) {
          lease.commitChanges(
            adapterOutcome.commitMessage ?? `aeos: execution ${request.execution_id}`,
            options.gitAuthor,
          );
        }

        const worktreeOutcome = lease.captureOutcome();

        return finalize({
          status: finalStatus,
          failure: finalStatus === 'completed' ? null : finalFailure,
          verifiedSummary: adapterOutcome.verifiedSummary,
          decisions: adapterOutcome.decisions,
          unresolvedQuestions: adapterOutcome.unresolvedQuestions,
          worktreeOutcome,
          predictionReceipt,
          actionStartedAt,
          standardsPin: lease.standardsPin,
          baseRevision: lease.baseRevision,
          model: adapterOutcome.model,
          toolCalls: adapterOutcome.toolCalls,
          adapterUsage: adapterOutcome.usage,
          adapterEnforcement: adapterOutcome.enforcement ?? plannedEnforcement,
          validationMs,
        });
      } finally {
        lease.release();
      }
    } finally {
      clearTimeout(timeoutHandle);
      options.signal?.removeEventListener('abort', onCallerAbort);
    }
  }
}
