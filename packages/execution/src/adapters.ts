import { spawnSync } from 'node:child_process';
import { redactSecrets } from './redactor.ts';
import { assertExecutionBackend } from './schemas.ts';
import {
  toUtcDate,
  type AgentRunRequest,
  type AgentSessionEnforcement,
  type BackendContract,
  type ExecutionBackend,
  type ImpactPrediction,
  type LimitEnforcement,
  type RunFailure,
  type RunStatus,
  type UsageItem,
} from './types.ts';

// ------------------------------------------------------------------ ModelExecutionAdapter

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type ModelStopReason = 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' | 'cancelled' | 'error';

export interface ModelExecutionRequest {
  executionId: string;
  model: string;
  messages: ReadonlyArray<ModelMessage>;
  outputSchema?: Record<string, unknown>;
  parameters?: {
    temperature?: string | number | boolean;
    top_p?: string | number | boolean;
    top_k?: number;
    max_tokens?: number;
    max_output_tokens?: number;
    effort?: string;
    reasoning_effort?: string;
    thinking_budget?: number;
    seed?: number;
    stop?: string;
  };
  signal?: AbortSignal;
}

export interface ModelProviderTelemetry {
  modelRequested: string;
  modelResolved: string | null;
  pinned: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  providerCost: { amount: string; currency: string } | null;
}

export interface ModelExecutionResponse {
  text: string;
  structuredOutput?: unknown;
  stopReason: ModelStopReason;
  telemetry: ModelProviderTelemetry;
}

/**
 * Direct model inference contract (`contract: "model_execution"`).
 * Operates on structured messages and optional JSON output schema — never owns
 * a workspace or filesystem session.
 */
export interface ModelExecutionAdapter {
  readonly contract: 'model_execution';
  readonly descriptor: ExecutionBackend;
  invoke(request: ModelExecutionRequest): Promise<ModelExecutionResponse>;
}

// ------------------------------------------------------------------ AgentSessionAdapter

export type AgentSessionEvent =
  | { type: 'session_started'; at: string; sessionId: string; workspaceDir: string }
  | { type: 'prediction_prepared'; at: string; predictionId: string }
  | { type: 'tool_call'; at: string; tool: string; summary: string }
  | { type: 'file_changed'; at: string; path: string }
  | { type: 'command_completed'; at: string; command: string; exitCode: number }
  | { type: 'log'; at: string; message: string }
  | { type: 'session_finished'; at: string; status: RunStatus };

export interface AgentSessionContext {
  request: AgentRunRequest;
  workspaceDir: string;
  baseRevision: string;
  allowedTools: ReadonlyArray<string>;
  approvalRequiredTools: ReadonlyArray<string>;
  networkEgress: 'denied' | 'allowlist' | 'unrestricted';
  signal: AbortSignal;
  onEvent?: (event: AgentSessionEvent) => void;
}

export interface AgentSessionOutcome {
  status: RunStatus;
  verifiedSummary: string;
  decisions: string[];
  unresolvedQuestions: string[];
  failure: RunFailure | null;
  model: {
    provider: string;
    requested: string;
    resolved: string | null;
    pinned: boolean;
  };
  toolCalls: number;
  usage?: UsageItem[];
  verificationCommands?: ReadonlyArray<ReadonlyArray<string>>;
  commitMessage?: string;
  /** What the adapter enforced outside the model (ADR-0021); absent when it enforces nothing it can name. */
  enforcement?: AgentSessionEnforcementReport;
}

/** Session boundary and limits an adapter enforced (recorded in `execution-metadata.v1` `enforcement`). */
export interface AgentSessionEnforcementReport {
  agentSession: AgentSessionEnforcement;
  limits: LimitEnforcement[];
}

/**
 * Workspace-aware coding agent session contract (`contract: "agent_session"`).
 * Operates inside a single-writer isolated worktree with an explicit tool
 * allow-list, structured streaming events, and AbortSignal cancellation.
 */
