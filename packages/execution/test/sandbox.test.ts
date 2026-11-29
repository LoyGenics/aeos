import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildDockerRunArgs,
  CommandSandboxUnavailableError,
  defaultImageForRepository,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  DockerCommandSandbox,
  HostCommandSandbox,
  LocalRunner,
  mergeLimits,
  parseMemoryBytes,
  probeDocker,
  runtimeLimit,
  advisoryLimit,
  validateExecutionMetadata,
  type AgentSessionAdapter,
  type CommandSandbox,
} from '../src/index.ts';
import { createSampleRunRequest, createTempGitRepo, type TempGitRepo } from './helpers.ts';

const MISSING_DOCKER = '/nonexistent/aeos-docker-binary';

describe('command sandbox (no Docker required)', () => {
  const dirs: string[] = [];
  const repos: TempGitRepo[] = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
    while (repos.length > 0) repos.pop()?.cleanup();
  });

  it('builds a locked-down docker run: no network, read-only root, tmpfs, limits, no capabilities, non-root, explicit env only', () => {
    const args = buildDockerRunArgs({
      containerName: 'aeos-cmd-test',
      imageRef: 'sha256:' + 'a'.repeat(64),
      workspaceDir: '/work/tree',
      access: 'read_write',
      network: 'none',
      memory: '1g',
      cpus: '1.5',
      pidsLimit: 128,
      tmpfsSize: '256m',
      user: '501:20',
      env: { CI: '1' },
      labels: { 'aeos.sandbox': 'command' },
      protectGitMetadata: true,
      argv: ['node', '--test', 'test/'],
    });
    const joined = args.join(' ');
    expect(args.slice(0, 3)).toEqual(['run', '--rm', '--init']);
    for (const fragment of [
      '--pull never',
      '--network none',
      '--read-only',
      '--tmpfs /tmp:rw,nosuid,nodev,size=256m',
      '--mount type=bind,source=/work/tree,target=/workspace',
      '--mount type=bind,source=/work/tree/.git,target=/workspace/.git,readonly',
      '--memory 1g --memory-swap 1g',
      '--cpus 1.5',
      '--pids-limit 128',
      '--cap-drop ALL',
      '--security-opt no-new-privileges',
      '--user 501:20',
      '--env HOME=/tmp',
      '--env CI=1',
    ]) {
      expect(joined).toContain(fragment);
    }
    // The image and the command come last; nothing from the host environment is forwarded.
    expect(args.slice(-4)).toEqual(['sha256:' + 'a'.repeat(64), 'node', '--test', 'test/']);
    expect(args.filter((arg) => arg === '--env')).toHaveLength(4);

    const ro = buildDockerRunArgs({
      containerName: 'aeos-cmd-ro', imageRef: 'img', workspaceDir: '/w', access: 'read_only', network: 'none', memory: '1g',
      cpus: '1', pidsLimit: 64, tmpfsSize: '64m', user: '501:20', env: {}, labels: {}, protectGitMetadata: true, argv: ['true'],
    });
    expect(ro.join(' ')).toContain('--mount type=bind,source=/w,target=/workspace,readonly');
    expect(ro.join(' ')).not.toContain('target=/workspace/.git');
  });

  it('rejects unsafe sandbox configuration', () => {
    expect(() => new DockerCommandSandbox({ image: 'node:22-bookworm-slim', user: '0:0' })).toThrow(/non-root/);
    expect(() => new DockerCommandSandbox({ image: 'node:22-bookworm-slim', memory: 'lots' })).toThrow(/memory/);
    expect(() => new DockerCommandSandbox({ image: 'node:22-bookworm-slim', env: { HOME: '/root' } })).toThrow(/reserved/);
    expect(() => new DockerCommandSandbox({ image: '--privileged' })).toThrow(/image/);
    expect(() => new DockerCommandSandbox({ image: 'node:22-bookworm-slim', pidsLimit: 1 })).toThrow(/pids/);
    expect(parseMemoryBytes('512m')).toBe(512 * 1024 * 1024);
    expect(() => new HostCommandSandbox({ reason: '  ' })).toThrow(/reason/);
  });

  it('fails closed when Docker is unavailable: prepare and run throw, nothing runs on the host', async () => {
    const probe = await probeDocker(MISSING_DOCKER);
    expect(probe.available).toBe(false);
    expect(probe.reason).toContain('ENOENT');

    const sandbox = new DockerCommandSandbox({ image: 'node:22-bookworm-slim', dockerBinary: MISSING_DOCKER });
    await expect(sandbox.prepare()).rejects.toBeInstanceOf(CommandSandboxUnavailableError);
    const dir = mkdtempSync(join(tmpdir(), 'aeos-sandbox-unit-'));
    dirs.push(dir);
    const marker = join(dir, 'ran-on-host');
    await expect(
      sandbox.run(dir, [process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')`], { access: 'read_write' }),
    ).rejects.toBeInstanceOf(CommandSandboxUnavailableError);
    expect(() => sandbox.describe('read_write')).toThrow(/prepare/);
  });

  it('host sandbox: minimal environment, timeout kill, and an honest host record', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aeos-sandbox-unit-'));
    dirs.push(dir);
    process.env['AEOS_SANDBOX_UNIT_SECRET'] = 'must-not-leak';
    // The env check needs node to start, which can take over 500 ms on a busy host; the
    // 500 ms limit is exercised only by the kill check below.
    const roomy = new HostCommandSandbox({ reason: 'supervised test run', commandTimeoutMs: 30_000 });
    const sandbox = new HostCommandSandbox({ reason: 'supervised test run', commandTimeoutMs: 500 });
    try {
      const env = await roomy.run(dir, [process.execPath, '-e', 'console.log(JSON.stringify(Object.keys(process.env)))'], { access: 'read_only' });
      expect(env.passed).toBe(true);
      expect(env.output).not.toContain('AEOS_SANDBOX_UNIT_SECRET');
      expect(env.isolation).toMatchObject({ mode: 'host', network: 'host', image: null });
    } finally {
      delete process.env['AEOS_SANDBOX_UNIT_SECRET'];
    }
    const started = Date.now();
    const slow = await sandbox.run(dir, [process.execPath, '-e', 'setInterval(() => {}, 1000)'], { access: 'read_write' });
    expect(slow.timedOut).toBe(true);
    expect(slow.passed).toBe(false);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(sandbox.describe()).toEqual({
      isolation: 'host', network: 'host', workspace_mount: 'read_write', image: null, image_digest: null, resources: null,
      timeout_seconds: 1, host_execution_reason: 'supervised test run',
    });
  });

  it('picks an image per stack and merges limit records by name', () => {
    const node = mkdtempSync(join(tmpdir(), 'aeos-stack-'));
    const ruby = mkdtempSync(join(tmpdir(), 'aeos-stack-'));
    const none = mkdtempSync(join(tmpdir(), 'aeos-stack-'));
    dirs.push(node, ruby, none);
    writeFileSync(join(node, 'package.json'), '{}');
    writeFileSync(join(ruby, 'Gemfile'), "source 'https://rubygems.org'\n");
    expect(defaultImageForRepository(node)).toBe('node:22-bookworm-slim');
    expect(defaultImageForRepository(ruby, { ruby: 'ruby:3.4-slim' })).toBe('ruby:3.4-slim');
    expect(defaultImageForRepository(none)).toBeNull();
    expect(
      mergeLimits([advisoryLimit('cost_limit', '5'), advisoryLimit('token_limit', null)], [runtimeLimit('cost_limit', '5', 'cli flag')]),
    ).toEqual([
      { name: 'cost_limit', value: '5', enforcement: 'runtime', mechanism: 'cli flag' },
      { name: 'token_limit', value: null, enforcement: 'not_set', mechanism: null },
    ]);
  });

  it('LocalRunner fails the run when the command sandbox breaks, instead of falling back to the host', async () => {
    const repo = createTempGitRepo({ 'README.md': '# fixture\n' });
    repos.push(repo);
    const broken: CommandSandbox = {
      mode: 'container',
      commandTimeoutMs: 1000,
      prepare: () => Promise.resolve(),
      run: () => Promise.reject(new CommandSandboxUnavailableError('Docker daemon went away')),
      describe: () => {
        throw new Error('not prepared');
      },
    };
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      execute: () =>
        Promise.resolve({
          status: 'completed',
          verifiedSummary: 'No change.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 0,
        }),
    };
    const output = await new LocalRunner().run(createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' }), adapter, {
      repoDir: repo.dir,
      verificationCommands: [['node', '--test']],
      commandSandbox: broken,
    });
    expect(output.result.status).toBe('failed');
    expect(output.result.failure?.code).toBe('isolation.command_sandbox_failed');
    expect(output.commandResults).toEqual([]);
    expect(output.metadata.enforcement?.commands.isolation).toBe('none');
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
  });
});
