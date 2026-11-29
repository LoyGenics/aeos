import { createHash } from 'node:crypto';
import type { FetchFn } from '../coreApi.ts';
import type { Ecosystem, RadarDependency } from './manifests.ts';
import { isStable, majorOf, matchesVersion, maxVersion, parseVersion } from './semver.ts';

/**
 * Fetches release facts from authorized public sources (ADR-0023). Only sources
 * a person authorized in core-api are used, and only on the canonical HTTPS host
 * of their kind. Every observation carries the exact URL fetched, the retrieval
 * time, the HTTP status and the SHA-256 of the response body; anything that is
 * not a parsed 2xx response becomes an error, never an observation.
 */

export type RadarSourceKind = 'npm_registry' | 'rubygems_api' | 'github_releases';

export const CANONICAL_HOSTS: Readonly<Record<RadarSourceKind, string>> = {
  npm_registry: 'registry.npmjs.org',
  rubygems_api: 'rubygems.org',
  github_releases: 'api.github.com',
};

export const SOURCE_KIND_FOR: Readonly<Record<Ecosystem, RadarSourceKind>> = {
  npm: 'npm_registry',
  rubygems: 'rubygems_api',
  github: 'github_releases',
};

export const USER_AGENT = 'aeos-technology-radar';
const TIMEOUT_MS = 20_000;

export interface SourceInput {
  key: string;
  kind: string;
  base_url: string;
  status: string;
}

export interface AuthorizedSource {
  key: string;
  kind: RadarSourceKind;
  /** Normalized base URL without a trailing slash. */
  baseUrl: string;
}

export interface SourceSelection {
  selected: Partial<Record<RadarSourceKind, AuthorizedSource>>;
  refused: Array<{ key: string; reason: string }>;
}

export interface RadarObservation {
  ecosystem: Ecosystem;
  name: string;
  source_key: string;
  source_url: string;
  retrieved_at: string;
  http_status: number;
  content_sha256: string;
  latest_version: string;
  latest_released_at: string | null;
  latest_major_released_at: string | null;
  current_released_at: string | null;
  current_version_published: boolean | null;
  deprecated: string | null;
}

export interface RadarScanError {
  ecosystem: Ecosystem;
  name: string;
  source_key: string | null;
  source_url: string | null;
  retrieved_at: string;
  http_status: number | null;
  message: string;
}

export type FetchOutcome = { observation: RadarObservation } | { error: RadarScanError };

