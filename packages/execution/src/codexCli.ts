import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import type { AgentSessionAdapter, AgentSessionContext, AgentSessionEnforcementReport, AgentSessionEvent, AgentSessionOutcome } from './adapters.ts';
import type { ClaudeStructuredResult } from './claudeAgents.ts';
import { toModelSchema } from './claudeAgents.ts';
import { buildClaudeCodePrompt, type PredictionInput } from './claudeCode.ts';
import type { SuppliedModelContext } from './modelContext.ts';
import { extractJsonDocument, minimalCliEnv, parseJsonLine, runCliProcess, type SpawnFn } from './cliProcess.ts';
import { redactSecrets } from './redactor.ts';
import { advisoryLimit, runtimeLimit } from './sandbox.ts';
import { assertExecutionBackend } from './schemas.ts';
import { toUtcSecondTimestamp, type ExecutionBackend, type ImpactPrediction, type RunFailure, type UsageItem } from './types.ts';

/**
 * OpenAI Codex CLI adapter (`agent_session`, Bring Your Own Runner), using the
 * documented headless mode `codex exec --json`.
 *
 * Codex has no per-tool allow-list: its boundary is the OS sandbox
 * (`--sandbox read-only | workspace-write`) with approvals disabled
 * (`approval_policy="never"`, so nothing waits for a person). Mapping:
 * - `shell` is required: Codex reads and edits through its shell tool, so a run
 *   whose policy denies `shell` is blocked rather than silently granted it;
 * - `file_edit` → `workspace-write` (writes confined to the worktree), otherwise
 *   `read-only`;
 * - network stays off in the sandbox unless egress is `unrestricted`;
 * - never `danger-full-access` and never `--dangerously-bypass-approvals-and-sandbox`.
 *
 * Reads are not confined (ADR-0021 amendment 1): Codex's OS sandbox limits writes and
 * network, but its shell can read any file the runner can — the worker's `.env.local`,
 * `~/.ssh`, CLI logins — and Codex has no per-path read deny list AEOS could set. Claude
 * Code's sandbox denies those paths and Gemini's file tools are confined to the workspace
 * (its shell is removed), so Codex runs only when the operator explicitly accepts
 * unconfined reads (`allowUnconfinedReads`); otherwise sessions are blocked and
 * structured calls refused before the CLI starts.
 *
 * Credentials: a ChatGPT login stays inside Codex (`~/.codex`, read by the CLI
 * itself); an API key is passed only as `CODEX_API_KEY` when configured, with an
 * optional isolated `CODEX_HOME`. Token counts come from `turn.completed` usage
 * (provider telemetry); Codex reports no cost, so none is recorded.
 */

export const CODEX_CLI_BACKEND_KEY = 'codex-cli';
const MAX_SUMMARY_CHARS = 600;

/** Why Codex is refused without the operator's acceptance of unconfined reads (ADR-0021 amendment 1). */
export const CODEX_UNCONFINED_READS_REASON =
  "Codex CLI's OS sandbox confines writes and network but does not confine reads: its shell could read credentials outside the worktree (the worker's .env.local, ~/.ssh, CLI logins). AEOS runs Codex only when the operator accepts unconfined reads (AEOS_CODEX_ALLOW_UNCONFINED_READS=1).";

export interface CodexCliOptions {
  descriptor: ExecutionBackend;
  binary?: string;
  model?: string;
  /** Extra environment for the CLI (e.g. `CODEX_API_KEY`); the parent environment is never forwarded. */
  env?: Readonly<Record<string, string>>;
  /** Isolated configuration directory (`CODEX_HOME`); use with an API key, since a login lives in the default home. */
  codexHome?: string;
  /**
   * The operator accepts that Codex's shell can read files outside the worktree
   * (ADR-0021 amendment 1). Without it the session is blocked before the CLI starts.
   */
  allowUnconfinedReads?: boolean;
  timeoutMs?: number;
  verificationCommands?: ReadonlyArray<ReadonlyArray<string>>;
  operatorInstructions?: string;
  /** Verified context block (ADR-0019) for the session and prediction prompts; checked against the run request. */
  modelContext?: SuppliedModelContext;
  spawnFn?: SpawnFn;
  clock?: () => Date;
  predictor?: (input: PredictionInput) => Promise<{ prediction: ImpactPrediction; usage: UsageItem[] }>;
}

export type CodexSandbox = 'read-only' | 'workspace-write';

interface CodexUsage {
  input_tokens?: number;
  cached_input_tokens?: number;
  output_tokens?: number;
}

