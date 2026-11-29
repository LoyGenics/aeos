import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkExecutionMetadata } from '@aeos/contracts';
import {
  buildCodexExecArgs,
  buildGeminiArgs,
  CodexCliSessionAdapter,
  codexSandboxFor,
  CodexStructuredCallError,
  GEMINI_NO_MCP_SENTINEL,
  geminiAllowedTools,
  GeminiCliSessionAdapter,
  geminiPolicyToml,
  GeminiStructuredCallError,
  LocalRunner,
  parseClaudeAuthStatus,
  parseCodexLoginStatus,
  probeCliBackends,
  runCodexStructured,
  runGeminiStructured,
  usageFromCodexTurns,
  usageFromGeminiStreamStats,
  validateAgentRunResult,
  validateExecutionBackend,
  validateExecutionMetadata,
  type ExecutionBackend,
} from '../src/index.ts';
import { createSampleRunRequest, createTempGitRepo, type TempGitRepo } from './helpers.ts';

/** Fake `codex exec --json`: records argv/env keys, edits a file and prints documented JSONL events. */
const FAKE_CODEX = String.raw`
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const mode = process.env.FAKE_MODE || 'success';
const argv = process.argv.slice(2);
writeFileSync(process.env.RECORD_FILE, JSON.stringify({ argv, cwd: process.cwd(), envKeys: Object.keys(process.env).sort() }));
const out = (e) => process.stdout.write(JSON.stringify(e) + '\n');
if (mode === 'crash') { process.stderr.write('Error: spawn codex ENOENT\n'); process.exit(1); }
out({ type: 'thread.started', thread_id: 'thr-1' });
out({ type: 'turn.started' });
if (mode === 'structured') {
  const last = argv[argv.indexOf('--output-last-message') + 1];
  writeFileSync(last, JSON.stringify({ answer: 42 }));
  out({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: '{"answer":42}' } });
  out({ type: 'turn.completed', usage: { input_tokens: 900, cached_input_tokens: 400, output_tokens: 30 } });
  process.exit(0);
}
out({ type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: 'bash -lc "cat src/billing.mjs"', status: 'in_progress' } });
out({ type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: 'bash -lc "cat src/billing.mjs"', exit_code: 0, status: 'completed' } });
const target = join(process.cwd(), 'src/billing.mjs');
writeFileSync(target, 'export function applyDiscountCents(s, p) {\n  return s - Math.round((s * p) / 100);\n}\n');
out({ type: 'item.completed', item: { id: 'item_2', type: 'file_change', changes: [{ path: target, kind: 'update' }], status: 'completed' } });
out({ type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: 'Rounded the discount. key sk-proj-abcdefghijklmnopqrstuvwxyz0123456789 unused.' } });
if (mode === 'turn_failed') { out({ type: 'turn.failed', error: { message: 'usage limit reached' } }); process.exit(1); }
out({ type: 'turn.completed', usage: { input_tokens: 5000, cached_input_tokens: 3000, output_tokens: 700 } });
`;

