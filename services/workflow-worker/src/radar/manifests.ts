import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { compareVersions, parseVersion } from './semver.ts';

/**
 * Discovers the dependencies a repository actually declares (ADR-0023). Facts
 * only: every dependency names the manifest line it came from. Nothing here
 * contacts the network.
 *
 * - npm: workspace package.json files (pnpm-workspace.yaml `packages:` or the
 *   root `workspaces` field) plus the root package.json; direct `dependencies`
 *   and `devDependencies`; the root `packageManager` (pnpm or npm).
 * - rubygems: Gemfile.lock files at the root and up to two levels deep; direct
 *   DEPENDENCIES resolved through the rubygems.org GEM specs.
 * - github: toolchain pins tracked by GitHub releases (.node-version / .nvmrc,
 *   .ruby-version, docker compose images in TOOLCHAIN_IMAGES).
 */

export type Ecosystem = 'npm' | 'rubygems' | 'github';

export interface DependencyUsage {
  manifest: string;
  declared: string;
  scope: string;
}

export interface RadarDependency {
  ecosystem: Ecosystem;
  name: string;
  current_version: string;
  used_in: DependencyUsage[];
}

/** Container images whose version is the release version of a GitHub repository. */
export const TOOLCHAIN_IMAGES: Readonly<Record<string, string>> = {
  // The official Temporal CLI image (dev server); its tags are temporalio/cli release versions.
  'temporalio/temporal': 'temporalio/cli',
};

const SKIPPED_DIRS = new Set(['node_modules', 'vendor', '.git', 'tmp']);
const NPM_SCOPES = ['dependencies', 'devDependencies'] as const;
const NON_REGISTRY_SPEC = /^(workspace:|file:|link:|portal:|catalog:|npm:|git\+|git:|github:|gitlab:|bitbucket:|https?:|[^@\s]+\/[^@\s]+$)/;

const toPosix = (path: string) => path.split(sep).join('/');
const truncate = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

function readJson(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** `packages:` entries of pnpm-workspace.yaml (simple line parsing; quotes optional). */
export function parsePnpmWorkspacePackages(yaml: string): string[] {
  const globs: string[] = [];
  let inPackages = false;
  for (const raw of yaml.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '');
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+["']?([^"']+?)["']?\s*$/.exec(line);
    if (item?.[1]) globs.push(item[1]);
    else if (/^\S/.test(line)) inPackages = false;
  }
  return globs;
}

/** Expands `dir/*`, `dir/**` (one level) and plain paths; `!` entries exclude. */
function expandWorkspaceGlobs(repoDir: string, globs: string[]): string[] {
  const include = new Set<string>();
  const exclude = new Set<string>();
  for (const glob of globs) {
    const negated = glob.startsWith('!');
    const pattern = (negated ? glob.slice(1) : glob).replace(/^\.\//, '').replace(/\/+$/, '');
    const target = negated ? exclude : include;
    const wildcard = /^(.*?)\/\*\*?$/.exec(pattern);
    if (wildcard) {
      const base = join(repoDir, wildcard[1] ?? '');
      if (!isDirectory(base)) continue;
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) target.add(toPosix(relative(repoDir, join(base, entry.name))));
      }
    } else if (!pattern.includes('*')) {
      target.add(pattern);
    }
  }
  return [...include].filter((dir) => !exclude.has(dir)).sort();
}

/** The version a package.json spec resolves from: exact versions as written, ranges by their lower bound. */
export function versionFromNpmSpec(spec: string): string | null {
  const value = spec.trim();
  if (value === '' || NON_REGISTRY_SPEC.test(value)) return null;
  const first = value.split('||')[0]?.trim() ?? '';
  if (/^</.test(first)) return null; // an upper bound only says nothing about the version in use
  const match = /^(?:\^|~>?|>=|=|v)?\s*v?(\d+(?:\.(?:\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?)/.exec(first);
  if (!match?.[1]) return null;
  const version = match[1].replace(/(\.[xX*])+$/, '').replace(/\.[xX*].*$/, '');
  return parseVersion(version) ? version : null;
}

function addDependency(found: Map<string, RadarDependency>, dependency: RadarDependency): void {
  const key = `${dependency.ecosystem}:${dependency.name}`;
  const existing = found.get(key);
  if (!existing) {
    found.set(key, { ...dependency, used_in: dependency.used_in.slice(0, 50) });
    return;
  }
  if (existing.used_in.length < 50) existing.used_in.push(...dependency.used_in.slice(0, 50 - existing.used_in.length));
  // The radar reports the most outdated version still in use.
  if (compareVersions(dependency.current_version, existing.current_version) < 0) existing.current_version = dependency.current_version;
}

function usage(manifest: string, declared: string, scope: string): DependencyUsage {
  return { manifest: truncate(manifest, 300), declared: truncate(declared, 200), scope };
}

function discoverNpm(repoDir: string, found: Map<string, RadarDependency>): void {
  const root = readJson(join(repoDir, 'package.json'));
  const workspaceFile = join(repoDir, 'pnpm-workspace.yaml');
  let globs: string[] = [];
  if (existsSync(workspaceFile)) {
    globs = parsePnpmWorkspacePackages(readFileSync(workspaceFile, 'utf8'));
  } else if (Array.isArray(root?.['workspaces'])) {
    globs = (root['workspaces'] as unknown[]).filter((g): g is string => typeof g === 'string');
  }
  const manifests = ['package.json', ...expandWorkspaceGlobs(repoDir, globs).map((dir) => `${dir}/package.json`)];
  for (const manifest of [...new Set(manifests)]) {
    const pkg = readJson(join(repoDir, manifest));
    if (!pkg) continue;
    for (const scope of NPM_SCOPES) {
      const deps = pkg[scope];
      if (!deps || typeof deps !== 'object') continue;
      for (const [name, spec] of Object.entries(deps as Record<string, unknown>)) {
        if (typeof spec !== 'string') continue;
        const version = versionFromNpmSpec(spec);
        if (!version) continue;
        addDependency(found, { ecosystem: 'npm', name, current_version: version, used_in: [usage(manifest, spec, scope)] });
      }
    }
  }
  const packageManager = typeof root?.['packageManager'] === 'string' ? root['packageManager'] : null;
  const pm = packageManager ? /^(pnpm|npm)@(\d[^+\s]*)/.exec(packageManager) : null;
  if (pm?.[1] && pm[2] && parseVersion(pm[2])) {
    addDependency(found, { ecosystem: 'npm', name: pm[1], current_version: pm[2], used_in: [usage('package.json', packageManager as string, 'packageManager')] });
  }
}

/** Gemfile.lock paths (relative, posix) at the root and up to two directory levels deep. */
function findGemfileLocks(repoDir: string): string[] {
  const results: string[] = [];
  const visit = (dir: string, depth: number) => {
    if (existsSync(join(dir, 'Gemfile.lock'))) results.push(toPosix(relative(repoDir, join(dir, 'Gemfile.lock'))));
    if (depth >= 2) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) visit(join(dir, entry.name), depth + 1);
    }
  };
  visit(repoDir, 0);
  return results.sort();
}

