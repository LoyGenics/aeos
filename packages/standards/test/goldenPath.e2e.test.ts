import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultRunner, initGoldenPath, verifyGoldenPathProject } from '../src/goldenPath.ts';
import { registry, tempDir } from './helpers.ts';

/**
 * Milestone 2 acceptance: a project initialized from a golden path receives
 * relevant rules and structure, and its tests/linting actually pass.
 * Runs the real `rails new` and every verification command, so it needs Ruby
 * 3.4, `gem install rails -v 8.1.4.1`, and a reachable PostgreSQL (libpq env
 * vars such as PGHOST/PGUSER/PGPASSWORD are honoured). Enabled with AEOS_E2E=1.
 */
describe.runIf(process.env['AEOS_E2E'] === '1')('golden path e2e: rails-api-postgresql', () => {
  it('initializes a real project whose verification passes', { timeout: 900_000 }, () => {
    const name = `aeos_gp_e2e_${process.pid}`;
    const target = join(tempDir('aeos-golden-path-'), name);
    initGoldenPath(registry, 'rails-api-postgresql', target, { log: (line) => console.log(line) });
    try {
      const result = verifyGoldenPathProject(registry, target, { log: (line) => console.log(line) });
      for (const run of result.runs) if (run.exitCode !== 0) console.error(run.command.join(' '), '\n', run.outputTail);
      expect(result.drift).toEqual([]);
      expect(result.runs.map((r) => [r.command.join(' '), r.exitCode])).toEqual(result.runs.map((r) => [r.command.join(' '), 0]));
      expect(result.passed).toBe(true);
    } finally {
      defaultRunner(['bin/rails', 'db:drop'], target, 120, { RAILS_ENV: 'test', DISABLE_DATABASE_ENVIRONMENT_CHECK: '1' });
    }
  });
});
