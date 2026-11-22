import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initGoldenPath, verifyGoldenPathProject, type CommandRun, type Runner } from '../src/goldenPath.ts';
import { fixtures, registry, tempDir } from './helpers.ts';

/** Fake runner: records argv; simulates `rails new` by laying down a minimal Rails project. */
function fakeRunner(calls: { command: string[]; cwd: string; env?: Record<string, string> }[], failOn?: string): Runner {
  return (command, cwd, _timeout, env) => {
    calls.push({ command, cwd, env });
    const run: CommandRun = { command, cwd, exitCode: 0, durationMs: 1, outputTail: '', outputSha256: '0'.repeat(64), timedOut: false };
    if (command[0] === 'ruby') run.outputTail = 'ruby 3.4.13 (2026-11-19) [arm64-darwin25]';
    if (command[0] === 'rails' && command[2] === '--version') run.outputTail = 'Rails 8.1.4.1';
    if (command[0] === 'rails' && command[2] === 'new') {
      const app = join(cwd, command[3] as string);
      mkdirSync(app, { recursive: true });
      writeFileSync(join(app, 'Gemfile.lock'), readFileSync(join(fixtures, 'rails-app/Gemfile.lock')));
      writeFileSync(join(app, '.ruby-version'), '3.4.13\n');
    }
    if (failOn && command.join(' ').includes(failOn)) run.exitCode = 1;
    return run;
  };
}

describe('golden path: rails-api-postgresql', () => {
  it('runs preflight, the pinned generator without a shell, the overlay and the compiler', () => {
    const parent = tempDir();
    const calls: { command: string[]; cwd: string; env?: Record<string, string> }[] = [];
    const result = initGoldenPath(registry, 'rails-api-postgresql', join(parent, 'demo_api'), { runner: fakeRunner(calls) });

    expect(calls.map((c) => c.command.slice(0, 3).join(' '))).toEqual(['ruby -v', 'rails _8.1.4.1_ --version', 'rails _8.1.4.1_ new']);
    expect(calls[2]?.command).toContain('--database=postgresql');
    expect(calls[2]?.command[3]).toBe('demo_api');
    expect(calls[2]?.cwd).toBe(parent);
    const app = result.target;
    expect(readFileSync(join(app, 'README.md'), 'utf8')).toMatch(/^# demo_api\n/);
    expect(existsSync(join(app, 'test/integration/health_check_test.rb'))).toBe(true);
    const lock = JSON.parse(readFileSync(join(app, '.aeos/standards.lock.json'), 'utf8'));
    expect(lock.golden_path).toEqual({ key: 'rails-api-postgresql', version: '0.1.0' });
    // impact-analysis ships only for medium+ risk tasks; the golden path compiles repository-wide at low risk.
    expect(lock.skills.map((s: { key: string }) => s.key)).toEqual(['independent-verification', 'requirements-analysis']);
    expect(readFileSync(join(app, 'AGENTS.md'), 'utf8')).toContain('STD-RAILS-004');
  });

  it('rejects variable values that could inject arguments or paths', () => {
    const parent = tempDir();
    for (const name of ['Demo', 'x; rm -rf ~', '../escape', 'a']) {
      expect(() => initGoldenPath(registry, 'rails-api-postgresql', join(parent, 'ok_name'), { variables: { project_name: name }, runner: fakeRunner([]) })).toThrow();
    }
    expect(() => initGoldenPath(registry, 'rails-api-postgresql', join(parent, 'BadName'), { runner: fakeRunner([]) })).toThrow(/does not match/);
    expect(() => initGoldenPath(registry, 'nope', join(parent, 'x_y'), { runner: fakeRunner([]) })).toThrow(/unknown golden path/);
  });

  it('stops at a failing preflight and reports evidence', () => {
    const calls: { command: string[]; cwd: string; env?: Record<string, string> }[] = [];
    expect(() => initGoldenPath(registry, 'rails-api-postgresql', join(tempDir(), 'demo_api'), { runner: fakeRunner(calls, '--version') })).toThrow(/preflight failed/);
    expect(calls).toHaveLength(2);
  });

  it('verification runs every check and passes only if all exit 0 and nothing drifted', () => {
    const app = initGoldenPath(registry, 'rails-api-postgresql', join(tempDir(), 'demo_api'), { runner: fakeRunner([]) }).target;
    const calls: { command: string[]; cwd: string; env?: Record<string, string> }[] = [];
    const ok = verifyGoldenPathProject(registry, app, { runner: fakeRunner(calls) });
    expect(ok.passed).toBe(true);
    expect(calls.map((c) => c.command.join(' '))).toEqual([
      'bin/rubocop',
      'bin/rails zeitwerk:check',
      'bin/brakeman --quiet --no-pager --exit-on-warn --exit-on-error',
      'bin/bundler-audit',
      'bin/rails db:prepare',
      'bin/rails test',
    ]);
    expect(calls.at(-1)?.env).toEqual({ RAILS_ENV: 'test' });

    expect(verifyGoldenPathProject(registry, app, { runner: fakeRunner([], 'bin/rails test') }).passed).toBe(false);
    writeFileSync(join(app, 'CLAUDE.md'), '@AGENTS.md\n# edited\n');
    writeFileSync(join(app, '.claude/skills/requirements-analysis/SKILL.md'), 'tampered');
    const drifted = verifyGoldenPathProject(registry, app, { runner: fakeRunner([]) });
    expect(drifted.passed).toBe(false);
    expect(drifted.drift).toContain('.claude/skills/requirements-analysis/SKILL.md');
  });
});