export interface AgentSessionAdapter {
  readonly contract: 'agent_session';
  readonly descriptor: ExecutionBackend;
  preparePrediction?(input: {
    request: AgentRunRequest;
    workspaceDir: string;
    baseRevision: string;
    signal: AbortSignal;
  }): Promise<ImpactPrediction | null> | ImpactPrediction | null;
  execute(context: AgentSessionContext): Promise<AgentSessionOutcome>;
  /** Boundary the adapter will enforce for this context (used when a session ends without an outcome). */
  describeEnforcement?(context: AgentSessionContext): AgentSessionEnforcementReport;
}

// ------------------------------------------------------------------ Built-in descriptor

export const DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR: ExecutionBackend = {
  schema: 'aeos.execution-backend/v1',
  key: 'deterministic-local-runner',
  display_name: 'AEOS Deterministic Local Runner',
  contract: 'agent_session',
  provider: 'aeos',
  integration: {
    kind: 'internal_runtime',
    entrypoint: '@aeos/execution/local-runner',
    client_version_verified: '0.1.0',
  },
  availability: {
    status: 'available',
    reason: 'Built-in deterministic local runner verified in @aeos/execution integration tests.',
    verified_at: '2026-11-26',
    evidence: ['pnpm --filter @aeos/execution test'],
  },
  authentication: {
    methods: ['none'],
    credential_boundary: 'runner_local',
  },
  execution_modes: ['headless', 'streaming'],
  workspace: {
    required: true,
    isolation: ['git_worktree'],
    concurrent_writers: false,
  },
  tools: ['file_read', 'file_edit', 'shell', 'git'],
  events: {
    structured: true,
    format: 'json',
    partial_messages: false,
  },
  session: {
    continuity: 'none',
    interruption: 'process_signal',
  },
  models: {
    selectable: false,
    pinned_versions_supported: true,
  },
  usage_telemetry: {
    tokens: 'none',
    cost: 'none',
    quota_visibility: 'none',
  },
  limits: [
    {
      kind: 'execution_scope',
      description: 'Runs deterministic adapter routines and local verification commands inside an isolated git worktree.',
    },
  ],
  terms: {
    unattended_use: 'permitted',
    notes: 'Internal AEOS runtime with no external provider terms restrictions.',
    source_urls: [],
  },
};

// ------------------------------------------------------------------ Registry & deterministic routing

export type DataSensitivity = 'internal' | 'confidential' | 'restricted';

export interface RequiredBackendCapabilities {
  executionModes?: ReadonlyArray<'interactive' | 'headless' | 'streaming' | 'batch'>;
  workspaceIsolation?: ReadonlyArray<'none' | 'git_worktree' | 'container' | 'microvm' | 'remote_sandbox'>;
  tools?: ReadonlyArray<string>;
  structuredEvents?: boolean;
  pinnedModels?: boolean;
  sessionContinuity?: 'none' | 'resume_by_id' | 'provider_managed';
  interruption?: 'none' | 'process_signal' | 'api_cancel';
}

export interface BackendSelectionCriteria {
  contract: BackendContract;
  requiredCapabilities?: RequiredBackendCapabilities;
  unattended: boolean;
  dataSensitivity: DataSensitivity;
  preferredKey?: string;
}

export interface BackendRejection {
  key: string;
  reasons: string[];
}

export interface BackendSelectionResult {
  selected: ExecutionBackend | null;
  eligible: ExecutionBackend[];
  rejected: BackendRejection[];
}

const TELEMETRY_RANK: Readonly<Record<'actual' | 'estimated' | 'allocated_subscription' | 'none', number>> = {
  actual: 3,
  estimated: 2,
  allocated_subscription: 1,
  none: 0,
};

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isLocalIntegration(backend: ExecutionBackend): boolean {
  return backend.integration.kind === 'internal_runtime' || backend.integration.kind === 'local_model';
}