/** Fake `gemini -p --output-format stream-json|json`, shaped like the 0.46.0 bundle's events. */
const FAKE_GEMINI = String.raw`
const { writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const mode = process.env.FAKE_MODE || 'success';
const argv = process.argv.slice(2);
const policy = readFileSync(argv[argv.indexOf('--admin-policy') + 1], 'utf8');
writeFileSync(process.env.RECORD_FILE, JSON.stringify({ argv, policy, cwd: process.cwd(), env: { NO_BROWSER: process.env.NO_BROWSER, GEMINI_CLI_HOME: process.env.GEMINI_CLI_HOME || null }, envKeys: Object.keys(process.env).sort() }));
const out = (e) => process.stdout.write(JSON.stringify(e) + '\n');
const format = argv[argv.indexOf('--output-format') + 1];
if (mode === 'auth_exit') {
  process.stderr.write(JSON.stringify({ session_id: 's', error: { type: 'FatalAuthenticationError', message: 'Interactive consent could not be obtained', code: 41 } }, null, 2));
  process.exit(41);
}
if (format === 'json') {
  if (mode === 'auth_error') { process.stdout.write(JSON.stringify({ session_id: 's', error: { type: 'Error', message: 'Please set an Auth method' } })); process.exit(1); }
  process.stdout.write(JSON.stringify({ session_id: 'gsess', response: '{"answer": 42}', stats: { models: { 'gemini-3-flash': { api: {}, tokens: { input: 80, prompt: 100, candidates: 12, total: 130, cached: 20, thoughts: 18, tool: 0 } } }, tools: {}, files: {} } }, null, 2));
  process.exit(0);
}
if (mode === 'crash') { process.stderr.write('boom\n'); process.exit(1); }
out({ type: 'init', timestamp: 't', session_id: 'gsess', model: 'gemini-3-pro' });
out({ type: 'message', timestamp: 't', role: 'user', content: 'task' });
const target = join(process.cwd(), 'src/billing.mjs');
out({ type: 'tool_use', timestamp: 't', tool_name: 'read_file', tool_id: 't1', parameters: { file_path: target } });
out({ type: 'tool_result', timestamp: 't', tool_id: 't1', status: 'success' });
out({ type: 'tool_use', timestamp: 't', tool_name: 'replace', tool_id: 't2', parameters: { file_path: target, old_string: 'floor', new_string: 'round' } });
writeFileSync(target, 'export function applyDiscountCents(s, p) {\n  return s - Math.round((s * p) / 100);\n}\n');
out({ type: 'tool_result', timestamp: 't', tool_id: 't2', status: 'success' });
out({ type: 'message', timestamp: 't', role: 'assistant', content: 'Rounded ', delta: true });
out({ type: 'message', timestamp: 't', role: 'assistant', content: 'the discount.', delta: true });
if (mode === 'error_result') {
  out({ type: 'result', timestamp: 't', status: 'error', error: { type: 'FatalTurnLimitedError', message: 'Maximum session turns exceeded' }, stats: { total_tokens: 10, input_tokens: 5, output_tokens: 5, cached: 0, input: 5, duration_ms: 0, tool_calls: 2, models: {} } });
  process.exit(53);
}
out({ type: 'result', timestamp: 't', status: 'success', stats: { total_tokens: 7100, input_tokens: 6000, output_tokens: 600, cached: 2500, input: 3500, duration_ms: 900, tool_calls: 2, models: {} } });
`;

interface RecordedCli {
  argv: string[];
  cwd: string;
  envKeys: string[];
  policy?: string;
  env?: { NO_BROWSER?: string; GEMINI_CLI_HOME: string | null };
}

function descriptorFor(key: 'codex-cli' | 'gemini-cli'): ExecutionBackend {
  const probe = probeCliBackends({ probeFn: () => ({ status: 0, stdout: 'cli 1.0.0\n', stderr: '' }), verifiedAt: '2026-11-29' });
  const found = probe.find((p) => p.descriptor.key === key)?.descriptor;
  if (!found) throw new Error(`no ${key} descriptor`);
  return found;
}

