import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkEpisode } from '@aeos/contracts';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  DockerCommandSandbox,
  runSoftwareCompanyVerticalSlice,
  validateExecutionMetadata,
  validateExperienceEpisode,
  type AgentSessionAdapter,
  type BusinessAnalystAgent,
  type SolutionArchitectAgent,
} from '../src/index.ts';
import { createAdvancingClock, createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * Negative tests of the container boundary with a real Docker daemon (ADR-0021).
 * Opt-in: `AEOS_DOCKER_E2E=1 pnpm --filter @aeos/execution test` (pulls the
 * official image when missing; override with AEOS_DOCKER_E2E_IMAGE).
 */
const enabled = process.env['AEOS_DOCKER_E2E'] === '1';
const image = process.env['AEOS_DOCKER_E2E_IMAGE'] ?? 'node:22-bookworm-slim';
const docker = process.env['AEOS_DOCKER_BINARY'] ?? 'docker';

function containerExists(name: string): boolean {
  const out = execFileSync(docker, ['ps', '-a', '--filter', `name=^${name}$`, '--format', '{{.Names}}'], { encoding: 'utf8' });
  return out.trim().length > 0;
}

/** Runs `node -e <script>`; the script prints one JSON line. */
const nodeScript = (script: string): string[] => ['node', '-e', script];
const lastJson = (output: string): Record<string, unknown> => {
  const line = output.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'));
  if (!line) throw new Error(`no JSON line in output: ${output}`);
  return JSON.parse(line) as Record<string, unknown>;
};

describe.skipIf(!enabled)('DockerCommandSandbox against a real Docker daemon', () => {
  const dirs: string[] = [];
  const repos: TempGitRepo[] = [];
  const sandbox = new DockerCommandSandbox({
    image,
    dockerBinary: docker,
    memory: '256m',
    cpus: '1',
    pidsLimit: 64,
    commandTimeoutMs: 60_000,
    env: { AEOS_POLICY_VAR: 'allowed-by-policy' },
    labels: { 'aeos.test': 'docker-e2e' },
  });
  const workspace = (): string => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-docker-e2e-')));
    dirs.push(dir);
    return dir;
  };

  beforeAll(async () => {
    await sandbox.prepare();
  }, 15 * 60_000);

  afterAll(() => {
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
    while (repos.length > 0) repos.pop()?.cleanup();
  });

  it('records the image it ran, pinned by id', () => {
    expect(sandbox.imageDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(validateExecutionMetadata).toBeTypeOf('function');
    expect(sandbox.describe('read_only')).toMatchObject({
      isolation: 'container', network: 'none', workspace_mount: 'read_only', image, image_digest: sandbox.imageDigest,
      resources: { memory_bytes: 256 * 1024 * 1024, cpus: '1', pids_limit: 64, read_only_root: true, capabilities_dropped: true,
        no_new_privileges: true, non_root_user: true, host_environment_forwarded: false },
    });
  });

  it('blocks the network: no DNS, no route to an IP address', async () => {
    const result = await sandbox.run(
      workspace(),
      nodeScript(`
        const net = require('node:net');
        const out = {};
        const sock = net.connect({ host: '1.1.1.1', port: 443, timeout: 5000 });
        sock.on('connect', () => { out.ip = 'connected'; sock.destroy(); next(); });
        sock.on('error', (e) => { out.ip = e.code; next(); });
        sock.on('timeout', () => { out.ip = 'timeout'; sock.destroy(); next(); });
        function next() {
          fetch('https://example.com').then((r) => { out.http = 'status ' + r.status; done(); })
            .catch((e) => { out.http = (e.cause && e.cause.code) || e.message; done(); });
        }
        function done() { console.log(JSON.stringify(out)); }
      `),
      { access: 'read_write' },
    );
    const out = lastJson(result.output);
    expect(out['ip']).not.toBe('connected');
    expect(String(out['http'])).not.toMatch(/^status/);
    expect(result.isolation).toMatchObject({ mode: 'container', network: 'none' });
  });

  it('keeps the root filesystem read-only and writes only to the mounted workspace and tmpfs', async () => {
    const dir = workspace();
    const hostParent = dirname(dir);
    const escapeName = `aeos-escape-${randomUUID()}.txt`;
    const result = await sandbox.run(
      dir,
      nodeScript(`
        const fs = require('node:fs');
        const out = {};
        for (const p of ['/etc/aeos-probe', '/usr/local/aeos-probe', '/aeos-probe', '/tmp/aeos-probe', '/workspace/inside.txt',
          ${JSON.stringify(join(hostParent, escapeName))}]) {
          try { fs.writeFileSync(p, 'x'); out[p] = 'written'; } catch (e) { out[p] = e.code; }
        }
        console.log(JSON.stringify(out));
      `),
      { access: 'read_write' },
    );
    const out = lastJson(result.output);
    expect(out['/etc/aeos-probe']).toBe('EROFS');
    expect(out['/usr/local/aeos-probe']).toBe('EROFS');
    expect(out['/aeos-probe']).toBe('EROFS');
    expect(out['/tmp/aeos-probe']).toBe('written');
    expect(out['/workspace/inside.txt']).toBe('written');
    // The host path outside the mount does not exist in the container, and nothing appeared on the host.
    expect(out[join(hostParent, escapeName)]).not.toBe('written');
    expect(existsSync(join(hostParent, escapeName))).toBe(false);
    expect(readFileSync(join(dir, 'inside.txt'), 'utf8')).toBe('x');
  });

  it('forwards no host environment: only image defaults and the policy variables are set', async () => {
    process.env['AEOS_DOCKER_E2E_HOST_SECRET'] = 'host-secret-value-should-not-leak';
    try {
      const result = await sandbox.run(workspace(), nodeScript('console.log(JSON.stringify(process.env))'), { access: 'read_only' });
      expect(result.output).not.toContain('host-secret-value-should-not-leak');
      const env = lastJson(result.output);
      expect(env['AEOS_POLICY_VAR']).toBe('allowed-by-policy');
      expect(env['HOME']).toBe('/tmp');
      const allowed = new Set(['PATH', 'HOSTNAME', 'HOME', 'TMPDIR', 'LANG', 'AEOS_POLICY_VAR', 'NODE_VERSION', 'YARN_VERSION', 'PWD']);
      expect(Object.keys(env).filter((key) => !allowed.has(key))).toEqual([]);
    } finally {
      delete process.env['AEOS_DOCKER_E2E_HOST_SECRET'];
    }
  });

  it('runs as a non-root user with every capability dropped and no-new-privileges', async () => {
    const result = await sandbox.run(
      workspace(),
      nodeScript(`
        const status = require('node:fs').readFileSync('/proc/self/status', 'utf8');
        const field = (name) => (status.match(new RegExp('^' + name + ':\\\\s*(\\\\S+)', 'm')) || [])[1];
        console.log(JSON.stringify({ uid: process.getuid(), capEff: field('CapEff'), capBnd: field('CapBnd'), noNewPrivs: field('NoNewPrivs') }));
      `),
      { access: 'read_only' },
    );
    const out = lastJson(result.output);
    expect(out['uid']).not.toBe(0);
    expect(out['capEff']).toBe('0000000000000000');
    expect(out['capBnd']).toBe('0000000000000000');
    expect(out['noNewPrivs']).toBe('1');
  });

  it('kills a command at its wall-clock timeout and removes the container', async () => {
    const quick = new DockerCommandSandbox({ image, dockerBinary: docker, commandTimeoutMs: 2_000, labels: { 'aeos.test': 'docker-e2e' } });
    await quick.prepare();
    const started = Date.now();
    const result = await quick.run(workspace(), nodeScript('setInterval(() => {}, 1000)'), { access: 'read_only' });
    expect(result.timedOut).toBe(true);
    expect(result.passed).toBe(false);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(containerExists(result.isolation?.containerName as string)).toBe(false);
  });

  it('removes the container when the run is cancelled', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_500);
    const result = await sandbox.run(workspace(), ['sleep', '300'], { access: 'read_only', signal: controller.signal });
    expect(result.aborted).toBe(true);
    expect(result.durationMs).toBeLessThan(30_000);
    expect(containerExists(result.isolation?.containerName as string)).toBe(false);
  });

  it('stops a fork bomb with the pids limit', async () => {
    // Deterministic: try to start 200 processes; the limit (64 pids, threads included) refuses most of them.
    const counted = await sandbox.run(
      workspace(),
      nodeScript(`
        const { spawn } = require('node:child_process');
        let ok = 0, failed = 0, pending = 200;
        const done = () => { if (--pending === 0) { console.log(JSON.stringify({ ok, failed })); process.exit(0); } };
        for (let i = 0; i < 200; i++) {
          try {
            const child = spawn('sleep', ['30']);
            child.on('spawn', () => { ok++; done(); });
            child.on('error', () => { failed++; done(); });
          } catch { failed++; done(); }
        }
      `),
      { access: 'read_only' },
    );
    const out = lastJson(counted.output);
    expect(Number(out['ok'])).toBeLessThan(64);
    expect(Number(out['failed'])).toBeGreaterThan(100);

    // A classic shell fork bomb is contained and killed at the timeout; the container is removed.
    const bombSandbox = new DockerCommandSandbox({ image, dockerBinary: docker, pidsLimit: 64, commandTimeoutMs: 8_000, labels: { 'aeos.test': 'docker-e2e' } });
    await bombSandbox.prepare();
    const bomb = await bombSandbox.run(workspace(), ['sh', '-c', 'b() { b | b & }; b; sleep 60'], { access: 'read_only' });
    expect(bomb.passed).toBe(false);
    expect(bomb.output).toMatch(/fork|Resource temporarily unavailable/i);
    expect(containerExists(bomb.isolation?.containerName as string)).toBe(false);
  }, 60_000);

  it('mounts the QA workspace read-only', async () => {
    const dir = workspace();
    writeFileSync(join(dir, 'report.txt'), 'original');
    const result = await sandbox.run(
      dir,
      nodeScript(`
        const fs = require('node:fs');
        const out = { read: fs.readFileSync('/workspace/report.txt', 'utf8') };
        for (const p of ['/workspace/report.txt', '/workspace/qa-probe.txt']) {
          try { fs.writeFileSync(p, 'tampered'); out[p] = 'written'; } catch (e) { out[p] = e.code; }
        }
        console.log(JSON.stringify(out));
      `),
      { access: 'read_only' },
    );
    const out = lastJson(result.output);
    expect(out['read']).toBe('original');
    expect(out['/workspace/report.txt']).toBe('EROFS');
    expect(out['/workspace/qa-probe.txt']).toBe('EROFS');
    expect(readFileSync(join(dir, 'report.txt'), 'utf8')).toBe('original');
    expect(existsSync(join(dir, 'qa-probe.txt'))).toBe(false);
  });

  it('keeps git metadata read-only even when the workspace is writable', async () => {
    const repo = createTempGitRepo({ 'src/a.txt': 'a\n' });
    repos.push(repo);
    const result = await sandbox.run(
      repo.dir,
      nodeScript(`
        const fs = require('node:fs');
        const out = {};
        for (const p of ['/workspace/.git/config', '/workspace/.git/hooks/pre-commit', '/workspace/src/b.txt']) {
          try { fs.writeFileSync(p, 'x'); out[p] = 'written'; } catch (e) { out[p] = e.code; }
        }
        console.log(JSON.stringify(out));
      `),
      { access: 'read_write' },
    );
    const out = lastJson(result.output);
    expect(out['/workspace/.git/config']).toBe('EROFS');
    expect(out['/workspace/.git/hooks/pre-commit']).toBe('EROFS');
    expect(out['/workspace/src/b.txt']).toBe('written');
  });

  it('runs the vertical slice with engineer checks read-write and regression and QA checks read-only in containers', async () => {
    const repo = createTempGitRepo({
      'package.json': JSON.stringify({ name: 'sums', type: 'module' }),
      'src/sum.mjs': 'export const sum = (a, b) => a - b;\n',
      'test/sum.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { sum } from '../src/sum.mjs';\ntest('sum', () => assert.equal(sum(2, 3), 5));\n",
      'test/shape.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport * as m from '../src/sum.mjs';\ntest('export', () => assert.equal(typeof m.sum, 'function'));\n",
    });
    repos.push(repo);
    const clock = createAdvancingClock('2026-11-29T10:00:00Z', 3);
    const ba: BusinessAnalystAgent = {
      identity: { handle: 'software.product.business-analyst', agentId: randomUUID(), roleKey: 'business-analyst' },
      analyze: () => ({
        schema: 'aeos.requirements-analysis/v1',
        request_summary: 'Make sum() return the arithmetic sum.',
        scope: 'src/sum.mjs only.',
        requirements: [{ id: 'REQ-1', statement: 'sum(a, b) returns a + b.', priority: 'must', source: 'requester' }],
        acceptance_criteria: [
          { id: 'AC-1', statement: 'sum(2, 3) equals 5.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'node --test test/sum.test.mjs exits 0' } },
        ],
        assumptions: [],
        constraints: [],
        out_of_scope: [],
        open_questions: [],
      }),
    };
    const architect: SolutionArchitectAgent = {
      identity: { handle: 'software.architecture.solution-architect', agentId: randomUUID(), roleKey: 'solution-architect' },
      design: () => ({
        summary: 'Replace subtraction with addition in src/sum.mjs.',
        targets: [{ kind: 'file', ref: 'src/sum.mjs' }],
        constraints: [],
        invariantsAtRisk: [],
        engineerVerificationCommands: [['node', '--test', 'test/sum.test.mjs']],
        qaVerificationCommands: [{ acIds: ['AC-1'], command: ['node', '--test', 'test/sum.test.mjs'], description: 'sum test' }],
        regressionSuiteCommands: [['node', '--test', 'test/shape.test.mjs']],
      }),
    };
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      execute: ({ workspaceDir }) => {
        writeFileSync(join(workspaceDir, 'src/sum.mjs'), 'export const sum = (a, b) => a + b;\n');
        return Promise.resolve({
          status: 'completed',
          verifiedSummary: 'Changed subtraction to addition.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 1,
          commitMessage: 'Fix sum',
        });
      },
    };
    const slice = await runSoftwareCompanyVerticalSlice({
      scope: {
        enterpriseId: randomUUID(), companyId: randomUUID(), companyKey: 'software', projectKey: 'sums',
        workOrderId: randomUUID(), repositoryRef: 'github.com/aeos-test/sums', repoDir: repo.dir,
      },
      dataOrigin: 'production',
      governingRisk: 'low',
      problemStatement: 'sum() subtracts instead of adding.',
      standardsLockDigest: 'sha256:' + '4'.repeat(64),
      businessAnalyst: ba,
      solutionArchitect: architect,
      engineer: { identity: { handle: 'software.engineering.backend-engineer', agentId: randomUUID(), roleKey: 'backend-engineer' }, adapter },
      qa: { identity: { handle: 'software.quality.qa-engineer', agentId: randomUUID(), roleKey: 'qa-engineer' } },
      commandSandbox: sandbox,
      clock,
    });

    expect(slice.engineerRun.commandResults[0]).toMatchObject({ passed: true, isolation: { mode: 'container', access: 'read_write', network: 'none' } });
    for (const comparison of slice.regressionReport.comparisons) {
      expect(comparison.baseRun.isolation).toMatchObject({ mode: 'container', access: 'read_only' });
      expect(comparison.headRun.isolation).toMatchObject({ mode: 'container', access: 'read_only' });
    }
    expect(slice.regressionReport.comparisons).toHaveLength(1);
    expect(slice.verificationReport.verdict).toBe('accepted');
    expect(slice.engineerRun.metadata.enforcement?.commands).toMatchObject({ isolation: 'container', workspace_mount: 'read_write', image_digest: sandbox.imageDigest });
    expect(slice.qaMetadata.enforcement?.commands).toMatchObject({ isolation: 'container', workspace_mount: 'read_only', image_digest: sandbox.imageDigest });
    expect(slice.qaMetadata.environment.container_image_digest).toBe(sandbox.imageDigest);
    expect(validateExecutionMetadata(slice.engineerRun.metadata)).toEqual([]);
    expect(validateExecutionMetadata(slice.qaMetadata)).toEqual([]);
    expect(validateExperienceEpisode(slice.episode)).toEqual([]);
    expect(checkEpisode(slice.episode, slice.episodeContext)).toEqual([]);
  }, 120_000);

  // ADR-0031: the single-file patch reversal that supports a downstream effect runs through the same container sandbox.
  it('isolates a downstream regression by reverting one changed file, with every check in a container', async () => {
    const repo = createTempGitRepo({
      'package.json': JSON.stringify({ name: 'ledger', type: 'module' }),
      'src/money.mjs': 'export function formatAmount(cents) {\n  return `$${(cents / 100).toFixed(2)}`;\n}\n',
      'src/invoice.mjs': "import { formatAmount } from './money.mjs';\nexport const invoiceTotal = (lines) => formatAmount(lines.reduce((s, l) => s + l.cents, 0));\n",
      'src/report.mjs': "import { invoiceTotal } from './invoice.mjs';\nexport function dailyRevenueCents(invoices) {\n  return invoices.reduce((sum, lines) => {\n    const m = /^\\$(\\d+)\\.(\\d{2})$/.exec(invoiceTotal(lines));\n    if (!m) throw new TypeError('unreadable total');\n    return sum + Number(m[1]) * 100 + Number(m[2]);\n  }, 0);\n}\n",
      'test/money.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { formatAmount } from '../src/money.mjs';\ntest('cents', () => assert.equal(formatAmount(1230), '$12.30'));\n",
      'test/report.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { dailyRevenueCents } from '../src/report.mjs';\ntest('revenue', () => assert.equal(dailyRevenueCents([[{ cents: 123456 }]]), 123456));\n",
    });
    repos.push(repo);
    const clock = createAdvancingClock('2026-12-01T10:00:00Z', 3);
    const moneyCheck = ['node', '--test', 'test/money.test.mjs'];
    const reportCheck = ['node', '--test', 'test/report.test.mjs'];
    const ba: BusinessAnalystAgent = {
      identity: { handle: 'software.product.business-analyst', agentId: randomUUID(), roleKey: 'business-analyst' },
      analyze: () => ({
        schema: 'aeos.requirements-analysis/v1', request_summary: 'Group thousands in formatAmount.', scope: 'src/money.mjs.',
        requirements: [{ id: 'REQ-1', statement: 'formatAmount groups thousands.', priority: 'must', source: 'requester' }],
        acceptance_criteria: [
          { id: 'AC-1', statement: 'money test passes.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'money test exits 0' } },
          { id: 'AC-2', statement: 'report test passes.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'report test exits 0' } },
        ],
        assumptions: [], constraints: [], out_of_scope: [], open_questions: [],
      }),
    };
    const architect: SolutionArchitectAgent = {
      identity: { handle: 'software.architecture.solution-architect', agentId: randomUUID(), roleKey: 'solution-architect' },
      design: () => ({
        summary: 'Group thousands.', targets: [{ kind: 'file', ref: 'src/money.mjs' }], constraints: [], invariantsAtRisk: [],
        engineerVerificationCommands: [moneyCheck],
        qaVerificationCommands: [
          { acIds: ['AC-1'], command: moneyCheck, description: 'money' },
          { acIds: ['AC-2'], command: reportCheck, description: 'report' },
        ],
      }),
    };
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      execute: ({ workspaceDir }) => {
        writeFileSync(join(workspaceDir, 'src/money.mjs'), "export function formatAmount(cents) {\n  const [w, f] = (cents / 100).toFixed(2).split('.');\n  return `$${w.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',')}.${f}`;\n}\n");
        return Promise.resolve({
          status: 'completed', verifiedSummary: 'Grouped thousands.', decisions: [], unresolvedQuestions: [], failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true }, toolCalls: 1, commitMessage: 'Group thousands',
        });
      },
    };
    const slice = await runSoftwareCompanyVerticalSlice({
      scope: { enterpriseId: randomUUID(), companyId: randomUUID(), companyKey: 'software', projectKey: 'ledger', workOrderId: randomUUID(), repositoryRef: 'github.com/aeos-test/ledger', repoDir: repo.dir },
      dataOrigin: 'production',
      governingRisk: 'low',
      problemStatement: 'Group thousands in formatAmount.',
      standardsLockDigest: 'sha256:' + '4'.repeat(64),
      businessAnalyst: ba,
      solutionArchitect: architect,
      engineer: { identity: { handle: 'software.engineering.backend-engineer', agentId: randomUUID(), roleKey: 'backend-engineer' }, adapter },
      qa: { identity: { handle: 'software.quality.qa-engineer', agentId: randomUUID(), roleKey: 'qa-engineer' } },
      commandSandbox: sandbox,
      clock,
    });

    expect(slice.regressionReport.regressionsDetected).toBe(1);
    for (const comparison of slice.regressionReport.comparisons) expect(comparison.headRun.isolation).toMatchObject({ mode: 'container', access: 'read_only' });
    const effect = slice.episode.consequence_chains?.[0]?.links.find((link) => link.kind === 'effect' && link.to === 'src/report.mjs');
    expect(effect).toMatchObject({ effect: 'regressed', consequence: 'indirect', epistemic_status: 'experimentally_supported' });
    const reversal = slice.episode.evidence.find((item) => item.kind === 'patch_reversal');
    expect(reversal?.paired_runs?.map((run) => run.exit_code === 0)).toEqual([false, true]);
    expect(validateExperienceEpisode(slice.episode)).toEqual([]);
    expect(checkEpisode(slice.episode, slice.episodeContext)).toEqual([]);
  }, 180_000);
});
