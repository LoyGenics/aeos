import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  activeWorktreeExecutionIds,
  createIsolatedWorktree,
  revisionRefFor,
} from '../src/index.ts';
import { createTempGitRepo, type TempGitRepo } from './helpers.ts';

describe('Isolated Git Worktree Manager (WorktreeLease)', () => {
  const repos: TempGitRepo[] = [];

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.cleanup();
    }
  });

  it('creates an isolated detached worktree, captures patch digest/files/head revision, and cleans up on release', () => {
    const repo = createTempGitRepo({
      'package.json': JSON.stringify({ name: 'sample-app', type: 'module' }, null, 2),
      'src/math.mjs': 'export function add(a, b) {\n  return a - b;\n}\n',
    });
    repos.push(repo);

    const executionId = 'exec-worktree-01';
    const lease = createIsolatedWorktree(repo.dir, executionId, repo.baseRevision);
    let commitSha: string | null;

    try {
      expect(lease.concurrentWriters).toBe(false);
      expect(lease.baseRevision).toBe(repo.baseRevision);
      expect(lease.worktreeDir).not.toBe(repo.dir);
      expect(existsSync(join(lease.worktreeDir, 'src/math.mjs'))).toBe(true);
      expect(activeWorktreeExecutionIds()).toContain(executionId);

      // Enforces single writer per execution id
      expect(() => createIsolatedWorktree(repo.dir, executionId, repo.baseRevision)).toThrow(
        /Concurrent worktree lease rejected/,
      );

      // Modify tracked file and add a new untracked file inside isolated worktree
      writeFileSync(
        join(lease.worktreeDir, 'src/math.mjs'),
        'export function add(a, b) {\n  return a + b;\n}\n',
        'utf8',
      );
      writeFileSync(
        join(lease.worktreeDir, 'src/extra.mjs'),
        'export const VERSION = 1;\n',
        'utf8',
      );

      // Main repository working tree remains untouched
      expect(readFileSync(join(repo.dir, 'src/math.mjs'), 'utf8')).toContain('return a - b;');
      expect(existsSync(join(repo.dir, 'src/extra.mjs'))).toBe(false);

      // Uncommitted outcome captures both modified tracked and untracked files
      const dirtyOutcome = lease.captureOutcome();
      expect(dirtyOutcome.dirty).toBe(true);
      expect(dirtyOutcome.changedFiles).toEqual(['src/extra.mjs', 'src/math.mjs']);
      expect(dirtyOutcome.patchDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(dirtyOutcome.headRevision).toBe(repo.baseRevision);
      expect(dirtyOutcome.commits).toEqual([]);
      expect(dirtyOutcome.revisionRef).toBeNull();

      // Commit inside detached worktree creates a real distinct commit revision
      commitSha = lease.commitChanges('Fix add function and add extra module');
      expect(commitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(commitSha).not.toBe(repo.baseRevision);

      const committedOutcome = lease.captureOutcome();
      expect(committedOutcome.dirty).toBe(false);
      expect(committedOutcome.headRevision).toBe(commitSha);
      expect(committedOutcome.commits).toEqual([commitSha]);
      expect(committedOutcome.changedFiles).toEqual(['src/extra.mjs', 'src/math.mjs']);
      expect(committedOutcome.patchDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(committedOutcome.patch).toContain('+  return a + b;');
      expect(committedOutcome.revisionRef).toBe(`refs/aeos/runs/${executionId}`);
    } finally {
      lease.release();
    }

    // The revision stays reachable from the shared repository after the worktree is gone.
    const pinned = execFileSync('git', ['rev-parse', '--verify', `refs/aeos/runs/${executionId}^{commit}`], {
      cwd: repo.dir,
      encoding: 'utf8',
    }).trim();
    expect(pinned).toBe(commitSha);

    // Release is idempotent, removes worktree dir, and prunes git worktree metadata
    lease.release();
    expect(lease.released).toBe(true);
    expect(existsSync(lease.worktreeDir)).toBe(false);
    expect(activeWorktreeExecutionIds()).not.toContain(executionId);

    const worktreeList = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: repo.dir,
      encoding: 'utf8',
    });
    expect(worktreeList).not.toContain(lease.worktreeDir);
  });

  it('names revision refs only for execution ids that are safe ref components', () => {
    expect(revisionRefFor('3cb854b9-cba3-44e0-8bda-3784d3acb472')).toBe('refs/aeos/runs/3cb854b9-cba3-44e0-8bda-3784d3acb472');
    for (const unsafe of ['', '-x', '../main', 'a b', 'a..b', 'a/b', 'a.lock', '.hidden']) {
      expect(revisionRefFor(unsafe)).toBeNull();
    }
  });

  it('optionally compiles and pins .aeos/standards.lock.json via @aeos/standards without polluting agent diff', () => {
    const repo = createTempGitRepo({
      'package.json': JSON.stringify(
        { name: 'ts-service', devDependencies: { typescript: '6.0.3' } },
        null,
        2,
      ),
      'src/index.ts': 'export const ok = true;\n',
    });
    repos.push(repo);

    const lease = createIsolatedWorktree(repo.dir, 'exec-pin-standards', repo.baseRevision, {
      pinStandards: { riskLevel: 'medium', role: null },
    });

    try {
      expect(lease.standardsLockPath).not.toBeNull();
      expect(lease.standardsLockDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(existsSync(lease.standardsLockPath as string)).toBe(true);

      const lockContent = JSON.parse(readFileSync(lease.standardsLockPath as string, 'utf8')) as {
        schema: string;
      };
      expect(lockContent.schema).toBe('aeos.standards-lock/v1');

      // Runner-compiled standards do not mark agent diff dirty when unmodified
      expect(lease.isDirty()).toBe(false);
      expect(lease.captureOutcome().changedFiles).toEqual([]);
    } finally {
      lease.release();
    }
  });
});
