import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostCommandSandbox, runPatchReversals } from '../src/index.ts';
import { createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * QA3 (independent AI review of the v5 branch at fe71faf, ADR-0031 §4 "controlled patch
 * reversal"). `runPatchReversals` restores one changed file at a time with
 * `writeFileSync(join(lease.worktreeDir, file), baseContent)` in a checkout of the
 * engineer's revision. The changed-file list comes from `git diff --name-only base`
 * (WorktreeLease.captureOutcome), so it contains paths the engineer *deleted*. When the
 * engineer replaced a directory with a symbolic link to a host directory, the write goes
 * through that link: the runner process (not the command sandbox) writes base-revision
 * files outside every worktree. Nothing is committed (the symlink itself is unchanged), so
 * `commitChanges` returns null and the write is never reported.
 */

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

describe('QA3 patch reversal stays inside its scratch worktree', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('QA3-X1 never writes through a directory the engineer replaced with a symlink to a host path', async () => {
    const repo: TempGitRepo = createTempGitRepo({
      'src/money.mjs': 'export function formatAmount(cents) { return `$${(cents / 100).toFixed(2)}`; }\n',
      'test/money.test.mjs': "import { formatAmount } from '../src/money.mjs';\nif (formatAmount(1230) !== '$12.30') process.exit(1);\n",
    });
    cleanups.push(repo.cleanup);
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-qa3-host-dir-')));
    cleanups.push(() => rmSync(outside, { recursive: true, force: true }));

    // The engineer's revision: src/ becomes a symlink to a directory outside the repository (the check now fails).
    git(repo.dir, ['rm', '-r', '-q', 'src']);
    symlinkSync(outside, join(repo.dir, 'src'));
    git(repo.dir, ['add', '-A']);
    git(repo.dir, ['commit', '-q', '-m', 'engineer change']);
    const headRevision = git(repo.dir, ['rev-parse', 'HEAD']).trim();
    // What captureOutcome records as changedFiles: the added link and the deleted file under it.
    const changedFiles = git(repo.dir, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', repo.baseRevision, headRevision])
      .split('\n')
      .filter((line) => line.length > 0)
      .sort();
    expect(changedFiles).toEqual(['src', 'src/money.mjs']);

    await runPatchReversals({
      repoDir: repo.dir,
      baseRevision: repo.baseRevision,
      headRevision,
      files: changedFiles,
      checks: [{ argv: ['node', 'test/money.test.mjs'] }],
      sandbox: new HostCommandSandbox({ reason: 'QA3 patch reversal containment test' }),
    });

    expect(readdirSync(outside), 'patch reversal wrote base-revision files into a host directory outside every worktree').toEqual([]);
    expect(existsSync(join(outside, 'money.mjs'))).toBe(false);
  });
});