/** Direct dependencies of a Gemfile.lock with the version resolved from rubygems.org specs. */
export function parseGemfileLock(lock: string): Array<{ name: string; version: string; requirement: string }> {
  const resolved = new Map<string, string>();
  const direct: Array<{ name: string; requirement: string }> = [];
  let section = '';
  let rubygemsRemote = false;
  for (const line of lock.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      section = line.trim();
      rubygemsRemote = false;
      continue;
    }
    if (section === 'GEM') {
      const remote = /^ {2}remote:\s*(\S+)/.exec(line);
      if (remote?.[1]) rubygemsRemote = /^https:\/\/rubygems\.org\/?$/.test(remote[1]);
      const spec = /^ {4}([A-Za-z0-9_.-]+) \(([^)]+)\)$/.exec(line);
      if (rubygemsRemote && spec?.[1] && spec[2]) {
        // Platform gems are written `1.18.10-arm64-darwin`; the release version precedes the first dash.
        const version = spec[2].split('-')[0] as string;
        if (!resolved.has(spec[1])) resolved.set(spec[1], version);
      }
    } else if (section === 'DEPENDENCIES') {
      const dep = /^ {2}([A-Za-z0-9_.-]+)(!)?(?: \((.+)\))?$/.exec(line);
      // `name!` comes from a git or path source, not from a registry.
      if (dep?.[1] && !dep[2]) direct.push({ name: dep[1], requirement: dep[3] ?? '>= 0' });
    }
  }
  return direct.flatMap(({ name, requirement }) => {
    const version = resolved.get(name);
    return version && /^\d/.test(version) ? [{ name, version, requirement }] : [];
  });
}

function discoverRubygems(repoDir: string, found: Map<string, RadarDependency>): void {
  for (const manifest of findGemfileLocks(repoDir)) {
    for (const gem of parseGemfileLock(readFileSync(join(repoDir, manifest), 'utf8'))) {
      addDependency(found, { ecosystem: 'rubygems', name: gem.name, current_version: gem.version, used_in: [usage(manifest, gem.requirement, 'DEPENDENCIES')] });
    }
  }
}

function readPin(repoDir: string, file: string): string | null {
  const path = join(repoDir, file);
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, 'utf8').trim().split(/\r?\n/)[0]?.trim() ?? '';
  return raw.length > 0 ? raw : null;
}

function discoverToolchain(repoDir: string, found: Map<string, RadarDependency>): void {
  for (const file of ['.node-version', '.nvmrc']) {
    const declared = readPin(repoDir, file);
    const version = declared?.replace(/^v/, '') ?? null;
    if (declared && version && parseVersion(version)) {
      addDependency(found, { ecosystem: 'github', name: 'nodejs/node', current_version: version, used_in: [usage(file, declared, 'runtime')] });
    }
  }
  const ruby = readPin(repoDir, '.ruby-version');
  const rubyVersion = ruby?.replace(/^ruby-/, '') ?? null;
  if (ruby && rubyVersion && parseVersion(rubyVersion)) {
    addDependency(found, { ecosystem: 'github', name: 'ruby/ruby', current_version: rubyVersion, used_in: [usage('.ruby-version', ruby, 'runtime')] });
  }
  const composeFiles = readdirSync(repoDir).filter((name) => /^(docker-)?compose[\w.-]*\.ya?ml$/.test(name)).sort();
  for (const file of composeFiles) {
    for (const line of readFileSync(join(repoDir, file), 'utf8').split(/\r?\n/)) {
      const image = /^\s*image:\s*["']?([a-z0-9._/-]+):([0-9A-Za-z._-]+)["']?\s*$/.exec(line);
      const repository = image?.[1] ? TOOLCHAIN_IMAGES[image[1]] : undefined;
      const version = image?.[2]?.replace(/^v/, '');
      if (repository && version && parseVersion(version)) {
        addDependency(found, { ecosystem: 'github', name: repository, current_version: version, used_in: [usage(file, `${image?.[1]}:${image?.[2]}`, 'container_image')] });
      }
    }
  }
}

/** All dependencies of the repository, sorted by ecosystem and name. */
export function discoverDependencies(repoDir: string): RadarDependency[] {
  const found = new Map<string, RadarDependency>();
  discoverNpm(repoDir, found);
  discoverRubygems(repoDir, found);
  discoverToolchain(repoDir, found);
  return [...found.values()].sort((a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name));
}
