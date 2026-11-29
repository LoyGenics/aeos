import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from './helpers.ts';

const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname });

describe('CLI', () => {
  it('honours flags after a forwarded "--" separator (pnpm run cli -- …)', () => {
    const run = cli('--', 'resolve', '../../services/core-api', '--json');
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout).standards.length).toBeGreaterThan(5);
  });

  it('rejects option-like positionals instead of silently ignoring them', () => {
    const run = cli('compile', '../../services/core-api', '--', '--check');
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/unexpected option-like arguments/);
  });

  it('runs the drift check for the compiled core-api instructions', () => {
    const run = cli('compile', '../../services/core-api', '--check');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('up to date');
  });

  it('reuses locked context defaults on compile and compile --check, and detects drift when edited', () => {
    const dir = tempDir();
    writeFileSync(join(dir, '.ruby-version'), '3.4.13\n');
    writeFileSync(join(dir, 'Gemfile.lock'), 'GEM\n  specs:\n    pg (1.5.9)\n    rails (8.1.4.1)\n');

    const initial = cli(
      'compile',
      dir,
      '--task-type',
      'requirements',
      '--task-type',
      'feature',
      '--task-type',
      'schema_change',
      '--risk',
      'medium',
      '--role',
      'backend_engineer',
    );
    expect(initial.status).toBe(0);

    const lock = JSON.parse(readFileSync(join(dir, '.aeos/standards.lock.json'), 'utf8')) as {
      context: { task_types: string[]; role: string | null; risk_level: string };
    };
    expect(lock.context.task_types).toEqual(['requirements', 'feature', 'schema_change']);
    expect(lock.context.risk_level).toBe('medium');
    expect(lock.context.role).toBe('backend_engineer');

    const check = cli('compile', dir, '--check');
    expect(check.status).toBe(0);
    expect(check.stdout).toContain('up to date');

    const recompile = cli('compile', dir);
    expect(recompile.status).toBe(0);
    const afterRecompile = JSON.parse(readFileSync(join(dir, '.aeos/standards.lock.json'), 'utf8')) as {
      context: { task_types: string[]; role: string | null; risk_level: string };
    };
    expect(afterRecompile.context.task_types).toEqual(['requirements', 'feature', 'schema_change']);
    expect(afterRecompile.context.risk_level).toBe('medium');
    expect(afterRecompile.context.role).toBe('backend_engineer');

    const agentsPath = join(dir, 'AGENTS.md');
    writeFileSync(agentsPath, readFileSync(agentsPath, 'utf8').replace('risk medium', 'risk tampered'));
    const drifted = cli('compile', dir, '--check');
    expect(drifted.status).toBe(1);
    expect(drifted.stderr).toContain('compiled standards drifted');
    expect(drifted.stderr).toContain('AGENTS.md');

    const overridden = cli('compile', dir, '--risk', 'high');
    expect(overridden.status).toBe(0);
    const afterOverride = JSON.parse(readFileSync(join(dir, '.aeos/standards.lock.json'), 'utf8')) as {
      context: { task_types: string[]; role: string | null; risk_level: string };
    };
    expect(afterOverride.context.risk_level).toBe('high');
    expect(afterOverride.context.task_types).toEqual(['requirements', 'feature', 'schema_change']);
    expect(afterOverride.context.role).toBe('backend_engineer');

    const invalidRisk = cli('compile', dir, '--risk', 'invalid');
    expect(invalidRisk.status).toBe(1);
    expect(invalidRisk.stderr).toMatch(/--risk must be one of/);
  });

  it('handles corrupt or malformed lock JSON cleanly on compile --check and repairs it on compile', () => {
    const dir = tempDir();
    writeFileSync(join(dir, '.ruby-version'), '3.4.13\n');
    writeFileSync(join(dir, 'Gemfile.lock'), 'GEM\n  specs:\n    pg (1.5.9)\n    rails (8.1.4.1)\n');

    expect(cli('compile', dir).status).toBe(0);

    const lockPath = join(dir, '.aeos/standards.lock.json');
    writeFileSync(lockPath, '{corrupt json');

    const checkCorrupt = cli('compile', dir, '--check');
    expect(checkCorrupt.status).toBe(1);
    expect(checkCorrupt.stderr).toContain('compiled standards drifted');
    expect(checkCorrupt.stderr).toContain('.aeos/standards.lock.json');
    expect(checkCorrupt.stderr).not.toMatch(/SyntaxError|^error:/m);

    const repaired = cli('compile', dir);
    expect(repaired.status).toBe(0);
    expect(cli('compile', dir, '--check').status).toBe(0);

    writeFileSync(
      lockPath,
      JSON.stringify({
        golden_path: { key: 123 },
        context: { task_types: ['feature', 42], role: 99, risk_level: 'bogus' },
      }),
    );

    const checkMalformed = cli('compile', dir, '--check');
    expect(checkMalformed.status).toBe(1);
    expect(checkMalformed.stderr).toContain('compiled standards drifted');
    expect(checkMalformed.stderr).toContain('.aeos/standards.lock.json');

    expect(cli('compile', dir).status).toBe(0);
    expect(cli('compile', dir, '--check').status).toBe(0);
  });
});