export class ExecutionBackendRegistry {
  private readonly backends = new Map<string, ExecutionBackend>();

  constructor(initialBackends: ReadonlyArray<ExecutionBackend> = []) {
    for (const descriptor of initialBackends) {
      this.register(descriptor);
    }
  }

  /** Creates a registry pre-populated with the built-in deterministic-local-runner descriptor. */
  static withDefaults(): ExecutionBackendRegistry {
    return new ExecutionBackendRegistry([DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR]);
  }

  /** Validates an execution-backend.v1 descriptor against JSON Schema and registers it. */
  register(descriptor: ExecutionBackend, options: { replace?: boolean } = {}): void {
    assertExecutionBackend(descriptor);
    if (descriptor.workspace.concurrent_writers !== false) {
      throw new Error(`Backend "${descriptor.key}" violates workspace.concurrent_writers=false`);
    }
    if (!options.replace && this.backends.has(descriptor.key)) {
      throw new Error(`Execution backend "${descriptor.key}" is already registered`);
    }
    this.backends.set(descriptor.key, structuredClone(descriptor));
  }

  get(key: string): ExecutionBackend | undefined {
    const found = this.backends.get(key);
    return found ? structuredClone(found) : undefined;
  }

  list(): ExecutionBackend[] {
    return [...this.backends.values()]
      .sort((a, b) => compareAscii(a.key, b.key))
      .map((entry) => structuredClone(entry));
  }

  /**
   * Deterministic backend routing (ADR-0010).
   * - Never routes to backends with `availability.status !== "available"`.
   * - Never routes unattended work to backends with `terms.unattended_use !== "permitted"`.
   * - Always enforces `workspace.concurrent_writers === false`.
   * - Enforces data-sensitivity boundaries and required capabilities.
   */
  selectBackend(criteria: BackendSelectionCriteria): BackendSelectionResult {
    const eligible: ExecutionBackend[] = [];
    const rejected: BackendRejection[] = [];

    for (const backend of this.list()) {
      const reasons: string[] = [];

      if (backend.contract !== criteria.contract) {
        reasons.push(`contract mismatch: expected "${criteria.contract}", got "${backend.contract}"`);
      }
      if (backend.availability.status !== 'available') {
        reasons.push(`availability status is "${backend.availability.status}" (must be "available")`);
      }
      if (criteria.unattended && backend.terms.unattended_use !== 'permitted') {
        reasons.push(`unattended_use is "${backend.terms.unattended_use}" (must be "permitted" for unattended dispatch)`);
      }
      if (backend.workspace.concurrent_writers !== false) {
        reasons.push('workspace.concurrent_writers must be false');
      }

      if (criteria.dataSensitivity === 'restricted' && !isLocalIntegration(backend)) {
        reasons.push(`restricted data requires internal_runtime or local_model (got "${backend.integration.kind}")`);
      } else if (criteria.dataSensitivity === 'confidential' && backend.integration.kind === 'remote_runner') {
        reasons.push('confidential data cannot route to remote_runner');
      }

      const caps = criteria.requiredCapabilities;
      if (caps) {
        for (const mode of caps.executionModes ?? []) {
          if (!backend.execution_modes.includes(mode)) {
            reasons.push(`missing execution mode "${mode}"`);
          }
        }
        for (const iso of caps.workspaceIsolation ?? []) {
          if (!backend.workspace.isolation.includes(iso)) {
            reasons.push(`missing workspace isolation "${iso}"`);
          }
        }
        for (const tool of caps.tools ?? []) {
          if (!backend.tools.includes(tool)) {
            reasons.push(`missing required tool "${tool}"`);
          }
        }
        if (caps.structuredEvents && !backend.events.structured) {
          reasons.push('structured events required');
        }
        if (caps.pinnedModels && backend.models.pinned_versions_supported !== true) {
          reasons.push('pinned model versions required');
        }
        if (caps.sessionContinuity && backend.session.continuity !== caps.sessionContinuity) {
          reasons.push(`session continuity "${caps.sessionContinuity}" required (got "${backend.session.continuity}")`);
        }
        if (caps.interruption && backend.session.interruption !== caps.interruption) {
          reasons.push(`interruption mode "${caps.interruption}" required (got "${backend.session.interruption}")`);
        }
      }

      if (reasons.length === 0) {
        eligible.push(backend);
      } else {
        rejected.push({ key: backend.key, reasons });
      }
    }

    eligible.sort((a, b) => {
      if (criteria.preferredKey) {
        if (a.key === criteria.preferredKey && b.key !== criteria.preferredKey) return -1;
        if (b.key === criteria.preferredKey && a.key !== criteria.preferredKey) return 1;
      }
      if (criteria.dataSensitivity !== 'internal') {
        const localDiff = Number(isLocalIntegration(b)) - Number(isLocalIntegration(a));
        if (localDiff !== 0) return localDiff;
      }
      const telemetryDiff = TELEMETRY_RANK[b.usage_telemetry.tokens] - TELEMETRY_RANK[a.usage_telemetry.tokens];
      if (telemetryDiff !== 0) return telemetryDiff;
      return compareAscii(a.key, b.key);
    });

    return {
      selected: eligible[0] ?? null,
      eligible,
      rejected,
    };
  }
}

