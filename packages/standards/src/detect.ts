import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { RepositoryFacts, Technology } from './types.ts';

/**
 * Detects technologies and framework versions from manifest files in a
 * repository directory. Deterministic and offline: it reads files only, never
 * runs tools or contacts the network. Versions come from lockfiles where
 * possible (exact), otherwise from declared constraints (lower bound).
 */
export function detectRepository(dir: string): RepositoryFacts {
  const technologies = new Map<string, Technology>();
  const add = (name: string, version: string | null, source: string) => {
    const existing = technologies.get(name);
    if (!existing || (existing.version === null && version !== null)) technologies.set(name, { name, version, source });
  };
  const rel = (file: string) => relative(dir, join(dir, file)) || file;

  // Ruby / Rails
  const rubyVersion = readTrimmed(dir, '.ruby-version');
  if (rubyVersion) add('ruby', normalizeVersion(rubyVersion.replace(/^ruby-/, '')), rel('.ruby-version'));
  const gemfileLock = read(dir, 'Gemfile.lock');
  if (gemfileLock !== null) {
    add('ruby', null, rel('Gemfile.lock'));
    const gem = (name: string) => new RegExp(`^ {4}${escapeRegExp(name)} \\(([^)\\s]+)`, 'm').exec(gemfileLock)?.[1] ?? null;
    const rails = gem('rails') ?? gem('railties');
    if (rails) add('rails', normalizeVersion(rails), rel('Gemfile.lock'));
    if (gem('pg') !== null) add('postgresql', null, rel('Gemfile.lock'));
  } else if (existsSync(join(dir, 'Gemfile'))) {
    add('ruby', null, rel('Gemfile'));
  }

  // Node / TypeScript / React
  const packageJson = readJson(dir, 'package.json');
  if (packageJson) {
    const deps: Record<string, string> = {
      ...(packageJson['dependencies'] as Record<string, string> | undefined),
      ...(packageJson['devDependencies'] as Record<string, string> | undefined),
    };
    const nodeVersion = readTrimmed(dir, '.node-version') ?? readTrimmed(dir, '.nvmrc');
    add('node', nodeVersion ? normalizeVersion(nodeVersion.replace(/^v/, '')) : null, nodeVersion ? rel('.node-version') : rel('package.json'));
    for (const [pkg, name] of [
      ['typescript', 'typescript'],
      ['react', 'react'],
      ['vite', 'vite'],
    ] as const) {
      if (deps[pkg]) add(name, lowerBound(deps[pkg]), rel('package.json'));
    }
  }

  // Python
  const pyproject = read(dir, 'pyproject.toml');
  const pythonVersion = readTrimmed(dir, '.python-version');
  if (pyproject !== null || pythonVersion) {
    const requires = pyproject ? /^requires-python\s*=\s*["']([^"']+)["']/m.exec(pyproject)?.[1] : undefined;
    add('python', pythonVersion ? normalizeVersion(pythonVersion) : requires ? lowerBound(requires) : null, pythonVersion ? rel('.python-version') : rel('pyproject.toml'));
  }

  // Rust
  const cargo = read(dir, 'Cargo.toml');
  if (cargo !== null) {
    const rustVersion = /^rust-version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1];
    add('rust', rustVersion ? normalizeVersion(rustVersion) : null, rel('Cargo.toml'));
  }

  const names = new Set(technologies.keys());
  const projectTypes: string[] = [];
  if (existsSync(join(dir, 'pnpm-workspace.yaml'))) projectTypes.push('monorepo');
  if (names.has('rails')) projectTypes.push('service');
  if (names.has('react')) projectTypes.push('web_app');
  if (projectTypes.length === 0 && names.size > 0) projectTypes.push('library');

  return {
    dir,
    technologies: [...technologies.values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
    projectTypes,
  };
}

/** "8.1.4.1" → "8.1.4"; "3.4" → "3.4.0"; "26" → "26.0.0". */
export function normalizeVersion(raw: string): string | null {
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(raw.trim());
  if (!match) return null;
  return `${match[1]}.${match[2] ?? '0'}.${match[3] ?? '0'}`;
}

/** Lower bound of a declared constraint: "^19.3.1" → "19.3.1", ">=3.13" → "3.13.0", "6.0.3" → "6.0.3". */
export function lowerBound(constraint: string): string | null {
  return normalizeVersion(constraint.replace(/^[\^~>=<\s]+/, ''));
}

function read(dir: string, file: string): string | null {
  const path = join(dir, file);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function readTrimmed(dir: string, file: string): string | null {
  const content = read(dir, file)?.trim();
  return content ? content : null;
}

function readJson(dir: string, file: string): Record<string, unknown> | null {
  const content = read(dir, file);
  return content === null ? null : (JSON.parse(content) as Record<string, unknown>);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