describe('official CLI adapters (Codex, Gemini)', () => {
  const repos: TempGitRepo[] = [];
  const dirs: string[] = [];
  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
    delete process.env['AEOS_TEST_PARENT_SECRET'];
  });

  function fakeCli(source: string, mode: string) {
    const dir = mkdtempSync(join(tmpdir(), 'aeos-fake-cli-'));
    dirs.push(dir);
    const script = join(dir, 'cli.cjs');
    const recordFile = join(dir, 'record.json');
    writeFileSync(script, source);
    const spawnFn = (_command: string, args: ReadonlyArray<string>, options: Parameters<typeof spawn>[2]) =>
      spawn(process.execPath, [script, ...args], { ...options, env: { ...(options.env as Record<string, string>), FAKE_MODE: mode, RECORD_FILE: recordFile } });
    return { spawnFn, record: () => JSON.parse(readFileSync(recordFile, 'utf8')) as RecordedCli };
  }

  function billingRepo(): TempGitRepo {
    const repo = createTempGitRepo({ 'src/billing.mjs': 'export function applyDiscountCents(s, p) {\n  return s - Math.floor((s * p) / 100);\n}\n' });
    repos.push(repo);
    return repo;
  }

  it('maps tool policies to the Codex sandbox and never bypasses it', () => {
    expect(codexSandboxFor(['file_read', 'file_edit', 'shell', 'git'])).toBe('workspace-write');
    expect(codexSandboxFor(['file_read', 'shell'])).toBe('read-only');
    expect(codexSandboxFor(['file_read', 'file_edit'])).toBeNull();
    expect(codexSandboxFor(['file_read', 'file_edit', 'shell'], ['shell'])).toBeNull();
    const args = buildCodexExecArgs({ sandbox: 'workspace-write', networkEgress: 'denied', model: 'gpt-5-codex' }, 'do it');
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    expect(args[args.indexOf('--sandbox') + 1]).toBe('workspace-write');
    expect(args).toContain('approval_policy="never"');
    expect(args.join(' ')).not.toMatch(/danger|bypass|network_access/);
    expect(args.at(-1)).toBe('do it');
    expect(buildCodexExecArgs({ sandbox: 'workspace-write', networkEgress: 'unrestricted' }, 'x')).toContain('sandbox_workspace_write.network_access=true');
    expect(usageFromCodexTurns({ input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 }).map((u) => u.amount)).toEqual(['6', '4', '2']);
  });

  it('runs a Codex session in the worktree with a minimal environment and records the diff and token usage', async () => {
    const repo = billingRepo();
    const cli = fakeCli(FAKE_CODEX, 'success');
    process.env['AEOS_TEST_PARENT_SECRET'] = 'must-not-leak';
    // The operator accepted Codex's unconfined reads (ADR-0021 amendment 1); without it the session is blocked.
    const adapter = new CodexCliSessionAdapter({ descriptor: descriptorFor('codex-cli'), model: 'gpt-5-codex', spawnFn: cli.spawnFn, allowUnconfinedReads: true });
    const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'codex-cli' };
    const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir });

    const recorded = cli.record();
    expect(recorded.cwd).toContain(request.execution_id);
    expect(recorded.envKeys).not.toContain('AEOS_TEST_PARENT_SECRET');
    expect(recorded.argv[recorded.argv.indexOf('--sandbox') + 1]).toBe('workspace-write');
    expect(output.result.status).toBe('completed');
    expect(output.result.workspace_outcome?.changed_files).toEqual(['src/billing.mjs']);
    expect(output.metadata.enforcement?.agent_session).toMatchObject({ shell: 'sandboxed', network_enforced: true });
    expect(output.metadata.enforcement?.agent_session?.shell_sandbox).toMatch(/codex-cli --sandbox workspace-write .*not verified on every runner/);
    expect(output.metadata.enforcement?.agent_session?.shell_sandbox).toMatch(/reads not confined/);
    expect(output.metadata.usage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'input_tokens', amount: '2000', measurement: 'actual', source: 'provider_telemetry' }),
        expect.objectContaining({ kind: 'cached_input_tokens', amount: '3000', measurement: 'actual' }),
        expect.objectContaining({ kind: 'output_tokens', amount: '700', measurement: 'actual' }),
      ]),
    );
    expect(output.metadata.usage.some((u) => u.kind === 'cost')).toBe(false);
    expect(JSON.stringify(output.result)).not.toContain('sk-proj-abcdefghij');
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);
  });

  it('reports Codex turn failures and crashes as failed, and blocks runs that deny the shell tool', async () => {
    for (const [mode, code] of [['turn_failed', 'agent.session_error'], ['crash', 'backend.process_failed']] as const) {
      const repo = billingRepo();
      const cli = fakeCli(FAKE_CODEX, mode);
      const adapter = new CodexCliSessionAdapter({ descriptor: descriptorFor('codex-cli'), spawnFn: cli.spawnFn, allowUnconfinedReads: true });
      const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'codex-cli' };
      const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir });
      expect(output.result.status).toBe('failed');
      expect(output.result.failure?.code).toBe(code);
    }
    const repo = billingRepo();
    const base = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' });
    const request = { ...base, backend_key: 'codex-cli', tool_policy: { ...base.tool_policy, allowed_tools: ['file_read', 'file_edit'] } };
    const output = await new LocalRunner().run(request, new CodexCliSessionAdapter({ descriptor: descriptorFor('codex-cli'), allowUnconfinedReads: true }), { repoDir: repo.dir });
    expect(output.result.status).toBe('blocked');
    expect(output.result.failure?.code).toBe('backend.tool_policy_unsupported');
  });

  it('runs a read-only Codex structured call with an output schema', async () => {
    const cli = fakeCli(FAKE_CODEX, 'structured');
    const result = await runCodexStructured<{ answer: number }>('q', { type: 'object', properties: { answer: { type: 'integer' } } }, { cwd: tmpdir(), spawnFn: cli.spawnFn, allowUnconfinedReads: true });
    expect(result.output).toEqual({ answer: 42 });
    expect(result.usage.map((u) => u.amount)).toEqual(['500', '400', '30']);
    const argv = cli.record().argv;
    expect(argv[argv.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(argv).toContain('--output-schema');
    await expect(runCodexStructured('q', {}, { cwd: tmpdir(), spawnFn: fakeCli(FAKE_CODEX, 'crash').spawnFn, allowUnconfinedReads: true })).rejects.toBeInstanceOf(CodexStructuredCallError);
  });

  it('blocks Codex sessions and structured calls unless the operator accepts unconfined reads (ADR-0021 amendment 1)', async () => {
    // Codex's OS sandbox confines writes and network, not reads: its shell can read credential
    // files outside the worktree, which Claude's sandbox denies and Gemini's confined file tools cannot reach.
    const repo = billingRepo();
    const cli = fakeCli(FAKE_CODEX, 'success');
    let spawned = 0;
    const spawnFn: typeof cli.spawnFn = (command, args, options) => {
      spawned += 1;
      return cli.spawnFn(command, args, options);
    };
    const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'codex-cli' };
    const output = await new LocalRunner().run(request, new CodexCliSessionAdapter({ descriptor: descriptorFor('codex-cli'), spawnFn }), { repoDir: repo.dir });
    expect(spawned).toBe(0);
    expect(output.result.status).toBe('blocked');
    expect(output.result.failure).toMatchObject({ code: 'isolation.read_confinement_unavailable', retryable: false });
    expect(output.result.workspace_outcome?.changed_files ?? []).toEqual([]);
    expect(output.metadata.enforcement?.agent_session).toMatchObject({ shell: 'removed', shell_sandbox: null });
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);

    await expect(runCodexStructured('q', {}, { cwd: tmpdir(), spawnFn })).rejects.toThrow(/does not confine reads/);
    expect(spawned).toBe(0);
  });

  it('gives Gemini an admin-tier deny-all policy with an explicit allow-list and no extensions or MCP servers', () => {
    expect(geminiAllowedTools(['file_read'], [], 'denied')).toEqual(['read_file', 'read_many_files', 'glob', 'grep_search', 'list_directory']);
    expect(geminiAllowedTools(['file_read', 'file_edit', 'shell'], ['shell'], 'denied')).toEqual([
      'read_file', 'read_many_files', 'glob', 'grep_search', 'list_directory', 'write_file', 'replace',
    ]);
    expect(geminiAllowedTools(['file_read', 'shell'], [], 'unrestricted')).toEqual(expect.arrayContaining(['web_fetch', 'run_shell_command']));
    expect(geminiAllowedTools(['file_read', 'shell'], [], 'denied')).not.toContain('run_shell_command');
    const toml = geminiPolicyToml(['read_file']);
    expect(toml).toContain('toolName = "*"\ndecision = "deny"');
    expect(toml).toContain('toolName = ["read_file"]\ndecision = "allow"\npriority = 900');
    const args = buildGeminiArgs({ policyFile: '/tmp/p.toml', approvalMode: 'plan', outputFormat: 'json', model: 'gemini-3-pro' }, 'q');
    expect(args[args.indexOf('--admin-policy') + 1]).toBe('/tmp/p.toml');
    expect(args[args.indexOf('--extensions') + 1]).toBe('none');
    expect(args[args.indexOf('--allowed-mcp-server-names') + 1]).toBe(GEMINI_NO_MCP_SENTINEL);
    expect(args[args.indexOf('--approval-mode') + 1]).toBe('plan');
    expect(args).not.toContain('--yolo');
    expect(usageFromGeminiStreamStats({ input_tokens: 100, cached: 30, input: 70, output_tokens: 9 }).map((u) => u.amount)).toEqual(['70', '30', '9']);
  });

  it('runs a Gemini session through LocalRunner, never opens a browser login and records provider token usage', async () => {
    const repo = billingRepo();
    const cli = fakeCli(FAKE_GEMINI, 'success');
    process.env['AEOS_TEST_PARENT_SECRET'] = 'must-not-leak';
    const adapter = new GeminiCliSessionAdapter({ descriptor: descriptorFor('gemini-cli'), spawnFn: cli.spawnFn });
    const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'gemini-cli' };
    const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir });

    const recorded = cli.record();
    expect(recorded.env?.NO_BROWSER).toBe('true');
    expect(recorded.envKeys).not.toContain('AEOS_TEST_PARENT_SECRET');
    // ADR-0021: no AEOS-verifiable shell sandbox in Gemini CLI, so egress-denied sessions get no shell.
    expect(recorded.policy).toContain('"write_file", "replace"]');
    expect(recorded.policy).not.toContain('run_shell_command');
    expect(output.metadata.enforcement?.agent_session).toMatchObject({ shell: 'removed', shell_sandbox: null, network_enforced: true, file_tools_confined: true });
    expect(output.metadata.enforcement?.limits).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'max_tool_calls', enforcement: 'runtime' })]));
    expect(recorded.policy).not.toContain('web_fetch');
    expect(output.result.status).toBe('completed');
    expect(output.result.workspace_outcome?.changed_files).toEqual(['src/billing.mjs']);
    expect(output.metadata.model).toMatchObject({ provider: 'google', resolved: 'gemini-3-pro' });
    expect(output.metadata.usage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'input_tokens', amount: '3500', measurement: 'actual' }),
        expect.objectContaining({ kind: 'cached_input_tokens', amount: '2500', measurement: 'actual' }),
        expect.objectContaining({ kind: 'output_tokens', amount: '600', measurement: 'actual' }),
      ]),
    );
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);
  });

  it('stops Codex and Gemini sessions that exceed max_tool_calls', async () => {
    for (const [source, AdapterKey] of [[FAKE_CODEX, 'codex-cli'], [FAKE_GEMINI, 'gemini-cli']] as const) {
      const repo = billingRepo();
      const base = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' });
      const request = { ...base, backend_key: AdapterKey, budgets: { ...base.budgets, max_tool_calls: 1 } };
      const spawnFn = fakeCli(source, 'success').spawnFn;
      const adapter =
        AdapterKey === 'codex-cli'
          ? new CodexCliSessionAdapter({ descriptor: descriptorFor('codex-cli'), spawnFn, allowUnconfinedReads: true })
          : new GeminiCliSessionAdapter({ descriptor: descriptorFor('gemini-cli'), spawnFn });
      const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir });
      expect(output.result.status, AdapterKey).toBe('failed');
      expect(output.result.failure?.code, AdapterKey).toBe('budget.max_tool_calls_exceeded');
      expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    }
  });

  it('reports Gemini error results and crashes as failures', async () => {
    for (const [mode, code] of [['error_result', 'agent.max_turns_reached'], ['crash', 'backend.process_failed'], ['auth_exit', 'backend.not_authenticated']] as const) {
      const repo = billingRepo();
      const adapter = new GeminiCliSessionAdapter({ descriptor: descriptorFor('gemini-cli'), spawnFn: fakeCli(FAKE_GEMINI, mode).spawnFn });
      const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'gemini-cli' };
      const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir });
      expect(output.result.status).toBe('failed');
      expect(output.result.failure?.code).toBe(code);
    }
  });

  it('runs a read-only Gemini structured call and counts thinking tokens as output', async () => {
    const cli = fakeCli(FAKE_GEMINI, 'success');
    const result = await runGeminiStructured<{ answer: number }>('q', { type: 'object' }, { cwd: tmpdir(), spawnFn: cli.spawnFn, cliHome: '/tmp/isolated-gemini' });
    expect(result.output).toEqual({ answer: 42 });
    expect(result.resolvedModel).toBe('gemini-3-flash');
    expect(result.usage.map((u) => [u.kind, u.amount])).toEqual([['input_tokens', '80'], ['cached_input_tokens', '20'], ['output_tokens', '30']]);
    const recorded = cli.record();
    expect(recorded.argv[recorded.argv.indexOf('--approval-mode') + 1]).toBe('plan');
    expect(recorded.policy).not.toContain('write_file');
    expect(recorded.env?.GEMINI_CLI_HOME).toBe('/tmp/isolated-gemini');
    await expect(runGeminiStructured('q', {}, { cwd: tmpdir(), spawnFn: fakeCli(FAKE_GEMINI, 'auth_error').spawnFn })).rejects.toBeInstanceOf(GeminiStructuredCallError);
    await expect(runGeminiStructured('q', {}, { cwd: tmpdir(), spawnFn: fakeCli(FAKE_GEMINI, 'auth_exit').spawnFn })).rejects.toThrow(
      /exited with 41 \(not authenticated for headless use: AEOS never logs in/,
    );
  });
});