/** Sandbox for a tool policy, or null when Codex cannot honour it (no `shell`). */
export function codexSandboxFor(allowedTools: ReadonlyArray<string>, approvalRequiredTools: ReadonlyArray<string> = []): CodexSandbox | null {
  const effective = allowedTools.filter((tool) => !approvalRequiredTools.includes(tool));
  if (!effective.includes('shell')) return null;
  return effective.includes('file_edit') ? 'workspace-write' : 'read-only';
}

const CODEX_TOOL_CALL_MECHANISM = 'aeos codex adapter stops the session when the event stream exceeds the cap (the call in flight may still run)';

/**
 * Session boundary for the execution-metadata `enforcement` block (ADR-0021). The
 * shell runs inside Codex's own OS sandbox with approvals off; it is configured
 * by AEOS but not verified on every runner, and the record says so. Reads are not
 * confined: without the operator's acceptance the shell is recorded `removed`
 * (the session never starts).
 */
export function codexSessionEnforcement(
  sandbox: CodexSandbox | null,
  context: Pick<AgentSessionContext, 'request' | 'networkEgress'>,
  unconfinedReadsAccepted = false,
): AgentSessionEnforcementReport {
  const { budgets } = context.request;
  const network = sandbox === 'workspace-write' && context.networkEgress === 'unrestricted' ? 'network on' : 'network off';
  const shell = !sandbox ? 'not_allowed' : unconfinedReadsAccepted ? 'sandboxed' : 'removed';
  return {
    agentSession: {
      workspace: 'git_worktree',
      shell,
      shell_sandbox:
        shell === 'sandboxed'
          ? `codex-cli --sandbox ${sandbox} (Codex OS sandbox, approval_policy never, ${network}; reads not confined, accepted by the operator; configured by AEOS, not verified on every runner)`
          : null,
      network_egress: context.networkEgress,
      network_enforced: context.networkEgress !== 'unrestricted',
      file_tools_confined: true,
    },
    limits: [
      advisoryLimit('cost_limit', budgets.cost_limit),
      advisoryLimit('max_turns', null),
      runtimeLimit('max_tool_calls', String(budgets.max_tool_calls), CODEX_TOOL_CALL_MECHANISM),
      advisoryLimit('token_limit', budgets.token_limit),
    ],
  };
}

/** Builds `codex exec` argv (without the binary). Exported for tests and audit logs. */
export function buildCodexExecArgs(
  input: { sandbox: CodexSandbox; networkEgress: 'denied' | 'allowlist' | 'unrestricted'; model?: string; outputSchemaFile?: string; lastMessageFile?: string },
  prompt: string,
): string[] {
  const args = ['exec', '--json', '--color', 'never', '--sandbox', input.sandbox, '-c', 'approval_policy="never"'];
  if (input.sandbox === 'workspace-write' && input.networkEgress === 'unrestricted') {
    args.push('-c', 'sandbox_workspace_write.network_access=true');
  }
  if (input.model) args.push('--model', input.model);
  if (input.outputSchemaFile) args.push('--output-schema', input.outputSchemaFile);
  if (input.lastMessageFile) args.push('--output-last-message', input.lastMessageFile);
  args.push(prompt);
  return args;
}

function tokenItem(kind: UsageItem['kind'], value: number | undefined): UsageItem {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return { kind, amount: null, unit: 'tokens', measurement: 'unknown', source: 'runner_measurement', phase: 'inference' };
  }
  return { kind, amount: String(Math.trunc(value)), unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' };
}

/**
 * Usage items from summed `turn.completed` usage. Codex's `input_tokens`
 * includes cached tokens, so uncached input = input − cached.
 */
export function usageFromCodexTurns(usage: CodexUsage | null): UsageItem[] {
  if (!usage) return [tokenItem('input_tokens', undefined)];
  const cached = typeof usage.cached_input_tokens === 'number' ? usage.cached_input_tokens : undefined;
  const uncached = typeof usage.input_tokens === 'number' ? Math.max(0, usage.input_tokens - (cached ?? 0)) : undefined;
  return [tokenItem('input_tokens', uncached), tokenItem('cached_input_tokens', cached), tokenItem('output_tokens', usage.output_tokens)];
}

function addUsage(total: CodexUsage | null, next: unknown): CodexUsage | null {
  if (!next || typeof next !== 'object') return total;
  const n = next as CodexUsage;
  const sum = (a: number | undefined, b: number | undefined) => (typeof b === 'number' ? (a ?? 0) + b : a);
  return {
    input_tokens: sum(total?.input_tokens, n.input_tokens),
    cached_input_tokens: sum(total?.cached_input_tokens, n.cached_input_tokens),
    output_tokens: sum(total?.output_tokens, n.output_tokens),
  };
}

