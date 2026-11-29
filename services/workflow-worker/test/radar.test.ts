import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchFn } from '../src/coreApi.ts';
import { discoverDependencies, parseGemfileLock, parsePnpmWorkspacePackages, versionFromNpmSpec } from '../src/radar/manifests.ts';
import { resolveRepositoryDir, runRadarScan, summarizeScan, type TechnologyRadarScan } from '../src/radar/scan.ts';
import { compareVersions, isStable, matchesVersion, maxVersion, parseVersion } from '../src/radar/semver.ts';
import { githubFacts, releaseVersion, selectSources, USER_AGENT } from '../src/radar/sources.ts';

// Ajv is a dependency of @aeos/execution; resolve it from there (no new dependency for the worker).
const requireFromExecution = createRequire(new URL('../../../packages/execution/package.json', import.meta.url));
type Validator = ((doc: unknown) => boolean) & { errors?: Array<{ instancePath: string; message?: string }> | null };
const { Ajv2020 } = requireFromExecution('ajv/dist/2020.js') as { Ajv2020: new (opts: object) => { compile(schema: object): Validator } };
const addFormats = requireFromExecution('ajv-formats') as { default: (ajv: unknown) => void };
const contractSchema = JSON.parse(
  readFileSync(new URL('../../../packages/contracts/schemas/radar/technology-radar-scan.v1.schema.json', import.meta.url), 'utf8'),
) as object;

