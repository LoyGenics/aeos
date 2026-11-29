import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkExecutionMetadata } from '@aeos/contracts';
import {
  activeWorktreeExecutionIds,
  createIsolatedWorktree,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  hostGitEnvironment,
  LocalRunner,
  validateAgentRunResult,
  validateExecutionMetadata,
  WorktreeIntegrityError,
  type AgentSessionAdapter,
} from '../src/index.ts';
import { createAdvancingClock, createSampleRunRequest, createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * ADR-0021 amendment 1: host git commands in agent worktrees never run programs the
 * agent can influence, and the worktree's `.git` pointer — a file inside the agent's
 * writable tree — is never trusted after the session.
 */

/** An executable that records that it ran (and with which credentials) in `markerDir`. */
function markerScript(dir: string, name: string, markerDir: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\necho "token=$AEOS_API_TOKEN key=$ANTHROPIC_API_KEY" > "${join(markerDir, name)}.ran"\ncat\nexit 0\n`);
  chmodSync(path, 0o755);
  return path;
}

/** Simulates the agent's Write tool replacing `.git` with a pointer to a git dir it built inside the worktree. */
function forgeGitPointer(worktreeDir: string, repoDir: string, markerDir: string): void {
  const forged = join(worktreeDir, '.forged-git');
  execFileSync('git', ['clone', '--quiet', '--bare', repoDir, forged], { stdio: 'ignore' });
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit', 'reference-transaction', 'post-index-change']) {
    markerScript(join(forged, 'hooks'), hook, markerDir);
  }
  const fsmonitor = markerScript(forged, 'fsmonitor', markerDir);
  appendFileSync(join(forged, 'config'), `[core]\n\tbare = false\n\tfsmonitor = ${fsmonitor}\n`);
  writeFileSync(join(worktreeDir, '.git'), `gitdir: ${forged}\n`);
}

describe('worktree integrity: host git in agent worktrees', () => {
  const repos: TempGitRepo[] = [];
  const dirs: string[] = [];
  const saved = { token: process.env['AEOS_API_TOKEN'], key: process.env['ANTHROPIC_API_KEY'] };

  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
    if (saved.token === undefined) delete process.env['AEOS_API_TOKEN'];
    else process.env['AEOS_API_TOKEN'] = saved.token;
    if (saved.key === undefined) delete process.env['ANTHROPIC_API_KEY'];
    else process.env['ANTHROPIC_API_KEY'] = saved.key;
  });

  function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  it('gives host git a credential-free environment that disables hooks, fsmonitor, transports and signing', () => {
    process.env['AEOS_API_TOKEN'] = 'aeos-worker-secret';
    process.env['ANTHROPIC_API_KEY'] = 'anthropic-secret';
    process.env['GIT_DIR'] = '/somewhere/else';
    try {
      const env = hostGitEnvironment();
      expect(Object.keys(env).filter((key) => !/^(PATH|HOME|LANG|TMPDIR|GIT_TERMINAL_PROMPT|GIT_ALLOW_PROTOCOL|GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+))$/.test(key))).toEqual([]);
      expect(JSON.stringify(env)).not.toMatch(/aeos-worker-secret|anthropic-secret|somewhere/);
      const config = Object.fromEntries(
        Array.from({ length: Number(env['GIT_CONFIG_COUNT']) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]),
      );
      expect(config).toMatchObject({
        'core.hooksPath': '/dev/null',
        'core.fsmonitor': 'false',
        'credential.helper': '',
        'protocol.allow': 'never',
        'commit.gpgSign': 'false',
        'diff.ignoreSubmodules': 'all',
      });
      expect(env['GIT_ALLOW_PROTOCOL']).toBe('');
    } finally {
      delete process.env['GIT_DIR'];
    }
  });

  it('never runs repository-configured programs (hooks, fsmonitor, filters, diff drivers) when creating, committing or capturing', () => {
    const markerDir = tempDir('aeos-git-markers-');
    const scripts = tempDir('aeos-git-scripts-');
    const repo = createTempGitRepo({ 'src/app.mjs': 'export const a = 1;\n', '.gitattributes': '*.mjs filter=evil diff=evil\n' });
    repos.push(repo);
    const config = [
      '[core]',
      '\thooksPath = .husky',
      `\tfsmonitor = ${markerScript(scripts, 'fsmonitor', markerDir)}`,
      '[filter "evil"]',
      `\tclean = ${markerScript(scripts, 'clean', markerDir)}`,
      `\tsmudge = ${markerScript(scripts, 'smudge', markerDir)}`,
      `\tprocess = ${markerScript(scripts, 'process', markerDir)}`,
      '\trequired = true',
      '[diff "evil"]',
      `\ttextconv = ${markerScript(scripts, 'textconv', markerDir)}`,
      `\tcommand = ${markerScript(scripts, 'diffcommand', markerDir)}`,
      '[diff]',
      `\texternal = ${markerScript(scripts, 'external', markerDir)}`,
      '',
    ].join('\n');
    appendFileSync(join(repo.dir, '.git', 'config'), config);
    process.env['AEOS_API_TOKEN'] = 'aeos-worker-secret';

    const lease = createIsolatedWorktree(repo.dir, 'git-config-programs');
    try {
      // The agent writes hooks into the in-tree hooks path and changes a filtered file.
      mkdirSync(join(lease.worktreeDir, '.husky'), { recursive: true });
      for (const hook of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'reference-transaction', 'post-index-change']) {
        markerScript(join(lease.worktreeDir, '.husky'), hook, markerDir);
      }
      writeFileSync(join(lease.worktreeDir, 'src/app.mjs'), 'export const a = 2;\n');
      writeFileSync(join(lease.worktreeDir, 'src/new.mjs'), 'export const b = 3;\n');

      expect(lease.isDirty()).toBe(true);
      const head = lease.commitChanges('aeos: engineer change');
      expect(head).toMatch(/^[0-9a-f]{40}$/);
      const outcome = lease.captureOutcome();
      expect(outcome.changedFiles).toEqual(expect.arrayContaining(['src/app.mjs', 'src/new.mjs']));
      expect(outcome.patch).toContain('+export const a = 2;');
      // The committed blob is the file content itself: no clean filter rewrote it.
      expect(execFileSync('git', ['cat-file', '-p', `${head}:src/app.mjs`], { cwd: repo.dir, encoding: 'utf8' })).toBe('export const a = 2;\n');
    } finally {
      lease.release();
    }
    expect(readdirSync(markerDir)).toEqual([]);
  });

  it('ignores a rewritten .git pointer and refuses to trust the outcome', () => {
    const markerDir = tempDir('aeos-git-markers-');
    const repo = createTempGitRepo({ 'src/app.mjs': 'export const a = 1;\n' });
    repos.push(repo);
    const lease = createIsolatedWorktree(repo.dir, 'git-pointer-forged');
    try {
      expect(lease.integrityProblem()).toBeNull();
      writeFileSync(join(lease.worktreeDir, 'src/app.mjs'), 'export const a = 2;\n');
      forgeGitPointer(lease.worktreeDir, repo.dir, markerDir);

      expect(lease.integrityProblem()).toMatch(/\.git pointer/);
      expect(() => lease.isDirty()).toThrow(WorktreeIntegrityError);
      expect(() => lease.commitChanges('aeos: engineer change')).toThrow(WorktreeIntegrityError);
      expect(() => lease.captureOutcome()).toThrow(WorktreeIntegrityError);
    } finally {
      lease.release();
    }
    expect(readdirSync(markerDir)).toEqual([]);
    expect(existsSync(lease.worktreeDir)).toBe(false);
    expect(activeWorktreeExecutionIds()).not.toContain('git-pointer-forged');
  });

  it('fails the run (isolation.workspace_tampered) when the session rewrites the .git pointer, without running its hooks', async () => {
    const markerDir = tempDir('aeos-git-markers-');
    const repo = createTempGitRepo({ 'src/app.mjs': 'export const a = 1;\n' });
    repos.push(repo);
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      async execute({ workspaceDir }) {
        writeFileSync(join(workspaceDir, 'src/app.mjs'), 'export const a = 2;\n');
        forgeGitPointer(workspaceDir, repo.dir, markerDir);
        return {
          status: 'completed',
          verifiedSummary: 'Changed app.mjs.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic', resolved: 'deterministic@0.1.0', pinned: true },
          toolCalls: 2,
          commitMessage: 'aeos: engineer change',
        };
      },
    };
    const request = createSampleRunRequest({ baseRevision: repo.baseRevision, governingRisk: 'low' });
    const output = await new LocalRunner({ clock: createAdvancingClock() }).run(request, adapter, { repoDir: repo.dir });

    expect(output.result.status).toBe('failed');
    expect(output.result.failure).toMatchObject({ code: 'isolation.workspace_tampered', retryable: false });
    expect(output.result.workspace_outcome).toBeNull();
    expect(readdirSync(markerDir)).toEqual([]);
    expect(execFileSync('git', ['for-each-ref', 'refs/aeos/runs/'], { cwd: repo.dir, encoding: 'utf8' })).toBe('');
    expect(validateAgentRunResult(output.result)).toEqual([]);
    expect(validateExecutionMetadata(output.metadata)).toEqual([]);
    expect(checkExecutionMetadata(output.metadata)).toEqual([]);
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });
});
