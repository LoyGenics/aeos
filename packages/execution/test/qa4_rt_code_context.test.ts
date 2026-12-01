import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCodeContext, isSecretLikePath, type CodeContextBudget } from '../src/index.ts';
import { createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * QA4-RT (independent AI code review of the v1.0 release candidate, not a human review):
 * adversarial tests of the engineer code context (packages/execution/src/codeContext.ts,
 * ADR-0033 §1). Each test states the defect it demonstrates; a failing assertion is the
 * evidence.
 *
 * Secret-shaped values are assembled at run time so the repository secret scan sees no
 * credential-shaped literal.
 */

const BUDGET: CodeContextBudget = { maxTotalTokens: 20_000, maxSliceTokens: 4_000, maxSlices: 16 };

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
}

/** A Rails master key: 32 hex characters, no prefix any redaction pattern knows. */
const MASTER_KEY = Array.from({ length: 32 }, (_, i) => '0123456789abcdef'[(i * 7 + 3) % 16]).join('');
const DB_PASSWORD = ['hunter', '2', 'Very', 'Secret'].join('');

describe('QA4-RT code context', () => {
  const repos: TempGitRepo[] = [];
  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
  });

  function repoWith(files: Record<string, string>): { repo: TempGitRepo; head: string } {
    const repo = createTempGitRepo(files);
    repos.push(repo);
    return { repo, head: git(repo.dir, ['rev-parse', 'HEAD']).trim() };
  }

  /**
   * QA4-RT-1. `gitReader.entry` walks the parents of a path that is not in the tree to find a
   * symlink or gitlink, but returns *any* non-directory parent, a regular file included. So
   * `<file>/<anything>` resolves to `<file>`'s blob. `isSecretLikePath` only ever saw the
   * requested path, whose last segment is harmless: every basename rule (`.env*`, `*.key`,
   * `*.pem`, `id_rsa`, `master.key`, `.npmrc`, `secrets.yml` ...) is bypassed by appending
   * one segment, and the secret file is placed in the engineer prompt.
   */
  it('QA4-RT-1 refuses a secret-like file even when the plan names a path below it', () => {
    const { repo, head } = repoWith({
      'config/master.key': `${MASTER_KEY}\n`,
      '.env': `DB_PASS=${DB_PASSWORD}\n`,
      'src/app.ts': 'export const app = 1;\n',
    });
    // The direct names are refused (what the ADR-0033 tests cover).
    expect(isSecretLikePath('config/master.key')).toBe(true);
    expect(isSecretLikePath('.env')).toBe(true);

    const supplied = buildCodeContext({
      worktreeDir: repo.dir,
      baseRevision: head,
      budget: BUDGET,
      targets: [
        { ref: 'config/master.key/x', source: 'architect_plan' },
        { ref: '.env/settings', source: 'impact_prediction' },
        { ref: 'src/app.ts', source: 'architect_plan' },
      ],
    });
    expect(supplied).not.toBeNull();
    expect(supplied?.text, 'the Rails master key reached the engineer prompt').not.toContain(MASTER_KEY);
    expect(supplied?.text, 'the .env value reached the engineer prompt').not.toContain(DB_PASSWORD);
    const delivered = supplied?.record.slices.map((s) => s.path) ?? [];
    expect(delivered, 'paths below a regular file must not resolve to that file').toEqual(['src/app.ts']);
  });

  /** QA4-RT-1 (same root cause): the record names a path that does not exist at the base revision. */
  it('QA4-RT-1b never records a delivered slice for a path that is not a file at the base revision', () => {
    const { repo, head } = repoWith({ 'README.md': 'hello\n' });
    const supplied = buildCodeContext({
      worktreeDir: repo.dir,
      baseRevision: head,
      budget: BUDGET,
      targets: [{ ref: 'README.md/not-a-file.ts', source: 'architect_plan' }],
    });
    expect(git(repo.dir, ['ls-tree', '--full-tree', head, '--', 'README.md/not-a-file.ts']).trim()).toBe('');
    expect(supplied?.record.slices.map((s) => s.path) ?? []).toEqual([]);
    expect(supplied?.record.refused.map((r) => [r.path, r.reason])).toEqual([['README.md/not-a-file.ts', 'not_found']]);
  });

  /**
   * QA4-RT-5 (low). The secret-like refusal knows `.env*` but not the equally common `*.env`
   * naming (`config/production.env`, docker compose `env_file:`), and the redactor keeps
   * `*_PASS=` and `*_SK=` assignments (only `*KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS` names
   * are redacted). The database password and a Stripe-shaped live key reach the prompt verbatim.
   */
  it('QA4-RT-5 refuses or redacts a committed production env file', () => {
    const stripeLive = ['sk', 'live', 'abcdefghijklmnopqrstuvwx'].join('_');
    const { repo, head } = repoWith({ 'config/production.env': `DB_PASS=${DB_PASSWORD}\nSTRIPE_SK=${stripeLive}\n` });
    const supplied = buildCodeContext({
      worktreeDir: repo.dir,
      baseRevision: head,
      budget: BUDGET,
      targets: [{ ref: 'config/production.env', source: 'architect_plan' }],
    });
    expect(supplied?.text ?? '').not.toContain(DB_PASSWORD);
    expect(supplied?.text ?? '').not.toContain(stripeLive);
  });
});