function validateScan(doc: TechnologyRadarScan): string[] {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats.default(ajv);
  const validate = ajv.compile(contractSchema);
  return validate(doc) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`);
}

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

function repoWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'aeos-radar-repo-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  return dir;
}

const GEMFILE_LOCK = `GIT
  remote: https://github.com/ruby/debug.git
  revision: 0123456789abcdef
  specs:
    debug (1.11.0)

GEM
  remote: https://rubygems.org/
  specs:
    nokogiri (1.18.10-arm64-darwin)
      racc (~> 1.4)
    nokogiri (1.18.10-x86_64-linux-gnu)
      racc (~> 1.4)
    pundit (2.5.2)
      activesupport (>= 3.0.0)
    racc (1.8.1)

PLATFORMS
  arm64-darwin
  x86_64-linux

DEPENDENCIES
  debug!
  nokogiri
  pundit (~> 2.5)
  tzinfo-data

BUNDLED WITH
   2.7.2
`;

const REPO_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'root', private: true, packageManager: 'pnpm@12.4.1+sha512.abcdef', devDependencies: { typescript: '6.0.3' } }),
  'pnpm-workspace.yaml': 'packages:\n  - "apps/*"\n  - services/worker # the worker\n  - "!apps/ignored"\n\nallowBuilds:\n  "@swc/core": false\n',
  'apps/web/package.json': JSON.stringify({
    name: '@x/web',
    dependencies: { react: '19.3.1', '@x/contracts': 'workspace:*', lodash: '^4.17.20', local: 'file:../local', fork: 'someone/fork', '@types/node': '~26.6.6' },
    devDependencies: { vitest: '5.1.x' },
  }),
  'apps/ignored/package.json': JSON.stringify({ name: 'ignored', dependencies: { leftpad: '1.0.0' } }),
  'services/worker/package.json': JSON.stringify({ name: 'worker', devDependencies: { react: '19.2.0' } }),
  'services/other/package.json': JSON.stringify({ name: 'not-a-workspace', dependencies: { express: '5.0.0' } }),
  'services/api/Gemfile.lock': GEMFILE_LOCK,
  'tools/lint/Gemfile.lock': GEMFILE_LOCK.replace('pundit (2.5.2)', 'pundit (2.4.0)'),
  'deep/a/b/Gemfile.lock': GEMFILE_LOCK.replace('pundit (2.5.2)', 'pundit (1.0.0)'),
  'node_modules/pkg/Gemfile.lock': GEMFILE_LOCK,
  '.node-version': '26\n',
  '.ruby-version': '3.4.13\n',
  'docker-compose.yml': 'services:\n  postgres:\n    image: postgres:18\n  temporal:\n    image: temporalio/temporal:1.10.1\n',
};

describe('semver', () => {
  it('parses, orders and recognises prereleases and partial versions', () => {
    expect(parseVersion('v1.2.3-rc.1+build')).toEqual({ numbers: [1, 2, 3], prerelease: ['rc', '1'] });
    expect(parseVersion('8.1.4.1')?.numbers).toEqual([8, 1, 4, 1]);
    expect(parseVersion('8.2.0.beta1')).toBeNull();
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('2.0.0-rc.1', '2.0.0')).toBe(-1);
    expect(compareVersions('2.0.0-alpha.2', '2.0.0-alpha.10')).toBe(-1);
    expect(compareVersions('2.0.0-alpha', '2.0.0-alpha.1')).toBe(-1);
    expect(compareVersions('26', '26.0.0')).toBe(0);
    expect(isStable('5.1.2')).toBe(true);
    expect(isStable('5.0.0-rc.4')).toBe(false);
    expect(maxVersion(['4.0.9', '4.0.10', '3.4.13'])).toBe('4.0.10');
    expect(maxVersion([])).toBeNull();
    expect(matchesVersion('26', '26.13.1')).toBe(true);
    expect(matchesVersion('3.4.13', '3.4.13')).toBe(true);
    expect(matchesVersion('3.4.13', '3.4.12')).toBe(false);
  });
});

describe('dependency discovery', () => {
  it('reads npm specs, pnpm workspaces and Gemfile.lock sections', () => {
    expect(versionFromNpmSpec('19.3.1')).toBe('19.3.1');
    expect(versionFromNpmSpec('^4.17.20')).toBe('4.17.20');
    expect(versionFromNpmSpec('>=1.2.3 <2')).toBe('1.2.3');
    expect(versionFromNpmSpec('5.1.x')).toBe('5.1');
    for (const spec of ['workspace:*', 'file:../x', 'link:../x', 'github:o/r', 'o/r', 'https://x/y.tgz', '*', 'latest', '<2.0.0', 'npm:other@1.0.0']) {
      expect(versionFromNpmSpec(spec), spec).toBeNull();
    }
    expect(parsePnpmWorkspacePackages(REPO_FILES['pnpm-workspace.yaml'] as string)).toEqual(['apps/*', 'services/worker', '!apps/ignored']);
    expect(parseGemfileLock(GEMFILE_LOCK)).toEqual([
      { name: 'nokogiri', version: '1.18.10', requirement: '>= 0' },
      { name: 'pundit', version: '2.5.2', requirement: '~> 2.5' },
    ]);
  });

  it('discovers the declared dependencies of a repository, merged and sorted, with every manifest that uses them', () => {
    const deps = discoverDependencies(repoWith(REPO_FILES));
    const byKey = Object.fromEntries(deps.map((d) => [`${d.ecosystem}:${d.name}`, d]));
    expect(Object.keys(byKey)).toEqual([
      'github:nodejs/node',
      'github:ruby/ruby',
      'github:temporalio/cli',
      'npm:@types/node',
      'npm:lodash',
      'npm:pnpm',
      'npm:react',
      'npm:typescript',
      'npm:vitest',
      'rubygems:nokogiri',
      'rubygems:pundit',
    ]);
    expect(byKey['npm:react']).toEqual({
      ecosystem: 'npm',
      name: 'react',
      current_version: '19.2.0',
      used_in: [
        { manifest: 'apps/web/package.json', declared: '19.3.1', scope: 'dependencies' },
        { manifest: 'services/worker/package.json', declared: '19.2.0', scope: 'devDependencies' },
      ],
    });
    expect(byKey['npm:pnpm']).toMatchObject({ current_version: '12.4.1', used_in: [{ manifest: 'package.json', scope: 'packageManager' }] });
    expect(byKey['npm:lodash']?.current_version).toBe('4.17.20');
    // Lockfiles up to two levels deep; deeper ones and node_modules are not the repository's own.
    expect(byKey['rubygems:nokogiri']).toMatchObject({ current_version: '1.18.10', used_in: [{ manifest: 'services/api/Gemfile.lock' }, { manifest: 'tools/lint/Gemfile.lock' }] });
    expect(byKey['rubygems:pundit']).toMatchObject({ current_version: '2.4.0', used_in: [{ manifest: 'services/api/Gemfile.lock', declared: '~> 2.5' }, { manifest: 'tools/lint/Gemfile.lock' }] });
    expect(byKey['github:nodejs/node']).toMatchObject({ current_version: '26', used_in: [{ manifest: '.node-version', declared: '26', scope: 'runtime' }] });
    expect(byKey['github:temporalio/cli']).toMatchObject({ current_version: '1.10.1', used_in: [{ manifest: 'docker-compose.yml', declared: 'temporalio/temporal:1.10.1', scope: 'container_image' }] });
    expect(deps.some((d) => ['leftpad', 'express', '@x/contracts', 'local', 'fork', 'debug', 'tzinfo-data'].includes(d.name))).toBe(false);
  });
});

// --- fake public sources, shaped like the real APIs ---

const NPM_REACT = {
  name: 'react',
  'dist-tags': { latest: '19.3.1', next: '20.0.0-canary.1' },
  time: { created: '2011-10-26T17:46:21.942Z', modified: '2026-11-20T00:00:00.000Z', '19.0.0': '2024-12-05T18:10:00.000Z', '19.2.0': '2025-10-01T10:00:00.000Z', '19.3.1': '2026-11-10T09:00:00.000Z', '20.0.0-canary.1': '2026-11-20T00:00:00.000Z' },
  versions: { '19.0.0': {}, '19.2.0': {}, '19.3.1': {}, '20.0.0-canary.1': {} },
};
const NPM_TYPES_NODE = {
  name: '@types/node',
  'dist-tags': { latest: '26.6.6' },
  time: { '26.0.0': '2026-05-01T00:00:00.000Z', '26.6.6': '2026-11-01T00:00:00.000Z' },
  versions: { '26.0.0': {}, '26.6.6': { deprecated: 'This is a stub types definition. node provides its own type definitions.' } },
};
const RUBYGEMS_PUNDIT = [
  { number: '3.0.0.beta1', created_at: '2026-11-01T00:00:00.000Z', prerelease: true, platform: 'ruby' },
  { number: '2.5.2', created_at: '2025-09-24T12:07:13.691Z', prerelease: false, platform: 'ruby' },
  { number: '2.5.1', created_at: '2025-09-12T11:29:57.473Z', prerelease: false, platform: 'ruby' },
  { number: '2.0.0', created_at: '2018-06-01T00:00:00.000Z', prerelease: false, platform: 'ruby' },
];
const RUBYGEMS_NOKOGIRI = [
  { number: '1.19.0', created_at: '2026-10-02T00:00:00.000Z', prerelease: false, platform: 'x86_64-linux-gnu' },
  { number: '1.19.0', created_at: '2026-10-01T00:00:00.000Z', prerelease: false, platform: 'ruby' },
  { number: '1.18.10', created_at: '2026-06-01T00:00:00.000Z', prerelease: false, platform: 'arm64-darwin' },
];
const GITHUB_RUBY = [
  { tag_name: 'v4.1.0-preview1', name: '4.1.0-preview1', draft: false, prerelease: true, published_at: '2026-10-12T09:21:59Z' },
  { tag_name: 'v4.0.10', name: '4.0.10', draft: false, prerelease: false, published_at: '2026-11-18T23:35:46Z' },
  { tag_name: 'v3_4_13', name: '3.4.13', draft: false, prerelease: false, published_at: '2026-11-18T23:39:39Z' },
  { tag_name: 'v4_0_0', name: null, draft: false, prerelease: false, published_at: '2025-12-25T00:00:00Z' },
  { tag_name: 'v9.9.9', name: '9.9.9', draft: true, prerelease: false, published_at: null },
];
const GITHUB_NODE = [
  { tag_name: 'v27.0.0-alpha.0.2.0', name: '2026-11-26, Version 27.0.0-alpha.0.2.0 (Current)', draft: false, prerelease: false, published_at: '2026-11-26T08:45:39Z' },
  { tag_name: 'v26.13.1', name: '2026-11-11, Version 26.13.1 (Current)', draft: false, prerelease: false, published_at: '2026-11-11T16:44:25Z' },
  { tag_name: 'v26.0.0', name: '2026-04-21, Version 26.0.0 (Current)', draft: false, prerelease: false, published_at: '2026-04-21T00:00:00Z' },
  { tag_name: 'v24.22.3', name: '2026-11-11, Version 24.22.3 (LTS)', draft: false, prerelease: false, published_at: '2026-11-11T16:44:08Z' },
];

const SOURCES = [
  { key: 'npm-registry', kind: 'npm_registry', base_url: 'https://registry.npmjs.org/', status: 'active' },
  { key: 'rubygems', kind: 'rubygems_api', base_url: 'https://rubygems.org', status: 'active' },
  { key: 'github-releases', kind: 'github_releases', base_url: 'https://api.github.com', status: 'active' },
  { key: 'old-mirror', kind: 'npm_registry', base_url: 'https://registry.npmjs.org', status: 'retired' },
];

function fakeSources(responses: Record<string, Response | (() => Response)>) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchFn: FetchFn = async (url, init) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const reply = responses[url];
    if (!reply) return new Response('{"error":"Not found"}', { status: 404 });
    return typeof reply === 'function' ? reply() : reply;
  };
  return { fetchFn, calls };
}

const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

function clock(start = Date.parse('2026-11-29T09:00:00Z')) {
  let t = start;
  return () => new Date((t += 1000));
}

describe('radar scan', () => {
  it('records fetched facts with evidence for every authorized source and errors for everything else', async () => {
    const { fetchFn, calls } = fakeSources({
      'https://registry.npmjs.org/react': ok(NPM_REACT),
      'https://registry.npmjs.org/@types%2Fnode': ok(NPM_TYPES_NODE),
      'https://registry.npmjs.org/typescript': () => new Response('<html>busy</html>', { status: 200 }),
      'https://registry.npmjs.org/vitest': () => {
        throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND registry.npmjs.org') });
      },
      'https://rubygems.org/api/v1/versions/pundit.json': ok(RUBYGEMS_PUNDIT),
      'https://rubygems.org/api/v1/versions/nokogiri.json': ok(RUBYGEMS_NOKOGIRI),
      'https://api.github.com/repos/ruby/ruby/releases?per_page=100': ok(GITHUB_RUBY),
      'https://api.github.com/repos/nodejs/node/releases?per_page=100': ok(GITHUB_NODE),
      'https://api.github.com/repos/temporalio/cli/releases?per_page=100': () =>
        new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
    });
    const scan = await runRadarScan({
      repoDir: repoWith(REPO_FILES),
      repositoryKey: 'aeos',
      sources: SOURCES,
      fetchFn,
      now: clock(),
      scheduleOccurrenceId: '019acd7e-8a11-7c3e-9d5a-1f2e3d4c5b6a',
      occurrenceAttempt: 2,
    });

    expect(validateScan(scan)).toEqual([]);
    expect(scan).toMatchObject({ schema: 'aeos.technology-radar-scan/v1', repository_key: 'aeos', schedule_occurrence_id: '019acd7e-8a11-7c3e-9d5a-1f2e3d4c5b6a', occurrence_attempt: 2 });
    expect(scan.dependencies).toHaveLength(11);
    expect(calls.every((c) => c.headers['User-Agent'] === USER_AGENT)).toBe(true);
    expect(calls.every((c) => /^https:\/\/(registry\.npmjs\.org|rubygems\.org|api\.github\.com)\//.test(c.url))).toBe(true);

    const obs = Object.fromEntries(scan.observations.map((o) => [o.name, o]));
    expect(obs['react']).toMatchObject({
      source_key: 'npm-registry',
      source_url: 'https://registry.npmjs.org/react',
      http_status: 200,
      latest_version: '19.3.1',
      latest_released_at: '2026-11-10T09:00:00.000Z',
      latest_major_released_at: '2024-12-05T18:10:00.000Z',
      current_released_at: '2025-10-01T10:00:00.000Z',
      current_version_published: true,
      deprecated: null,
    });
    expect(obs['react']?.content_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(obs['@types/node']).toMatchObject({ deprecated: expect.stringMatching(/stub types definition/), current_version_published: true });
    expect(obs['pundit']).toMatchObject({
      source_url: 'https://rubygems.org/api/v1/versions/pundit.json',
      latest_version: '2.5.2',
      latest_major_released_at: '2018-06-01T00:00:00.000Z',
      current_released_at: null,
      current_version_published: false,
    });
    expect(obs['nokogiri']).toMatchObject({ latest_version: '1.19.0', latest_released_at: '2026-10-01T00:00:00.000Z', current_version_published: true });
    expect(obs['ruby/ruby']).toMatchObject({
      latest_version: '4.0.10',
      latest_major_released_at: '2025-12-25T00:00:00.000Z',
      current_released_at: '2026-11-18T23:39:39.000Z',
      current_version_published: true,
    });
    expect(obs['nodejs/node']).toMatchObject({ latest_version: '26.13.1', current_released_at: null, current_version_published: true });

    const errors = Object.fromEntries(scan.errors.map((e) => [e.name, e]));
    expect(errors['lodash']).toMatchObject({ http_status: 404, message: 'HTTP 404', source_url: 'https://registry.npmjs.org/lodash' });
    expect(errors['typescript']).toMatchObject({ http_status: 200, message: 'response body is not JSON' });
    expect(errors['vitest']).toMatchObject({ http_status: null, message: 'fetch failed: getaddrinfo ENOTFOUND registry.npmjs.org' });
    expect(errors['temporalio/cli']).toMatchObject({ http_status: 403, message: 'HTTP 403 (GitHub API rate limit exhausted)' });
    expect(errors['pnpm']?.http_status).toBe(404);
    expect(scan.observations.some((o) => ['lodash', 'typescript', 'vitest', 'temporalio/cli'].includes(o.name))).toBe(false);
    for (const o of scan.observations) expect(o.retrieved_at >= scan.started_at && o.retrieved_at <= scan.finished_at).toBe(true);

    expect(summarizeScan(scan)).toEqual({
      repository_key: 'aeos',
      dependencies: 11,
      observations: 6,
      errors: 5,
      by_ecosystem: {
        github: { dependencies: 3, observations: 2, errors: 1 },
        npm: { dependencies: 6, observations: 2, errors: 4 },
        rubygems: { dependencies: 2, observations: 2, errors: 0 },
      },
    });
  });

  it('never contacts a source that is not authorized or not on the canonical HTTPS host', async () => {
    const { fetchFn, calls } = fakeSources({ 'https://api.github.com/repos/ruby/ruby/releases?per_page=100': ok(GITHUB_RUBY) });
    const sources = [
      { key: 'evil-npm', kind: 'npm_registry', base_url: 'https://registry.npmjs.org.evil.example', status: 'active' },
      { key: 'plain-http', kind: 'github_releases', base_url: 'http://api.github.com', status: 'active' },
      { key: 'github-releases', kind: 'github_releases', base_url: 'https://api.github.com', status: 'active' },
    ];
    expect(selectSources(sources).refused.map((r) => r.key)).toEqual(['evil-npm', 'plain-http']);

    const scan = await runRadarScan({ repoDir: repoWith(REPO_FILES), repositoryKey: 'aeos', sources, fetchFn, now: clock() });
    expect(validateScan(scan)).toEqual([]);
    expect(calls.every((c) => c.url.startsWith('https://api.github.com/'))).toBe(true);
    const npmErrors = scan.errors.filter((e) => e.ecosystem === 'npm');
    expect(npmErrors).toHaveLength(6);
    expect(npmErrors[0]).toMatchObject({ source_key: null, source_url: null, http_status: null });
    expect(npmErrors[0]?.message).toMatch(/^no authorized npm_registry source for this company \(refused: evil-npm: npm_registry sources must be https:\/\/registry\.npmjs\.org/);
    expect(scan.errors.filter((e) => e.ecosystem === 'rubygems').map((e) => e.message)).toEqual([
      expect.stringMatching(/^no authorized rubygems_api source/),
      expect.stringMatching(/^no authorized rubygems_api source/),
    ]);
  });

  it('derives release versions from GitHub names or tags and ignores drafts and prereleases', () => {
    expect(releaseVersion({ name: '4.0.10', tag_name: 'v4.0.10' })).toBe('4.0.10');
    expect(releaseVersion({ name: null, tag_name: 'v3_4_13' })).toBe('3.4.13');
    expect(releaseVersion({ name: '2026-11-11, Version 26.13.1 (Current)', tag_name: 'v26.13.1' })).toBe('26.13.1');
    expect(releaseVersion({ name: 'Nightly', tag_name: 'nightly' })).toBeNull();
    const facts = githubFacts(GITHUB_RUBY, '3.4.12');
    expect(facts).toMatchObject({ latest_version: '4.0.10', current_released_at: null, current_version_published: null });
    expect(() => githubFacts([{ tag_name: 'v1.0.0-rc.1', name: '1.0.0-rc.1', prerelease: false, draft: false }], '1.0.0')).toThrow(/no stable release/);
  });
});

describe('repository resolution', () => {
  it('maps aeos to this monorepo and other keys only through the operator registry', () => {
    const dir = repoWith({ 'repositories.local.json': JSON.stringify({ 'invoice-utils': { path: '/repos/invoice-utils', repositoryRef: 'local/invoice-utils', verificationCommands: [['node', '--test']] } }) });
    const options = { selfRoot: '/srv/aeos', repositoriesFile: join(dir, 'repositories.local.json') };
    expect(resolveRepositoryDir('aeos', options)).toBe('/srv/aeos');
    expect(resolveRepositoryDir('invoice-utils', options)).toBe('/repos/invoice-utils');
    expect(() => resolveRepositoryDir('unknown-repo', options)).toThrow('Repository "unknown-repo" is not registered on this workflow worker.');
    expect(() => resolveRepositoryDir('../etc', options)).toThrow(/Invalid repository_key/);
    expect(() => resolveRepositoryDir(undefined, options)).toThrow(/Invalid repository_key/);
  });
});
