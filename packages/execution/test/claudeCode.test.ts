import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkExecutionMetadata } from '@aeos/contracts';
import {
  buildClaudeCodeArgs,
  buildStructuredCallMetadata,
  claudeToolRules,
  ClaudeCodeSessionAdapter,
  ClaudeStructuredCallError,
  planFromArchitectOutput,
  runClaudeStructured,
  toModelSchema,
  LocalRunner,
  probeInstalledCliBackends,
  usageFromResult,
  validateAgentRunResult,
  validateExecutionMetadata,
  type AgentSessionEvent,
  type ExecutionBackend,
} from '../src/index.ts';
import { createSampleRunRequest, createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * A fake `claude` CLI: records argv/cwd/env keys to RECORD_FILE, optionally edits
 * a file in its cwd (like the Edit tool) and prints stream-json events.
 */
const FAKE_CLI = String.raw`
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const mode = process.env.FAKE_MODE || 'success';
writeFileSync(process.env.RECORD_FILE, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), envKeys: Object.keys(process.env).sort() }));
const out = (event) => process.stdout.write(JSON.stringify(event) + '\n');
if (mode === 'crash') { process.stderr.write('fatal: not logged in\n'); process.exit(2); }
out({ type: 'system', subtype: 'init', session_id: 'sess-123', model: 'claude-sonnet-4-5-20250929', tools: ['Read', 'Edit'] });
const target = join(process.cwd(), 'src/billing.mjs');
out({ type: 'assistant', message: { model: 'claude-sonnet-4-5-20250929', content: [
  { type: 'text', text: 'Fixing rounding.' },
  { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: target } },
  { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: target, old_string: 'floor', new_string: 'round' } },
] } });
if (mode === 'success') {
  writeFileSync(target, 'export function applyDiscountCents(s, p) {\n  return s - Math.round((s * p) / 100);\n}\n');
}
out({ type: 'result', subtype: mode === 'max_turns' ? 'error_max_turns' : 'success', is_error: mode === 'max_turns', num_turns: 3,
  session_id: 'sess-123', result: 'Changed floor to round. Token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123 not used.',
  total_cost_usd: 0.0123, usage: { input_tokens: 1200, cache_creation_input_tokens: 300, cache_read_input_tokens: 4000, output_tokens: 250 } });
`;

function cliDescriptor(): ExecutionBackend {
  const [descriptor] = probeInstalledCliBackends({
    probeFn: () => ({ status: 0, stdout: '2.1.311 (Claude Code)\n', stderr: '' }),
    verifiedAt: '2026-11-28',
  });
  if (!descriptor) throw new Error('probe returned no descriptor');
  return descriptor;
}

describe('ClaudeCodeSessionAdapter', () => {
  const repos: TempGitRepo[] = [];
  const dirs: string[] = [];

  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
  });

  function fakeCli(mode: 'success' | 'max_turns' | 'crash') {
    const dir = mkdtempSync(join(tmpdir(), 'aeos-fake-claude-'));
    dirs.push(dir);
    const script = join(dir, 'claude.cjs');
    const recordFile = join(dir, 'record.json');
    writeFileSync(script, FAKE_CLI);
    const spawnFn = (_command: string, args: ReadonlyArray<string>, options: Parameters<typeof spawn>[2]) =>
      spawn(process.execPath, [script, ...args], {
        ...options,
        env: { ...(options.env as Record<string, string>), FAKE_MODE: mode, RECORD_FILE: recordFile },
      });
    return { spawnFn, record: () => JSON.parse(readFileSync(recordFile, 'utf8')) as { argv: string[]; cwd: string; envKeys: string[] } };
  }

  function billingRepo(): TempGitRepo {
    const repo = createTempGitRepo({
      'src/billing.mjs': 'export function applyDiscountCents(s, p) {\n  return s - Math.floor((s * p) / 100);\n}\n',
    });
    repos.push(repo);
    return repo;
  }

  it('maps AEOS tools to Claude Code rules and never allows approval-required or network tools', () => {
    expect(claudeToolRules(['file_read', 'file_edit', 'git'])).toEqual([
      'Read', 'Glob', 'Grep', 'Edit', 'Write',
      'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)',
    ]);
    expect(claudeToolRules(['shell', 'git'])).toEqual(['Bash']);
    expect(claudeToolRules(['mcp', 'unknown_tool'])).toEqual([]);

    const args = buildClaudeCodeArgs(
      { allowedTools: ['file_read', 'shell'], approvalRequiredTools: ['shell'], networkEgress: 'denied' },
      'do it',
      { model: 'sonnet', maxTurns: 12 },
    );
    expect(args.slice(0, 4)).toEqual(['-p', 'do it', '--output-format', 'stream-json']);
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--no-session-persistence');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('project');
    expect(args[args.indexOf('--allowedTools') + 1]).toBe('Read,Glob,Grep');
    expect(args[args.indexOf('--disallowedTools') + 1]).toBe('WebFetch,WebSearch');
    expect(args[args.indexOf('--max-turns') + 1]).toBe('12');
    expect(args).not.toContain('--dangerously-skip-permissions');
  });

  it('labels provider token telemetry as actual and the CLI cost as an estimate', () => {
    const usage = usageFromResult({
      type: 'result', subtype: 'success', total_cost_usd: 0.5,
      usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 7, output_tokens: 3 },
    });
    expect(usage).toEqual([
      { kind: 'input_tokens', amount: '15', unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' },
      { kind: 'cached_input_tokens', amount: '7', unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' },
      { kind: 'output_tokens', amount: '3', unit: 'tokens', measurement: 'actual', source: 'provider_telemetry', phase: 'inference' },
      { kind: 'cost', amount: '0.5', unit: 'USD', measurement: 'estimated', source: 'runner_measurement', phase: 'inference', rate_card_ref: 'claude-code-cli:total_cost_usd' },
    ]);
    expect(usageFromResult(null)[0]).toMatchObject({ measurement: 'unknown', amount: null });
  });

  it('runs inside the worktree with a minimal environment and records a real diff through LocalRunner', async () => {
    const repo = billingRepo();
    const cli = fakeCli('success');
    process.env['AEOS_TEST_PARENT_SECRET'] = 'must-not-leak';
    const adapter = new ClaudeCodeSessionAdapter({ descriptor: cliDescriptor(), model: 'sonnet', maxTurns: 10, spawnFn: cli.spawnFn });
    const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'claude-code-cli' };
    const events: AgentSessionEvent[] = [];

    const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir, onEvent: (e) => events.push(e) });
    delete process.env['AEOS_TEST_PARENT_SECRET'];

    const recorded = cli.record();
    expect(recorded.cwd).not.toBe(repo.dir);
    expect(recorded.cwd).toContain(request.execution_id);
    expect(recorded.envKeys).not.toContain('AEOS_TEST_PARENT_SECRET');
    expect(recorded.argv[recorded.argv.indexOf('--model') + 1]).toBe('sonnet');

    expect(output.result.status).toBe('completed');
    expect(output.result.workspace_outcome?.changed_files).toEqual(['src/billing.mjs']);
    expect(output.metadata.model).toEqual({ provider: 'anthropic', requested: 'sonnet', resolved: 'claude-sonnet-4-5-20250929', pinned: false });
    expect(output.metadata.usage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'input_tokens', amount: '1500', measurement: 'actual' }),
        expect.objectContaining({ kind: 'cost', amount: '0.0123', measurement: 'estimated' }),
      ]),
    );
    expect(JSON.stringify(output.result)).not.toContain('sk-ant-api03');
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['session_started', 'tool_call', 'file_changed', 'session_finished']),
    );
  });

  it('reports max-turn exhaustion and process crashes as failures, never as success', async () => {
    for (const [mode, code] of [['max_turns', 'agent.max_turns_reached'], ['crash', 'backend.process_failed']] as const) {
      const repo = billingRepo();
      const cli = fakeCli(mode);
      const adapter = new ClaudeCodeSessionAdapter({ descriptor: cliDescriptor(), spawnFn: cli.spawnFn });
      const request = { ...createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), backend_key: 'claude-code-cli' };
      const output = await new LocalRunner().run(request, adapter, { repoDir: repo.dir });
      expect(output.result.status).toBe('failed');
      expect(output.result.failure?.code).toBe(code);
      expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    }
  });

  it('refuses bare mode without an API key', () => {
    expect(() => new ClaudeCodeSessionAdapter({ descriptor: cliDescriptor(), bare: true })).toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe('Claude read-only structured agents', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
  });

  function fakeJsonCli(payload: unknown) {
    const dir = mkdtempSync(join(tmpdir(), 'aeos-fake-claude-json-'));
    dirs.push(dir);
    const script = join(dir, 'claude.cjs');
    const recordFile = join(dir, 'record.json');
    writeFileSync(
      script,
      `require('node:fs').writeFileSync(${JSON.stringify(recordFile)}, JSON.stringify(process.argv.slice(2)));
       process.stdout.write(${JSON.stringify(JSON.stringify(payload))});`,
    );
    const spawnFn = (_c: string, args: ReadonlyArray<string>, options: Parameters<typeof spawn>[2]) =>
      spawn(process.execPath, [script, ...args], options);
    return { spawnFn, argv: () => JSON.parse(readFileSync(recordFile, 'utf8')) as string[] };
  }

  it('strips decoding-unsupported keywords but keeps structure', () => {
    expect(toModelSchema({ $schema: 'x', type: 'object', properties: { id: { type: 'string', pattern: '^REQ' } }, required: ['id'] })).toEqual({
      type: 'object', properties: { id: { type: 'string' } }, required: ['id'],
    });
  });

  it('runs read-only and returns the structured output with provider usage', async () => {
    const cli = fakeJsonCli({
      type: 'result', subtype: 'success', is_error: false, structured_output: { x: 1 }, session_id: 's1',
      modelUsage: { 'claude-haiku-5-5': {} }, total_cost_usd: 0.005, usage: { input_tokens: 6, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 57 },
    });
    const result = await runClaudeStructured<{ x: number }>('p', { type: 'object' }, { cwd: tmpdir(), spawnFn: cli.spawnFn });
    expect(result.output).toEqual({ x: 1 });
    expect(result.resolvedModel).toBe('claude-haiku-5-5');
    expect(result.usage[0]).toMatchObject({ kind: 'input_tokens', amount: '16', measurement: 'actual' });
    const argv = cli.argv();
    expect(argv[argv.indexOf('--allowedTools') + 1]).toBe('Read,Glob,Grep');
    expect(argv[argv.indexOf('--disallowedTools') + 1]).toContain('Bash');
  });

  it('rejects results without structured output', async () => {
    const cli = fakeJsonCli({ type: 'result', subtype: 'error_max_turns', is_error: true });
    await expect(runClaudeStructured('p', {}, { cwd: tmpdir(), spawnFn: cli.spawnFn })).rejects.toBeInstanceOf(ClaudeStructuredCallError);
  });

  it('keeps only operator-approved commands and known acceptance criteria in the plan', () => {
    const approved = [['node', '--test'], ['npm', 'run', 'lint']];
    const plan = planFromArchitectOutput(
      {
        summary: 'Round instead of truncate.',
        targets: [{ kind: 'file', ref: 'src/billing.mjs' }],
        constraints: [],
        invariants_at_risk: [],
        qa_checks: [
          { ac_ids: ['AC-1', 'AC-9'], command_index: 0, description: 'unit tests' },
          { ac_ids: ['AC-1'], command_index: 7, description: 'invented command' },
          { ac_ids: ['AC-404'], command_index: 1, description: 'unknown criterion' },
        ],
      },
      approved,
      ['AC-1'],
    );
    expect(plan.qaVerificationCommands).toEqual([{ acIds: ['AC-1'], command: ['node', '--test'], description: 'unit tests' }]);
    expect(() =>
      planFromArchitectOutput({ summary: 's', targets: [], constraints: [], invariants_at_risk: [], qa_checks: [{ ac_ids: ['AC-1'], command_index: 5, description: 'x' }] }, approved, ['AC-1']),
    ).toThrow(ClaudeStructuredCallError);
  });
});