describe('honest CLI probes with official auth status commands', () => {
  it('reads only the login flag and method, never account identifiers', () => {
    const claude = parseClaudeAuthStatus({ status: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'person@example.com', orgName: 'Org' }), stderr: '' });
    expect(claude).toEqual({ status: 'authenticated', method: 'claude.ai', detail: 'loggedIn=true, authMethod=claude.ai' });
    expect(parseClaudeAuthStatus({ status: 1, stdout: 'nope', stderr: '' }).status).toBe('unknown');
    expect(parseCodexLoginStatus({ status: 0, stdout: '', stderr: 'Logged in using an API key - sk-proj-***ABCD' })).toEqual({
      status: 'authenticated',
      method: 'api_key',
      detail: 'exit 0 (logged in: api_key)',
    });
    expect(parseCodexLoginStatus({ status: 1, stdout: 'Not logged in', stderr: '' }).status).toBe('not_authenticated');
  });

  it('probes Claude, Codex and Gemini; a missing binary is unavailable and Gemini reports no status command', () => {
    const probes = probeCliBackends({
      verifiedAt: '2026-11-29',
      probeFn: (command, args) => {
        if (command === 'codex') {
          const error = new Error('spawn codex ENOENT') as NodeJS.ErrnoException;
          error.code = 'ENOENT';
          return { status: null, stdout: '', stderr: '', error };
        }
        if (command === 'claude' && args[0] === 'auth') return { status: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'x@y.z' }), stderr: '' };
        return { status: 0, stdout: `${command} 1.2.3\n`, stderr: '' };
      },
    });
    expect(probes.map((p) => p.descriptor.key)).toEqual(['claude-code-cli', 'codex-cli', 'gemini-cli']);
    const [claude, codex, gemini] = probes;
    expect(claude?.auth).toMatchObject({ status: 'authenticated', method: 'claude.ai' });
    expect(claude?.descriptor.availability.evidence).toContain('claude auth status --json -> loggedIn=true, authMethod=claude.ai');
    expect(JSON.stringify(claude)).not.toContain('x@y.z');
    expect(codex?.descriptor.availability.status).toBe('unavailable');
    expect(codex?.auth.status).toBe('unknown');
    expect(gemini?.auth.status).toBe('not_reported');
    expect(gemini?.descriptor).toMatchObject({ provider: 'google', availability: { status: 'unverified' }, terms: { unattended_use: 'unverified' } });
    for (const probe of probes) expect(validateExecutionBackend(probe.descriptor)).toEqual([]);
  });
});
