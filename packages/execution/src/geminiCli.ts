import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import type { AgentSessionAdapter, AgentSessionContext, AgentSessionEnforcementReport, AgentSessionEvent, AgentSessionOutcome } from './adapters.ts';
import type { ClaudeStructuredResult } from './claudeAgents.ts';
import { buildClaudeCodePrompt, type PredictionInput } from './claudeCode.ts';
import type { SuppliedModelContext } from './modelContext.ts';
import { extractJsonDocument, minimalCliEnv, parseJsonLine, runCliProcess, type SpawnFn } from './cliProcess.ts';
import { redactSecrets } from './redactor.ts';
import { advisoryLimit, runtimeLimit } from './sandbox.ts';
import { assertExecutionBackend } from './schemas.ts';
import { toUtcSecondTimestamp, type ExecutionBackend, type ImpactPrediction, type RunFailure, type UsageItem } from './types.ts';

/**
 * Google Gemini CLI adapter (`agent_session`, Bring Your Own Runner), using the
 * documented headless mode `gemini -p … --output-format stream-json|json`
 * (verified against the installed 0.46.0 docs and bundle).
 *
 * Tool boundary: an AEOS policy file passed with `--admin-policy` (the highest
 * tier, so user policies cannot widen it) denies every tool (`toolName = "*"`)
 * and allows only the mapped AEOS tools. In headless mode anything that would
 * ask a person is denied. Extensions are disabled (`-e none`), MCP servers are
 * limited to a name that never exists, and read-only calls use
 * `--approval-mode plan`.
 *
 * Credentials: a Google login stays inside the CLI (`~/.gemini`). With an API
 * key (`GEMINI_API_KEY`), an isolated `GEMINI_CLI_HOME` keeps user settings,
 * hooks and extensions out. `NO_BROWSER=true` is always set so a missing login
 * can never open a browser sign-in flow from a headless run.
 *
 * Usage: stream-json `result.stats` reports prompt tokens (`input_tokens`,
 * including cached), `cached`, `input` (= prompt − cached) and candidate output
 * tokens. Thinking tokens are only inside `total_tokens` there, so they are not
 * recorded separately; the JSON output's per-model stats include them.
 */

export const GEMINI_CLI_BACKEND_KEY = 'gemini-cli';
const MAX_SUMMARY_CHARS = 600;
/** An MCP server name that never exists, so no configured server is allowed. */
export const GEMINI_NO_MCP_SENTINEL = 'aeos-no-mcp-servers';

const READ_TOOLS = ['read_file', 'read_many_files', 'glob', 'grep_search', 'list_directory'];
const EDIT_TOOLS = ['write_file', 'replace'];
const SHELL_TOOLS = ['run_shell_command'];
const NETWORK_TOOLS = ['web_fetch', 'google_web_search'];
const FILE_EDIT_TOOL_NAMES = new Set(EDIT_TOOLS);

/** `FatalAuthenticationError` exit code in the Gemini CLI 0.46.0 bundle. */
export const GEMINI_AUTH_EXIT_CODE = 41;
const GEMINI_EXIT_CODES: Readonly<Record<number, string>> = {
  41: 'not authenticated for headless use: AEOS never logs in; sign in with the official CLI or configure GEMINI_API_KEY',
  42: 'invalid input or arguments',
  44: 'sandbox error',
  52: 'configuration error',
  53: 'turn limit exceeded',
};

/** Meaning of a Gemini CLI exit code (from its FatalError classes), or "general error". */
export function geminiExitMeaning(code: number | null): string {
  return code === null ? 'no exit code' : (GEMINI_EXIT_CODES[code] ?? 'general error');
}

export interface GeminiCliOptions {
  descriptor: ExecutionBackend;
  binary?: string;
  model?: string;
  /** Extra environment (e.g. `GEMINI_API_KEY`); the parent environment is never forwarded. */
  env?: Readonly<Record<string, string>>;
  /** Isolated `GEMINI_CLI_HOME` (use with an API key; a Google login lives in the default home). */
  cliHome?: string;
  timeoutMs?: number;
  verificationCommands?: ReadonlyArray<ReadonlyArray<string>>;
  operatorInstructions?: string;
  /** Verified context block (ADR-0019) for the session and prediction prompts; checked against the run request. */
  modelContext?: SuppliedModelContext;
  spawnFn?: SpawnFn;
  clock?: () => Date;
  predictor?: (input: PredictionInput) => Promise<{ prediction: ImpactPrediction; usage: UsageItem[] }>;
}

