import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostCommandSandbox, runPatchReversals } from '../src/index.ts';
import { createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * QA4-RT (independent AI code review of the v1.0 release candidate, not a human review):
 * controlled patch reversal (packages/execution/src/consequence.ts, QA3-X1 fix with
 * `containedWritePath`).
 *
 * QA4-RT-3. When the engineer's change replaced a regular file with a directory of the same
 * name (`tool` -> `tool/main.mjs`), `git diff --name-only` lists the deleted file `tool`. Its
 * base content is a regular file, so the reversal restores it in a checkout of the changed
 * revision, where `tool` is a directory: `rmSync(target, { force: true })` throws
 * ERR_FS_EISDIR (before the QA3 fix `writeFileSync` threw EISDIR). Nothing catches it:
 * `runPatchReversals` rejects, and `runSoftwareCompanyVerticalSlice` (pipeline.ts, stage 5
 * after QA) rejects with it, so a completed engineer run and its QA verdict end as a failed
 * slice with no episode.
 */

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

describe('QA4-RT patch reversal', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('QA4-RT-3 survives a change that replaced a file with a directory of the same name', async () => {
    const repo: TempGitRepo = createTempGitRepo({
      tool: 'export const version = 1;\n',
      'check.mjs': "import { existsSync } from 'node:fs';\nprocess.exit(existsSync('tool/main.mjs') ? 1 : 0);\n",
    });
    cleanups.push(repo.cleanup);
    // The engineer's revision: the file `tool` becomes a directory `tool/` (the check now fails: a regression).
    rmSync(join(repo.dir, 'tool'));
    mkdirSync(join(repo.dir, 'tool'));
    writeFileSync(join(repo.dir, 'tool', 'main.mjs'), 'export const version = 2;\n');
    git(repo.dir, ['add', '-A']);
    git(repo.dir, ['commit', '-q', '-m', 'engineer change']);
    const headRevision = git(repo.dir, ['rev-parse', 'HEAD']).trim();
    const changedFiles = git(repo.dir, ['diff', '--no-ext-diff', '--no-textconv', '--name-only', repo.baseRevision, headRevision])
      .split('\n')
      .filter((line) => line.length > 0)
      .sort();
    expect(changedFiles).toEqual(['tool', 'tool/main.mjs']);

    const outcome = await runPatchReversals({
      repoDir: repo.dir,
      baseRevision: repo.baseRevision,
      headRevision,
      files: changedFiles,
      checks: [{ argv: ['node', 'check.mjs'] }],
      sandbox: new HostCommandSandbox({ reason: 'QA4-RT patch reversal robustness test' }),
    }).then(
      (runs) => ({ runs, error: null as string | null }),
      (error: unknown) => ({ runs: [], error: error instanceof Error ? `${(error as { code?: string }).code ?? error.name}: ${error.message}` : String(error) }),
    );
    expect(outcome.error, 'runPatchReversals rejected; the slice that called it fails after a completed engineer run').toBeNull();
  });
});
