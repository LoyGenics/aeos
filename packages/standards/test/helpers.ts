import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { loadRegistry } from '../src/registry.ts';
import type { ResolveContext } from '../src/types.ts';

export const registry = loadRegistry();
export const fixtures = new URL('./fixtures/', import.meta.url).pathname;

const temps: string[] = [];
export function tempDir(prefix = 'aeos-standards-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop() as string, { recursive: true, force: true });
});

export function railsContext(overrides: Partial<ResolveContext> = {}): ResolveContext {
  return {
    technologies: [
      { name: 'postgresql', version: null, source: 'Gemfile.lock' },
      { name: 'rails', version: '8.1.4', source: 'Gemfile.lock' },
      { name: 'ruby', version: '3.4.13', source: '.ruby-version' },
    ],
    projectTypes: ['service'],
    taskTypes: [],
    role: null,
    riskLevel: 'low',
    ...overrides,
  };
}