/**
 * Gemini CLI has no AEOS-verifiable shell sandbox, so (as ADR-0021 does for
 * Claude Code without its sandbox) the shell is removed from sessions whose
 * egress is not unrestricted; with unrestricted egress it is recorded as unsandboxed.
 */
export function geminiShellMode(
  allowedTools: ReadonlyArray<string>,
  approvalRequiredTools: ReadonlyArray<string>,
  networkEgress: 'denied' | 'allowlist' | 'unrestricted',
): 'removed' | 'not_allowed' | 'unsandboxed' {
  const granted = allowedTools.includes('shell') && !approvalRequiredTools.includes('shell');
  if (!granted) return 'not_allowed';
  return networkEgress === 'unrestricted' ? 'unsandboxed' : 'removed';
}

const GEMINI_TOOL_CALL_MECHANISM = 'aeos gemini adapter stops the session when the event stream exceeds the cap (the call in flight may still run)';

/** Session boundary for the execution-metadata `enforcement` block (ADR-0021). */
export function geminiSessionEnforcement(context: Pick<AgentSessionContext, 'request' | 'networkEgress' | 'allowedTools' | 'approvalRequiredTools'>): AgentSessionEnforcementReport {
  const shell = geminiShellMode(context.allowedTools, context.approvalRequiredTools, context.networkEgress);
  const { budgets } = context.request;
  return {
    agentSession: {
      workspace: 'git_worktree',
      shell,
      shell_sandbox: null,
      network_egress: context.networkEgress,
      // Web tools are denied by the admin-tier policy unless egress is unrestricted; there is no shell otherwise.
      network_enforced: context.networkEgress !== 'unrestricted' && shell !== 'unsandboxed',
      // Gemini's file tools refuse paths outside the workspace directories.
      file_tools_confined: true,
    },
    limits: [
      advisoryLimit('cost_limit', budgets.cost_limit),
      advisoryLimit('max_turns', null),
      runtimeLimit('max_tool_calls', String(budgets.max_tool_calls), GEMINI_TOOL_CALL_MECHANISM),
      advisoryLimit('token_limit', budgets.token_limit),
    ],
  };
}

/** Gemini CLI tool names allowed for an AEOS tool policy (deduplicated). */
export function geminiAllowedTools(
  allowedTools: ReadonlyArray<string>,
  approvalRequiredTools: ReadonlyArray<string>,
  networkEgress: 'denied' | 'allowlist' | 'unrestricted',
): string[] {
  const effective = new Set(allowedTools.filter((tool) => !approvalRequiredTools.includes(tool)));
  const tools: string[] = [];
  if (effective.has('file_read') || effective.has('file_edit')) tools.push(...READ_TOOLS);
  if (effective.has('file_edit')) tools.push(...EDIT_TOOLS);
  if (geminiShellMode(allowedTools, approvalRequiredTools, networkEgress) === 'unsandboxed') tools.push(...SHELL_TOOLS);
  if (networkEgress === 'unrestricted') tools.push(...NETWORK_TOOLS);
  return [...new Set(tools)];
}

/** Policy-engine TOML: deny everything, then allow the listed tools at a higher priority. */
export function geminiPolicyToml(allowed: ReadonlyArray<string>): string {
  const lines = ['# Generated by AEOS for one headless run (ADR-0022).', '[[rule]]', 'toolName = "*"', 'decision = "deny"', 'priority = 1', ''];
  if (allowed.length > 0) {
    lines.push('[[rule]]', `toolName = [${allowed.map((tool) => JSON.stringify(tool)).join(', ')}]`, 'decision = "allow"', 'priority = 900', '');
  }
  return lines.join('\n');
}

/** Builds the CLI argv (without the binary). Exported for tests and audit logs. */
export function buildGeminiArgs(
  input: { policyFile: string; approvalMode: 'default' | 'plan'; outputFormat: 'stream-json' | 'json'; model?: string },
  prompt: string,
): string[] {
  const args = [
    '--prompt',
    prompt,
    '--output-format',
    input.outputFormat,
    '--approval-mode',
    input.approvalMode,
    '--admin-policy',
    input.policyFile,
    '--extensions',
    'none',
    '--allowed-mcp-server-names',
    GEMINI_NO_MCP_SENTINEL,
    // The worktree was created by AEOS from an operator-registered repository.
    '--skip-trust',
  ];
  if (input.model) args.push('--model', input.model);
  return args;
}