interface CodexStreamState {
  threadId: string | null;
  usage: CodexUsage | null;
  lastMessage: string;
  errors: string[];
  turnFailed: boolean;
  toolCalls: number;
}

function handleCodexEvent(
  event: Record<string, unknown>,
  state: CodexStreamState,
  emit: (e: AgentSessionEvent) => void,
  now: () => string,
  workspaceDir: string,
  seenItems: Set<string>,
): void {
  const type = event['type'];
  if (type === 'thread.started') {
    state.threadId = typeof event['thread_id'] === 'string' ? event['thread_id'] : null;
    emit({ type: 'session_started', at: now(), sessionId: state.threadId ?? 'unknown', workspaceDir });
  } else if (type === 'turn.completed') {
    state.usage = addUsage(state.usage, event['usage']);
  } else if (type === 'turn.failed') {
    state.turnFailed = true;
    const error = event['error'] as { message?: unknown } | undefined;
    state.errors.push(redactSecrets(typeof error?.message === 'string' ? error.message : 'turn failed').slice(0, 300));
  } else if (type === 'error') {
    state.errors.push(redactSecrets(typeof event['message'] === 'string' ? event['message'] : 'error').slice(0, 300));
  } else if (type === 'item.started' || type === 'item.completed') {
    const item = event['item'] as Record<string, unknown> | undefined;
    if (!item) return;
    const id = typeof item['id'] === 'string' ? item['id'] : null;
    const itemType = item['type'];
    if (itemType === 'agent_message' && type === 'item.completed' && typeof item['text'] === 'string') {
      state.lastMessage = item['text'];
      return;
    }
    if (id && seenItems.has(id)) {
      if (itemType === 'command_execution' && type === 'item.completed' && typeof item['exit_code'] === 'number') {
        emit({ type: 'command_completed', at: now(), command: redactSecrets(String(item['command'] ?? '')).slice(0, 200), exitCode: item['exit_code'] });
      }
      return;
    }
    if (itemType === 'command_execution' || itemType === 'mcp_tool_call' || itemType === 'web_search' || itemType === 'file_change') {
      if (id) seenItems.add(id);
      state.toolCalls += 1;
      const summary =
        itemType === 'command_execution'
          ? `shell ${redactSecrets(String(item['command'] ?? '')).slice(0, 200)}`
          : itemType === 'mcp_tool_call'
            ? `mcp ${String(item['server'] ?? '')}.${String(item['tool'] ?? '')}`
            : String(itemType);
      emit({ type: 'tool_call', at: now(), tool: String(itemType), summary });
      if (itemType === 'file_change' && Array.isArray(item['changes'])) {
        for (const change of item['changes'] as Array<{ path?: unknown }>) {
          if (typeof change.path !== 'string') continue;
          const path = isAbsolute(change.path) ? relative(workspaceDir, change.path) : change.path;
          emit({ type: 'file_changed', at: now(), path });
        }
      }
    }
  }
}

function codexFailure(state: CodexStreamState, exitCode: number | null, stderrTail: string, timedOut: boolean): RunFailure | null {
  if (timedOut) return { code: 'execution.timed_out', message: 'codex exec exceeded its time budget.', retryable: true };
  if (!state.turnFailed && state.errors.length === 0 && exitCode === 0 && state.usage) return null;
  if (state.turnFailed || state.errors.length > 0) {
    return { code: 'agent.session_error', message: redactSecrets(`Codex session failed: ${state.errors.join(' | ')}`).slice(0, 500), retryable: false };
  }
  return {
    code: 'backend.process_failed',
    message: redactSecrets(
      `codex exited with ${exitCode === null ? 'no exit code' : `code ${exitCode}`} before a completed turn${stderrTail ? `: ${stderrTail}` : ''}`,
    ).slice(0, 500),
    retryable: true,
  };
}

export class CodexCliSessionAdapter implements AgentSessionAdapter {
  readonly contract = 'agent_session' as const;
  readonly descriptor: ExecutionBackend;
  private readonly options: CodexCliOptions;
  private predictionUsage: UsageItem[] = [];
  lastPredictionError: string | null = null;

  constructor(options: CodexCliOptions) {
    assertExecutionBackend(options.descriptor);
    if (options.descriptor.contract !== 'agent_session') {
      throw new Error(`CodexCliSessionAdapter requires an agent_session descriptor, got ${options.descriptor.contract}`);
    }
    this.descriptor = structuredClone(options.descriptor);
    this.options = options;
  }