describe('planning call metadata', () => {
  it('produces contract-valid execution metadata with provider token usage', () => {
    const metadata = buildStructuredCallMetadata({
      executionId: '0193f3a0-0000-7000-8000-0000000000b1',
      call: {
        resolvedModel: 'claude-sonnet-5-5', requestedModel: 'sonnet', startedAt: '2026-11-28T10:00:00Z', endedAt: '2026-11-28T10:00:42Z', durationMs: 41_500,
        usage: usageFromResult({ type: 'result', subtype: 'success', total_cost_usd: 0.14, usage: { input_tokens: 100, cache_read_input_tokens: 5, output_tokens: 40 } }),
      },
      descriptor: cliDescriptor(),
      scope: { enterpriseId: '0193f3a0-0000-7000-8000-0000000000aa', companyId: '0193f3a0-0000-7000-8000-0000000000c1', companyKey: 'software', workOrderId: '0193f3a0-0000-7000-8000-000000000001' },
      agent: { handle: 'software.product-requirements.business-analyst', agentId: '0193f3a0-0000-7000-8000-000000000101' },
      standardsLockDigest: `sha256:${'a'.repeat(64)}`,
      repository: { ref: 'localhost/sandbox/repo', revision: '50f940b' },
      dataOrigin: 'production',
    });
    expect(validateExecutionMetadata(metadata)).toEqual([]);
    expect(checkExecutionMetadata(metadata)).toEqual([]);
    expect(metadata.model).toEqual({ provider: 'anthropic', requested: 'sonnet', resolved: 'claude-sonnet-5-5', pinned: false });
    expect(metadata.usage.map((u) => u.kind)).toEqual(['wall_clock_seconds', 'input_tokens', 'cached_input_tokens', 'output_tokens', 'cost']);
    expect(metadata.harness.tools).toEqual(['file_read']);
  });
});