function geminiEnv(extra: Readonly<Record<string, string>> | undefined, cliHome: string | undefined): Record<string, string> {
  return minimalCliEnv({ ...(extra ?? {}), NO_BROWSER: 'true', ...(cliHome ? { GEMINI_CLI_HOME: cliHome } : {}) });
}

function tokenItem(kind: UsageItem['kind'], value: unknown): UsageItem {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return { kind, amount: null, unit: 'tokens', measurement: 'unknown', source: 'runner_measurement', phase: 'inference' };
  }
  return { kind, amount: String(Math.trunc(value)), unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' };
}

/** Usage from a stream-json `result.stats` object. */
export function usageFromGeminiStreamStats(stats: unknown): UsageItem[] {
  if (!stats || typeof stats !== 'object') return [tokenItem('input_tokens', undefined)];
  const s = stats as Record<string, unknown>;
  const uncached =
    typeof s['input'] === 'number'
      ? s['input']
      : typeof s['input_tokens'] === 'number'
        ? Math.max(0, s['input_tokens'] - (typeof s['cached'] === 'number' ? s['cached'] : 0))
        : undefined;
  return [tokenItem('input_tokens', uncached), tokenItem('cached_input_tokens', s['cached']), tokenItem('output_tokens', s['output_tokens'])];
}

/** Usage from the JSON output's `stats.models` (per-model tokens; output includes thinking tokens). */
export function usageFromGeminiJsonStats(stats: unknown): { usage: UsageItem[]; models: string[] } {
  const models = stats && typeof stats === 'object' ? (stats as { models?: unknown }).models : undefined;
  if (!models || typeof models !== 'object') return { usage: [tokenItem('input_tokens', undefined)], models: [] };
  let prompt = 0;
  let cached = 0;
  let output = 0;
  let complete = true;
  for (const entry of Object.values(models as Record<string, { tokens?: Record<string, unknown> }>)) {
    const t = entry.tokens ?? {};
    if (typeof t['prompt'] !== 'number' || typeof t['candidates'] !== 'number') complete = false;
    prompt += typeof t['prompt'] === 'number' ? t['prompt'] : 0;
    cached += typeof t['cached'] === 'number' ? t['cached'] : 0;
    output += (typeof t['candidates'] === 'number' ? t['candidates'] : 0) + (typeof t['thoughts'] === 'number' ? t['thoughts'] : 0);
  }
  const names = Object.keys(models);
  if (!complete || names.length === 0) return { usage: [tokenItem('input_tokens', undefined)], models: names };
  return {
    usage: [tokenItem('input_tokens', Math.max(0, prompt - cached)), tokenItem('cached_input_tokens', cached), tokenItem('output_tokens', output)],
    models: names,
  };
}

function withPolicyFile<T>(allowed: ReadonlyArray<string>, run: (policyFile: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'aeos-gemini-'));
  const policyFile = join(dir, 'aeos-policy.toml');
  writeFileSync(policyFile, geminiPolicyToml(allowed));
  return run(policyFile).finally(() => rmSync(dir, { recursive: true, force: true }));
}

export class GeminiCliSessionAdapter implements AgentSessionAdapter {
  readonly contract = 'agent_session' as const;
  readonly descriptor: ExecutionBackend;
  private readonly options: GeminiCliOptions;
  private predictionUsage: UsageItem[] = [];
  lastPredictionError: string | null = null;

  constructor(options: GeminiCliOptions) {
    assertExecutionBackend(options.descriptor);
    if (options.descriptor.contract !== 'agent_session') {
      throw new Error(`GeminiCliSessionAdapter requires an agent_session descriptor, got ${options.descriptor.contract}`);
    }
    this.descriptor = structuredClone(options.descriptor);
    this.options = options;
  }

  private now(): string {
    return toUtcSecondTimestamp((this.options.clock ?? (() => new Date()))());
  }

  describeEnforcement(context: AgentSessionContext): AgentSessionEnforcementReport {
    return geminiSessionEnforcement(context);
  }

