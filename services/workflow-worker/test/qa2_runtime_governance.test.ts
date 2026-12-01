import { execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { createActivities } from '../src/activities.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput, SUPERVISED_HOST_ISOLATION } from './helpers.ts';

/**
 * QA2 (independent AI review of ADR-0030) through the real worker activities.
 */

// An engineer session that fixes the bug and, like many coding agents, commits its own work with `git add -A`.
const COMMITTING_SESSION = String.raw`
const { writeFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const out = (e) => process.stdout.write(JSON.stringify(e) + '\n');
out({ type: 'system', subtype: 'init', session_id: 'sess', model: 'claude-test-model' });
const target = join(process.cwd(), 'src/math.mjs');
out({ type: 'assistant', message: { model: 'claude-test-model', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: target } }] } });
writeFileSync(target, 'export const add = (a, b) => a + b;\n');
const git = (args) => execFileSync('git', ['-c', 'user.name=agent', '-c', 'user.email=agent@aeos.local', '-c', 'commit.gpgSign=false', ...args], { cwd: process.cwd(), stdio: 'pipe' });
git(['add', '-A']);
git(['commit', '--no-verify', '-q', '-m', 'Fix add']);
out({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: 'sess', result: 'Fixed add.', total_cost_usd: 0.002,
  usage: { input_tokens: 100, cache_creation_input_tokens: 10, cache_read_input_tokens: 50, output_tokens: 20 } });
`;

describe('QA2 runtime governance through the worker activities', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('QA2-R1d never puts the runner-compiled standards files into the revision under review', async () => {
    const repo = createRepo();
    const claude = fakeClaude();
    const scriptDir = mkdtempSync(join(tmpdir(), 'aeos-qa2-session-'));
    const script = join(scriptDir, 'session.cjs');
    writeFileSync(script, COMMITTING_SESSION);
    cleanups.push(repo.cleanup, claude.cleanup, () => rmSync(scriptDir, { recursive: true, force: true }));
    // Planning and prediction calls use the shared fake CLI; the engineer session commits its work.
    const spawnFn = (command: string, args: ReadonlyArray<string>, options: SpawnOptions) =>
      args.includes('--json-schema') ? claude.spawnFn(command, args, options) : spawn(process.execPath, [script, ...args], options);
    const api = fakeCoreApi();
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' }, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST_ISOLATION,
      spawnFn,
    });
    const env = new MockActivityEnvironment();
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    if (outcome.kind === 'clarification_required') throw new Error('the fixture analyst asks no blocking question');
    expect(outcome.engineer.result.status).toBe('completed');
    const workspace = outcome.engineer.result.workspace_outcome;
    const head = workspace?.head_revision as string;
    const pinnedPaths = outcome.engineer.metadata.harness.standards_pin?.files.map((f) => f.path) ?? [];
    expect(pinnedPaths.length).toBeGreaterThan(0);
    // The revision a reviewer accepts (and that is merged) versus the files and patch the run reports.
    const revisionChanges = execFileSync('git', ['diff', '--name-only', prepared.baseRevision, head], { cwd: repo.dir, encoding: 'utf8' }).split('\n').filter(Boolean).sort();
    expect({ changedFiles: workspace?.changed_files, revisionChanges }).toEqual({
      changedFiles: ['src/math.mjs'],
      revisionChanges: ['src/math.mjs'],
    });
    // Independent QA (and the before/after regression check) ran on that final revision.
    expect(outcome.kind === 'completed' ? outcome.qaMetadata.repository.revision : outcome.kind).toBe(head);
    // The agent's own commit (author and message) is kept; only the pinned files were taken out of it.
    expect(execFileSync('git', ['log', '-1', '--format=%an|%s', head], { cwd: repo.dir, encoding: 'utf8' }).trim()).toBe('agent|Fix add');
  }, 60_000);

  it('drops correlation ids that could split or smuggle a header (correctly refused)', async () => {
    const seen: Array<Record<string, string>> = [];
    for (const value of ['wf-1\r\nX-Injected: 1', 'wf-1\n', 'wf-1\r', 'wfé-1', 'wf 1', '-leading-dash', 'a'.repeat(201), '']) {
      const client = new CoreApiClient({
        baseUrl: 'http://core-api.test',
        token: 'aeos_test',
        correlationId: () => value,
        fetchFn: async (_url, init) => {
          seen.push({ ...(init.headers as Record<string, string>) });
          return new Response(JSON.stringify({ data: { id: 'e', key: 'acme', name: 'Acme' } }), { status: 200 });
        },
      });
      await client.getEnterprise();
    }
    expect(seen.filter((headers) => 'X-Correlation-Id' in headers)).toEqual([]);
  });
});
