import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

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
});