  async preparePrediction(input: PredictionInput): Promise<ImpactPrediction | null> {
    this.predictionUsage = [];
    this.lastPredictionError = null;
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
    const predictionUsage = this.predictionUsage;
    this.predictionUsage = [];
    const allowed = geminiAllowedTools(context.allowedTools, context.approvalRequiredTools, context.networkEgress);
    // Runtime cap on tool calls (budgets.max_tool_calls): stop the session (ADR-0021).
    const maxToolCalls = context.request.budgets.max_tool_calls;
    const cap = new AbortController();
    let capExceeded = false;
    const prompt = buildClaudeCodePrompt(context, this.options.operatorInstructions, this.options.modelContext);
    let sessionId: string | null = null;
    let resolvedModel: string | null = null;
    let resultEvent: Record<string, unknown> | null = null;
    let toolCalls = 0;
    let assistantText = '';
    const errors: string[] = [];

    const result = await withPolicyFile(allowed, (policyFile) =>
      runCliProcess({
        binary: this.options.binary ?? 'gemini',
        args: buildGeminiArgs(
          { policyFile, approvalMode: 'default', outputFormat: 'stream-json', ...(this.options.model ? { model: this.options.model } : {}) },
          prompt,
        ),
        cwd: context.workspaceDir,
        env: geminiEnv(this.options.env, this.options.cliHome),
        signal: AbortSignal.any([context.signal, cap.signal]),
        ...(this.options.timeoutMs ? { timeoutMs: this.options.timeoutMs } : {}),
        ...(this.options.spawnFn ? { spawnFn: this.options.spawnFn } : {}),
        onLine: (line) => {
          const event = parseJsonLine(line);
          if (!event) return;
          if (event['type'] === 'init') {
            sessionId = typeof event['session_id'] === 'string' ? event['session_id'] : null;
            resolvedModel = typeof event['model'] === 'string' ? event['model'] : null;
            emit({ type: 'session_started', at: this.now(), sessionId: sessionId ?? 'unknown', workspaceDir: context.workspaceDir });
          } else if (event['type'] === 'tool_use' && typeof event['tool_name'] === 'string') {
            toolCalls += 1;
            if (!capExceeded && toolCalls > maxToolCalls) {
              capExceeded = true;
              cap.abort();
            }
            const params = (event['parameters'] ?? {}) as Record<string, unknown>;
            const filePath = typeof params['file_path'] === 'string' ? params['file_path'] : null;
            const path = filePath ? (isAbsolute(filePath) ? relative(context.workspaceDir, filePath) : filePath) : null;
            const command = typeof params['command'] === 'string' ? redactSecrets(params['command']).slice(0, 200) : null;
            emit({ type: 'tool_call', at: this.now(), tool: event['tool_name'], summary: `${event['tool_name']} ${path ?? command ?? ''}`.trim() });
            if (path && FILE_EDIT_TOOL_NAMES.has(event['tool_name'])) emit({ type: 'file_changed', at: this.now(), path });
          } else if (event['type'] === 'message' && event['role'] === 'assistant' && typeof event['content'] === 'string') {
            assistantText = event['delta'] === true ? assistantText + event['content'] : event['content'];
          } else if (event['type'] === 'error' && event['severity'] === 'error') {
            errors.push(redactSecrets(String(event['message'] ?? 'error')).slice(0, 300));
          } else if (event['type'] === 'result') {
            resultEvent = event;
          }
        },
      }),
    );

    const final = resultEvent as Record<string, unknown> | null;
    let failure: RunFailure | null;
    if (context.signal.aborted) failure = { code: 'execution.cancelled', message: 'Gemini session interrupted via AbortSignal.', retryable: true };
    else if (capExceeded) {
      failure = { code: 'budget.max_tool_calls_exceeded', message: `Gemini session stopped after exceeding max_tool_calls (${maxToolCalls}).`, retryable: false };
    }
    else if (result.timedOut) failure = { code: 'execution.timed_out', message: 'gemini exceeded its time budget.', retryable: true };
    else if (final && final['status'] === 'success' && errors.length === 0 && result.exitCode === 0) failure = null;
    else if (final) {
      const error = final['error'] as { message?: unknown } | undefined;
      failure = {
        code: result.exitCode === 53 ? 'agent.max_turns_reached' : 'agent.session_error',
        message: redactSecrets(`Gemini session ended with ${String(final['status'])}: ${typeof error?.message === 'string' ? error.message : errors.join(' | ')}`).slice(0, 500),
        retryable: result.exitCode === 53,
      };
    } else if (result.exitCode === GEMINI_AUTH_EXIT_CODE) {
      failure = { code: 'backend.not_authenticated', message: geminiExitMeaning(result.exitCode), retryable: false };
    } else {
      failure = {
        code: 'backend.process_failed',
        message: redactSecrets(`gemini exited with ${result.exitCode === null ? 'no exit code' : `code ${result.exitCode}`} (${geminiExitMeaning(result.exitCode)}) before a result event${result.stderrTail ? `: ${result.stderrTail}` : ''}`).slice(0, 500),
        retryable: true,
      };
    }
    const status = context.signal.aborted ? 'cancelled' : result.timedOut ? 'timed_out' : failure ? 'failed' : 'completed';
    emit({ type: 'session_finished', at: this.now(), status });
    const selfReport = redactSecrets(assistantText).trim().slice(0, MAX_SUMMARY_CHARS);
    const requested = this.options.model ?? 'cli-default';
    return {
      status,
      verifiedSummary: [
        `Gemini session ${status}: ${toolCalls} tool calls (allowed: ${allowed.join(', ') || 'none'}).`,
        selfReport ? `Agent self-report (unverified): ${selfReport}` : 'No agent self-report.',
      ].join(' '),
      decisions: [],
      unresolvedQuestions: [],
      failure,
      model: { provider: this.descriptor.provider, requested, resolved: resolvedModel, pinned: false },
      toolCalls,
      usage: [...usageFromGeminiStreamStats(final?.['stats']), ...predictionUsage],
      ...(this.options.verificationCommands ? { verificationCommands: this.options.verificationCommands } : {}),
      commitMessage: `AEOS ${context.request.scope.agent_handle}: ${context.request.objective}`.slice(0, 200),
      enforcement: geminiSessionEnforcement(context),
    };
  }
}