const isKind = (kind: string): kind is RadarSourceKind => Object.hasOwn(CANONICAL_HOSTS, kind);
const truncate = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** Picks one active, canonical-host HTTPS source per kind; everything else is refused with a reason. */
export function selectSources(sources: readonly SourceInput[]): SourceSelection {
  const selection: SourceSelection = { selected: {}, refused: [] };
  for (const source of sources) {
    if (source.status !== 'active') continue;
    if (!isKind(source.kind)) {
      selection.refused.push({ key: source.key, reason: `unknown source kind ${source.kind}` });
      continue;
    }
    let url: URL;
    try {
      url = new URL(source.base_url);
    } catch {
      selection.refused.push({ key: source.key, reason: 'base_url is not a URL' });
      continue;
    }
    const host = CANONICAL_HOSTS[source.kind];
    if (url.protocol !== 'https:' || url.hostname !== host || url.port !== '' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
      selection.refused.push({ key: source.key, reason: `${source.kind} sources must be https://${host} (got ${url.origin})` });
      continue;
    }
    if (selection.selected[source.kind]) continue; // first active source of a kind wins
    selection.selected[source.kind] = { key: source.key, kind: source.kind, baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}` };
  }
  return selection;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function earliest(dates: Array<string | null>): string | null {
  const valid = dates.filter((d): d is string => d !== null).sort();
  return valid[0] ?? null;
}

interface FetchedBody {
  url: string;
  status: number;
  text: string;
  retrievedAt: string;
  sha256: string;
  headers: Headers;
}

interface FetchContext {
  fetchFn: FetchFn;
  now: () => Date;
}

async function fetchBody(url: string, kind: RadarSourceKind, context: FetchContext): Promise<FetchedBody> {
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  if (kind === 'github_releases') {
    headers['Accept'] = 'application/vnd.github+json';
    headers['X-GitHub-Api-Version'] = '2022-11-28';
  }
  const response = await context.fetchFn(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await response.text();
  return {
    url,
    status: response.status,
    text,
    retrievedAt: context.now().toISOString(),
    sha256: createHash('sha256').update(text).digest('hex'),
    headers: response.headers,
  };
}

class ObservationError extends Error {
  readonly httpStatus: number | null;
  constructor(message: string, httpStatus: number | null = null) {
    super(message);
    this.name = 'ObservationError';
    this.httpStatus = httpStatus;
  }
}

function parseJson(body: FetchedBody): unknown {
  if (body.status < 200 || body.status > 299) {
    let message = `HTTP ${body.status}`;
    if ((body.status === 403 || body.status === 429) && body.headers.get('x-ratelimit-remaining') === '0') message += ' (GitHub API rate limit exhausted)';
    throw new ObservationError(message, body.status);
  }
  try {
    return JSON.parse(body.text) as unknown;
  } catch {
    throw new ObservationError('response body is not JSON', body.status);
  }
}

type Facts = Pick<
  RadarObservation,
  'latest_version' | 'latest_released_at' | 'latest_major_released_at' | 'current_released_at' | 'current_version_published' | 'deprecated'
>;

function npmUrl(base: string, name: string): string {
  const encoded = name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
  return `${base}/${encoded}`;
}

/** Facts from a full npm packument (`dist-tags`, `time`, `versions`). */
export function npmFacts(doc: unknown, current: string): Facts {
  if (!doc || typeof doc !== 'object') throw new ObservationError('packument is not an object');
  const packument = doc as { 'dist-tags'?: Record<string, unknown>; time?: Record<string, unknown>; versions?: Record<string, unknown> };
  const latest = packument['dist-tags']?.['latest'];
  if (typeof latest !== 'string' || latest.length === 0) throw new ObservationError('packument has no dist-tags.latest');
  const time = packument.time ?? {};
  const versions = packument.versions && typeof packument.versions === 'object' ? packument.versions : null;
  const latestManifest = versions?.[latest] as { deprecated?: unknown } | undefined;
  const deprecated = typeof latestManifest?.deprecated === 'string' && latestManifest.deprecated.trim() !== '' ? truncate(latestManifest.deprecated, 2000) : null;
  const major = majorOf(latest);
  const knownVersions = versions ? Object.keys(versions) : Object.keys(time).filter((k) => parseVersion(k));
  return {
    latest_version: latest,
    latest_released_at: isoOrNull(time[latest]),
    latest_major_released_at: earliest(knownVersions.filter((v) => isStable(v) && majorOf(v) === major).map((v) => isoOrNull(time[v]))),
    current_released_at: isoOrNull(time[current]),
    current_version_published: versions ? Object.hasOwn(versions, current) : null,
    deprecated,
  };
}

/** Facts from the rubygems.org versions list (yanked versions are absent from it). */
export function rubygemsFacts(doc: unknown, current: string): Facts {
  if (!Array.isArray(doc)) throw new ObservationError('versions response is not a list');
  const entries = doc
    .filter((e): e is { number: string; created_at?: unknown; prerelease?: unknown } => Boolean(e) && typeof (e as { number?: unknown }).number === 'string')
    .map((e) => ({ number: e.number, createdAt: isoOrNull(e.created_at), prerelease: e.prerelease === true || !isStable(e.number) }));
  const stable = entries.filter((e) => !e.prerelease);
  const latest = maxVersion([...new Set(stable.map((e) => e.number))]);
  if (!latest) throw new ObservationError('no stable version listed');
  const major = majorOf(latest);
  return {
    latest_version: latest,
    latest_released_at: earliest(entries.filter((e) => e.number === latest).map((e) => e.createdAt)),
    latest_major_released_at: earliest(stable.filter((e) => majorOf(e.number) === major).map((e) => e.createdAt)),
    current_released_at: earliest(entries.filter((e) => e.number === current).map((e) => e.createdAt)),
    current_version_published: entries.some((e) => e.number === current),
    deprecated: null,
  };
}

/** Release version of a GitHub release: its name when version-like, else its tag (`v1.2.3`, `v3_4_13`). */
export function releaseVersion(release: { name?: unknown; tag_name?: unknown }): string | null {
  const name = typeof release.name === 'string' ? release.name.trim().replace(/^v/, '') : '';
  if (name && parseVersion(name)) return name;
  const tag = typeof release.tag_name === 'string' ? release.tag_name.trim().replace(/^v/, '') : '';
  const normalized = /^\d+(_\d+)+$/.test(tag) ? tag.replace(/_/g, '.') : tag;
  return normalized && parseVersion(normalized) ? normalized : null;
}

function sameVersion(a: string, b: string): boolean {
  const x = parseVersion(a);
  const y = parseVersion(b);
  return Boolean(x && y && x.numbers.join('.') === y.numbers.join('.') && x.prerelease.join('.') === y.prerelease.join('.'));
}

/** Facts from one page of GitHub releases (drafts, prereleases and prerelease tags are not stable). */
export function githubFacts(doc: unknown, current: string): Facts {
  if (!Array.isArray(doc)) throw new ObservationError('releases response is not a list');
  const releases = doc
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({ version: releaseVersion(r), draft: r['draft'] === true, prerelease: r['prerelease'] === true, publishedAt: isoOrNull(r['published_at']) }))
    .filter((r): r is { version: string; draft: boolean; prerelease: boolean; publishedAt: string | null } => r.version !== null && !r.draft);
  const stable = releases.filter((r) => !r.prerelease && isStable(r.version));
  const latest = maxVersion(stable.map((r) => r.version));
  if (!latest) throw new ObservationError('no stable release listed');
  const major = majorOf(latest);
  const exact = stable.find((r) => sameVersion(r.version, current));
  return {
    latest_version: latest,
    latest_released_at: earliest(stable.filter((r) => r.version === latest).map((r) => r.publishedAt)),
    latest_major_released_at: earliest(stable.filter((r) => majorOf(r.version) === major).map((r) => r.publishedAt)),
    current_released_at: exact?.publishedAt ?? null,
    // One page of releases cannot prove a version was never released.
    current_version_published: releases.some((r) => matchesVersion(current, r.version)) ? true : null,
    deprecated: null,
  };
}

function urlFor(source: AuthorizedSource, dependency: RadarDependency): string {
  switch (source.kind) {
    case 'npm_registry':
      return npmUrl(source.baseUrl, dependency.name);
    case 'rubygems_api':
      return `${source.baseUrl}/api/v1/versions/${encodeURIComponent(dependency.name)}.json`;
    case 'github_releases': {
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(dependency.name)) throw new ObservationError(`not an owner/repo name: ${dependency.name}`);
      const [owner, repo] = dependency.name.split('/') as [string, string];
      return `${source.baseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=100`;
    }
  }
}

const FACTS: Record<RadarSourceKind, (doc: unknown, current: string) => Facts> = {
  npm_registry: npmFacts,
  rubygems_api: rubygemsFacts,
  github_releases: githubFacts,
};

function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return `timed out after ${TIMEOUT_MS / 1000}s`;
  const cause = error.cause instanceof Error ? `: ${error.cause.message}` : '';
  return `${error.message}${cause}`;
}

/** Fetches one dependency from its authorized source; never throws. */
export async function observe(dependency: RadarDependency, source: AuthorizedSource, context: FetchContext): Promise<FetchOutcome> {
  let url: string | null = null;
  let body: FetchedBody | null = null;
  try {
    url = urlFor(source, dependency);
    body = await fetchBody(url, source.kind, context);
    const facts = FACTS[source.kind](parseJson(body), dependency.current_version);
    return {
      observation: {
        ecosystem: dependency.ecosystem,
        name: dependency.name,
        source_key: source.key,
        source_url: url,
        retrieved_at: body.retrievedAt,
        http_status: body.status,
        content_sha256: body.sha256,
        ...facts,
      },
    };
  } catch (error) {
    const httpStatus = error instanceof ObservationError ? error.httpStatus : (body?.status ?? null);
    const reason = describeFailure(error);
    return {
      error: {
        ecosystem: dependency.ecosystem,
        name: dependency.name,
        source_key: source.key,
        source_url: url,
        retrieved_at: body?.retrievedAt ?? context.now().toISOString(),
        http_status: httpStatus,
        message: truncate(reason || 'fetch failed', 500),
      },
    };
  }
}
