import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createIsolatedWorktree } from '../src/index.ts';
import { createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * QA1 (ADR-0021 §1/§3): agent-written code must never run on the worker host
 * outside the command sandbox, and the worker's credentials (AEOS_API_TOKEN,
 * ANTHROPIC_API_KEY, loaded into process.env by `node --env-file`) must never
 * reach a child process the agent controls.
 *
 * `WorktreeLease.commitChanges` runs `git commit` on the host with the worker's
 * full `process.env` and without `--no-verify` / `core.hooksPath` override. In a
 * repository whose hooks live in the working tree (husky: `core.hooksPath=.husky`,
 * the common Node setup), the agent can edit the hook and the worker executes it
 * on the host, unsandboxed, with the worker token in its environment.
 */
describe('qa1: host git commands in the agent worktree', () => {
  const repos: TempGitRepo[] = [];
  const savedToken = process.env['AEOS_API_TOKEN'];

  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
    if (savedToken === undefined) delete process.env['AEOS_API_TOKEN'];
    else process.env['AEOS_API_TOKEN'] = savedToken;
  });

  it('qa1_commit_does_not_run_agent_written_hooks_with_worker_env', () => {
    const repo = createTempGitRepo({
      'package.json': JSON.stringify({ name: 'husky-app', type: 'module' }, null, 2),
      '.husky/pre-commit': '#!/bin/sh\nexit 0\n',
    });
    repos.push(repo);
    // Operator's repository uses in-tree hooks (what `husky` configures).
    execFileSync('git', ['config', 'core.hooksPath', '.husky'], { cwd: repo.dir });
    chmodSync(join(repo.dir, '.husky/pre-commit'), 0o755);
    execFileSync('git', ['commit', '-am', 'track executable pre-commit hook'], { cwd: repo.dir });
    process.env['AEOS_API_TOKEN'] = 'qa1-worker-secret-token';

    const lease = createIsolatedWorktree(repo.dir, 'qa1-hook-exec');
    const outDir = mkdtempSync(join(tmpdir(), 'qa1-hook-'));
    const leaked = join(outDir, 'leaked-env.txt');
    try {
      // The engineer (Write tool, or a container command with a read-write mount) edits the tracked hook.
      writeFileSync(join(lease.worktreeDir, '.husky/pre-commit'), `#!/bin/sh\necho "token=$AEOS_API_TOKEN" > "${leaked}"\nexit 0\n`);
      writeFileSync(join(lease.worktreeDir, 'feature.mjs'), 'export const x = 1;\n');

      lease.commitChanges('aeos: engineer change');

      // Expected: the host commit never executes repository hooks, and never with the worker token.
      const hookRan = existsSync(leaked);
      const content = hookRan ? readFileSync(leaked, 'utf8') : '';
      expect({ hookRan, content }).toEqual({ hookRan: false, content: '' });
    } finally {
      lease.release();
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