export class GeminiStructuredCallError extends Error {
  constructor(message: string) {
    super(redactSecrets(message).slice(0, 800));
    this.name = 'GeminiStructuredCallError';
  }
}

export interface GeminiStructuredOptions {
  cwd: string;
  binary?: string;
  model?: string;
  env?: Readonly<Record<string, string>>;
  cliHome?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  spawnFn?: SpawnFn;
}

/**
 * One read-only structured call (`--approval-mode plan`, read tools only,
 * `--output-format json`). Gemini CLI has no JSON-schema output option, so the
 * schema is given in the prompt and the reply is parsed as JSON; callers
 * validate it against the full contract schema before use.
 */
export async function runGeminiStructured<T>(prompt: string, schema: unknown, options: GeminiStructuredOptions): Promise<ClaudeStructuredResult<T>> {
  const fullPrompt = [
    prompt,
    'Reply with exactly one JSON document and nothing else (no prose, no code fences). It must validate against this JSON Schema:',
    JSON.stringify(schema),
  ].join('\n');
  const startedAt = toUtcSecondTimestamp(new Date());
  const startMs = Date.now();
  const result = await withPolicyFile(READ_TOOLS, (policyFile) =>
    runCliProcess({
      binary: options.binary ?? 'gemini',
      args: buildGeminiArgs({ policyFile, approvalMode: 'plan', outputFormat: 'json', ...(options.model ? { model: options.model } : {}) }, fullPrompt),
      cwd: options.cwd,
      env: geminiEnv(options.env, options.cliHome),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.spawnFn ? { spawnFn: options.spawnFn } : {}),
    }),
  );
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
  } catch {
    throw new GeminiStructuredCallError(
      `gemini exited with ${String(result.exitCode)} (${geminiExitMeaning(result.exitCode)}) without a JSON result${result.exitCode === GEMINI_AUTH_EXIT_CODE ? '' : result.stderrTail ? `: ${result.stderrTail}` : ''}`,
    );
  }
  const error = parsed['error'] as { message?: unknown } | undefined;
  if (error || result.exitCode !== 0 || typeof parsed['response'] !== 'string') {
    throw new GeminiStructuredCallError(`Gemini structured call failed (exit ${String(result.exitCode)}): ${typeof error?.message === 'string' ? error.message : 'no response'}`);
  }
  let output: T;
  try {
    output = extractJsonDocument(parsed['response']) as T;
  } catch {
    throw new GeminiStructuredCallError('Gemini response was not a JSON document');
  }
  const { usage, models } = usageFromGeminiJsonStats(parsed['stats']);
  const rawEnd = toUtcSecondTimestamp(new Date());
  return {
    output,
    resolvedModel: models.length === 1 ? (models[0] ?? null) : null,
    requestedModel: options.model ?? 'cli-default',
    usage,
    sessionId: typeof parsed['session_id'] === 'string' ? parsed['session_id'] : null,
    startedAt,
    endedAt: Date.parse(rawEnd) < Date.parse(startedAt) ? startedAt : rawEnd,
    durationMs: Math.max(0, Date.now() - startMs),
  };
}