  private now(): string {
    return toUtcSecondTimestamp((this.options.clock ?? (() => new Date()))());
  }

  private env(): Record<string, string> {
    return minimalCliEnv({ ...(this.options.env ?? {}), ...(this.options.codexHome ? { CODEX_HOME: this.options.codexHome } : {}) });
  }

  describeEnforcement(context: AgentSessionContext): AgentSessionEnforcementReport {
    return codexSessionEnforcement(codexSandboxFor(context.allowedTools, context.approvalRequiredTools), context, this.options.allowUnconfinedReads === true);
  }

  async preparePrediction(input: PredictionInput): Promise<ImpactPrediction | null> {
    this.predictionUsage = [];
    this.lastPredictionError = null;
    if (this.options.allowUnconfinedReads !== true) {
      this.lastPredictionError = CODEX_UNCONFINED_READS_REASON;
      return null;
    }
    if (!this.options.predictor) return null;
    try {
      const { prediction, usage } = await this.options.predictor(
        this.options.modelContext ? { ...input, modelContext: this.options.modelContext } : input,
      );
      this.predictionUsage = usage;
      return prediction;
    } catch (error) {
      this.lastPredictionError = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 500);
      return null;
    }
  }

  async execute(context: AgentSessionContext): Promise<AgentSessionOutcome> {
    const emit = (event: AgentSessionEvent) => context.onEvent?.(event);
    const requestedModel = this.options.model ?? 'cli-default';
    const model = { provider: this.descriptor.provider, requested: requestedModel, resolved: null, pinned: false };
    const sandbox = codexSandboxFor(context.allowedTools, context.approvalRequiredTools);
    const predictionUsage = this.predictionUsage;
    this.predictionUsage = [];
    if (!sandbox) {
      return {
        status: 'blocked',
        verifiedSummary: 'Codex CLI not started: it works through its shell tool, which this run\'s tool policy does not allow.',
        decisions: [],
        unresolvedQuestions: [],
        failure: { code: 'backend.tool_policy_unsupported', message: 'codex-cli requires the shell tool; the run policy denies it.', retryable: false },
        model,
        toolCalls: 0,
        usage: predictionUsage,
        enforcement: codexSessionEnforcement(null, context),
      };
    }
    if (this.options.allowUnconfinedReads !== true) {
      return {
        status: 'blocked',
        verifiedSummary: 'Codex CLI not started: its sandbox does not confine reads and the operator has not accepted unconfined reads.',
        decisions: [],
        unresolvedQuestions: [],
        failure: { code: 'isolation.read_confinement_unavailable', message: CODEX_UNCONFINED_READS_REASON, retryable: false },
        model,
        toolCalls: 0,
        usage: predictionUsage,
        enforcement: codexSessionEnforcement(sandbox, context, false),
      };
    }

    const prompt = buildClaudeCodePrompt(context, this.options.operatorInstructions, this.options.modelContext);
    const args = buildCodexExecArgs({ sandbox, networkEgress: context.networkEgress, ...(this.options.model ? { model: this.options.model } : {}) }, prompt);
    const state: CodexStreamState = { threadId: null, usage: null, lastMessage: '', errors: [], turnFailed: false, toolCalls: 0 };
    const seen = new Set<string>();
    // Runtime cap on tool calls (budgets.max_tool_calls): stop the session (ADR-0021).
    const maxToolCalls = context.request.budgets.max_tool_calls;
    const cap = new AbortController();
    let capExceeded = false;
    const result = await runCliProcess({
      binary: this.options.binary ?? 'codex',
      args,
      cwd: context.workspaceDir,
      env: this.env(),
      signal: AbortSignal.any([context.signal, cap.signal]),
      ...(this.options.timeoutMs ? { timeoutMs: this.options.timeoutMs } : {}),
      ...(this.options.spawnFn ? { spawnFn: this.options.spawnFn } : {}),
      onLine: (line) => {
        const event = parseJsonLine(line);
        if (event) handleCodexEvent(event, state, emit, () => this.now(), context.workspaceDir, seen);
        if (!capExceeded && state.toolCalls > maxToolCalls) {
          capExceeded = true;
          cap.abort();
        }
      },
    });

    const failure = context.signal.aborted
      ? { code: 'execution.cancelled', message: 'Codex session interrupted via AbortSignal.', retryable: true }
      : capExceeded
        ? { code: 'budget.max_tool_calls_exceeded', message: `Codex session stopped after exceeding max_tool_calls (${maxToolCalls}).`, retryable: false }
        : codexFailure(state, result.exitCode, result.stderrTail, result.timedOut);
    const status = context.signal.aborted ? 'cancelled' : result.timedOut ? 'timed_out' : failure ? 'failed' : 'completed';
    emit({ type: 'session_finished', at: this.now(), status });
    const selfReport = redactSecrets(state.lastMessage).trim().slice(0, MAX_SUMMARY_CHARS);
    return {
      status,
      verifiedSummary: [
        `Codex session ${status}: ${state.toolCalls} tool calls (sandbox ${sandbox}).`,
        selfReport ? `Agent self-report (unverified): ${selfReport}` : 'No agent self-report.',
      ].join(' '),
      decisions: [],
      unresolvedQuestions: [],
      failure,
      model,
      toolCalls: state.toolCalls,
      usage: [...usageFromCodexTurns(state.usage), ...predictionUsage],
      ...(this.options.verificationCommands ? { verificationCommands: this.options.verificationCommands } : {}),
      commitMessage: `AEOS ${context.request.scope.agent_handle}: ${context.request.objective}`.slice(0, 200),
      enforcement: codexSessionEnforcement(sandbox, context, true),
    };
  }
}