// ------------------------------------------------------------------ Honest Local CLI Probe

export interface CliProbeCommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type CliVersionProbeFn = (command: string, args: ReadonlyArray<string>) => CliProbeCommandResult;

interface CliProbeSpec {
  key: string;
  displayName: string;
  provider: string;
  binary: string;
  executionModes: Array<'interactive' | 'headless' | 'streaming' | 'batch'>;
  eventsFormat: 'none' | 'json' | 'ndjson_stream' | 'sse' | 'provider_sdk';
  partialMessages: boolean;
  sessionContinuity: 'none' | 'resume_by_id' | 'provider_managed';
  tools: string[];
}

const CLI_PROBE_SPECS: ReadonlyArray<CliProbeSpec> = [
  {
    key: 'claude-code-cli',
    displayName: 'Claude Code CLI (Bring Your Own Runner)',
    provider: 'anthropic',
    binary: 'claude',
    executionModes: ['interactive', 'headless', 'streaming'],
    eventsFormat: 'ndjson_stream',
    partialMessages: true,
    sessionContinuity: 'resume_by_id',
    tools: ['file_read', 'file_edit', 'shell', 'mcp'],
  },
  {
    key: 'codex-cli',
    displayName: 'Codex CLI (Bring Your Own Runner)',
    provider: 'openai',
    binary: 'codex',
    executionModes: ['interactive', 'headless'],
    eventsFormat: 'json',
    partialMessages: false,
    sessionContinuity: 'resume_by_id',
    tools: ['file_read', 'file_edit', 'shell'],
  },
];

function defaultCliProbe(command: string, args: ReadonlyArray<string>): CliProbeCommandResult {
  const safeEnv: Record<string, string> = {
    PATH: process.env['PATH'] ?? '',
    LANG: 'C.UTF-8',
  };
  if (process.env['HOME']) {
    safeEnv['HOME'] = process.env['HOME'];
  }
  const res = spawnSync(command, [...args], {
    shell: false,
    encoding: 'utf8',
    timeout: 5000,
    env: safeEnv,
  });
  return {
    status: res.status,
    stdout: typeof res.stdout === 'string' ? res.stdout : '',
    stderr: typeof res.stderr === 'string' ? res.stderr : '',
    error: res.error,
  };
}