export class CodexStructuredCallError extends Error {
  constructor(message: string) {
    super(redactSecrets(message).slice(0, 800));
    this.name = 'CodexStructuredCallError';
  }
}

export interface CodexStructuredOptions {
  cwd: string;
  binary?: string;
  model?: string;
  env?: Readonly<Record<string, string>>;
  codexHome?: string;
  /** See `CodexCliOptions.allowUnconfinedReads`: without it the call is refused before the CLI starts. */
  allowUnconfinedReads?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  spawnFn?: SpawnFn;
}

/**
 * One read-only structured call: `codex exec --sandbox read-only --output-schema`.
 * The final message is parsed as JSON; callers validate it against the full
 * contract schema before use.
 */
export async function runCodexStructured<T>(prompt: string, schema: unknown, options: CodexStructuredOptions): Promise<ClaudeStructuredResult<T>> {
  if (options.allowUnconfinedReads !== true) throw new CodexStructuredCallError(CODEX_UNCONFINED_READS_REASON);
  const dir = mkdtempSync(join(tmpdir(), 'aeos-codex-'));
  try {
    const schemaFile = join(dir, 'schema.json');
    const lastMessageFile = join(dir, 'last-message.json');
    writeFileSync(schemaFile, JSON.stringify(toModelSchema(schema)));
    const args = buildCodexExecArgs(
      { sandbox: 'read-only', networkEgress: 'denied', outputSchemaFile: schemaFile, lastMessageFile, ...(options.model ? { model: options.model } : {}) },
      prompt,
    );
    const state: CodexStreamState = { threadId: null, usage: null, lastMessage: '', errors: [], turnFailed: false, toolCalls: 0 };
    const startedAt = toUtcSecondTimestamp(new Date());
    const startMs = Date.now();
    const result = await runCliProcess({
      binary: options.binary ?? 'codex',
      args,
      cwd: options.cwd,
      env: minimalCliEnv({ ...(options.env ?? {}), ...(options.codexHome ? { CODEX_HOME: options.codexHome } : {}) }),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.spawnFn ? { spawnFn: options.spawnFn } : {}),
      onLine: (line) => {
        const event = parseJsonLine(line);
        if (event) handleCodexEvent(event, state, () => undefined, () => startedAt, options.cwd, new Set());
      },
    });
    const failure = codexFailure(state, result.exitCode, result.stderrTail, result.timedOut);
    if (failure) throw new CodexStructuredCallError(failure.message);
    let text = state.lastMessage;
    try {
      text = readFileSync(lastMessageFile, 'utf8');
    } catch {
      // Fall back to the last agent_message event.
    }
    let output: T;
    try {
      output = extractJsonDocument(text) as T;
    } catch {
      throw new CodexStructuredCallError('Codex final message was not a JSON document');
    }
    const rawEnd = toUtcSecondTimestamp(new Date());
    return {
      output,
      resolvedModel: null,
      requestedModel: options.model ?? 'cli-default',
      usage: usageFromCodexTurns(state.usage),
      sessionId: state.threadId,
      startedAt,
      endedAt: Date.parse(rawEnd) < Date.parse(startedAt) ? startedAt : rawEnd,
      durationMs: Math.max(0, Date.now() - startMs),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