/**
 * Probes locally installed CLI binaries (`claude --version`, `codex --version`)
 * without shell execution and without accessing or copying any credentials.
 *
 * Honesty rules (ADR-0010):
 * - A working `--version` reports `availability.status: "unverified"` (never `"available"`),
 *   because end-to-end headless dispatch and provider terms are not verified by `--version`.
 * - Missing or failing binaries report `availability.status: "unavailable"`.
 * - Always marks `credential_boundary: "runner_local"` and `terms.unattended_use: "unverified"`.
 */
export function probeInstalledCliBackends(options: {
  probeFn?: CliVersionProbeFn;
  verifiedAt?: string;
} = {}): ExecutionBackend[] {
  const probeFn = options.probeFn ?? defaultCliProbe;
  const verifiedAt = options.verifiedAt ?? toUtcDate();

  return CLI_PROBE_SPECS.map((spec) => {
    const result = probeFn(spec.binary, ['--version']);
    const firstLine = redactSecrets(
      (result.stdout || result.stderr)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? '',
    );

    const binaryResponded = !result.error && result.status === 0 && firstLine.length > 0;
    const errorCode =
      result.error && 'code' in result.error && typeof result.error.code === 'string'
        ? result.error.code
        : result.error?.message;

    const descriptor: ExecutionBackend = {
      schema: 'aeos.execution-backend/v1',
      key: spec.key,
      display_name: spec.displayName,
      contract: 'agent_session',
      provider: spec.provider,
      integration: {
        kind: 'local_cli',
        entrypoint: spec.binary,
        client_version_verified: binaryResponded ? firstLine : null,
      },
      availability: binaryResponded
        ? {
            status: 'unverified',
            reason: `Observed local binary '${spec.binary} --version' exit 0; headless dispatch and provider unattended terms remain unverified.`,
            verified_at: verifiedAt,
            evidence: [`${spec.binary} --version -> ${firstLine}`],
          }
        : {
            status: 'unavailable',
            reason: errorCode
              ? `Local binary '${spec.binary}' could not be executed (${redactSecrets(errorCode)}).`
              : `Local binary '${spec.binary} --version' exited with status ${String(result.status)}.`,
            verified_at: verifiedAt,
            evidence: [
              errorCode
                ? `${spec.binary} --version -> error: ${redactSecrets(errorCode)}`
                : `${spec.binary} --version -> exit ${String(result.status)}${firstLine ? ` (${firstLine})` : ''}`,
            ],
          },
      authentication: {
        methods: ['subscription_login', 'api_key'],
        credential_boundary: 'runner_local',
      },
      execution_modes: [...spec.executionModes],
      workspace: {
        required: true,
        isolation: ['git_worktree'],
        concurrent_writers: false,
      },
      tools: [...spec.tools],
      events: {
        structured: true,
        format: spec.eventsFormat,
        partial_messages: spec.partialMessages,
      },
      session: {
        continuity: spec.sessionContinuity,
        interruption: 'process_signal',
      },
      models: {
        selectable: true,
        pinned_versions_supported: false,
      },
      usage_telemetry: {
        tokens: 'none',
        cost: 'none',
        quota_visibility: 'none',
      },
      limits: [
        {
          kind: 'verification',
          description: 'Only local binary version check was probed; full headless dispatch and telemetry have not been verified.',
        },
        {
          kind: 'terms',
          description: 'Unattended dispatch is blocked until provider terms are verified and set to permitted.',
        },
        ...(spec.key === 'claude-code-cli'
          ? [
              {
                kind: 'isolation',
                description:
                  'The session runs on the host in a git worktree (claude --restricted). Its Bash tool runs inside Claude Code\'s native sandbox passed with --settings (fails closed when unavailable; no network unless allow-listed; writes limited to the worktree and a private TMPDIR). Verification commands run in Docker containers (ADR-0021).',
              },
            ]
          : []),
      ],
      terms: {
        unattended_use: 'unverified',
        notes: 'Provider terms for unattended BYOR dispatch are unverified; credentials stay strictly inside the local runner.',
        source_urls: [],
      },
    };

    assertExecutionBackend(descriptor);
    return descriptor;
  });
}
