import { createHash } from 'node:crypto';
import type { FetchFn } from '../coreApi.ts';
import type { Ecosystem, RadarDependency } from './manifests.ts';
import { compareVersions, isStable, majorOf, matchesVersion, maxVersion, parseVersion } from './semver.ts';

/**
 * Fetches release facts from authorized public sources (ADR-0023). Only sources
 * a person authorized in core-api are used, and only on the canonical HTTPS host
 * of their kind. Every observation carries the exact URL fetched, the retrieval
 * time, the HTTP status and the SHA-256 of the response body; anything that is
 * not a parsed 2xx response becomes an error, never an observation.
 */

export type RadarSourceKind = 'npm_registry' | 'rubygems_api' | 'github_releases' | 'osv_advisories';
export type ReleaseSourceKind = Exclude<RadarSourceKind, 'osv_advisories'>;

export const CANONICAL_HOSTS: Readonly<Record<RadarSourceKind, string>> = {
  npm_registry: 'registry.npmjs.org',
  rubygems_api: 'rubygems.org',
  github_releases: 'api.github.com',
  osv_advisories: 'api.osv.dev',
};

/** The advisory source kind (ADR-0028) and the ecosystems it answers for, with OSV's ecosystem names. */
export const ADVISORY_KIND = 'osv_advisories' as const;
export const OSV_ECOSYSTEMS: Readonly<Partial<Record<Ecosystem, string>>> = { npm: 'npm', rubygems: 'RubyGems' };

export const SOURCE_KIND_FOR: Readonly<Record<Ecosystem, ReleaseSourceKind>> = {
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

export interface UpgradeMarker {
  kind: 'runtime_requirement_changed' | 'module_type_changed' | 'release_notes_breaking';
  version: string;
  detail: string;
  url: string | null;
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
  upgrade_markers: UpgradeMarker[];
}

export interface RadarScanError {
  ecosystem: Ecosystem;
  name: string;
  source_key: string | null;
  source_url: string | null;
  retrieved_at: string;
  http_status: number | null;
  message: string;
  /** Which check failed; absent means the release fetch. */
  check?: 'release' | 'advisory';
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
  | 'latest_version'
  | 'latest_released_at'
  | 'latest_major_released_at'
  | 'current_released_at'
  | 'current_version_published'
  | 'deprecated'
  | 'upgrade_markers'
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
    upgrade_markers: npmMarkers(versions?.[current], versions?.[latest], latest, current),
  };
}

/** engines.node and module type changes between the manifests of the version in use and the latest one. */
function npmMarkers(currentManifest: unknown, latestManifest: unknown, latest: string, current: string): UpgradeMarker[] {
  if (!currentManifest || !latestManifest || latest === current) return [];
  const cur = currentManifest as { engines?: { node?: unknown }; type?: unknown };
  const lat = latestManifest as { engines?: { node?: unknown }; type?: unknown };
  const markers: UpgradeMarker[] = [];
  const curNode = typeof cur.engines?.node === 'string' ? cur.engines.node : null;
  const latNode = typeof lat.engines?.node === 'string' ? lat.engines.node : null;
  if (latNode && latNode !== curNode) {
    markers.push({ kind: 'runtime_requirement_changed', version: latest, detail: truncate(`engines.node ${curNode ?? 'unspecified'} -> ${latNode}`, 300), url: null });
  }
  const curType = cur.type === 'module' ? 'module' : 'commonjs';
  const latType = lat.type === 'module' ? 'module' : 'commonjs';
  if (curType !== latType) markers.push({ kind: 'module_type_changed', version: latest, detail: `package type ${curType} -> ${latType}`, url: null });
  return markers;
}

/** Facts from the rubygems.org versions list (yanked versions are absent from it). */
export function rubygemsFacts(doc: unknown, current: string): Facts {
  if (!Array.isArray(doc)) throw new ObservationError('versions response is not a list');
  const entries = doc
    .filter(
      (e): e is { number: string; created_at?: unknown; prerelease?: unknown; ruby_version?: unknown; platform?: unknown } =>
        Boolean(e) && typeof (e as { number?: unknown }).number === 'string',
    )
    .map((e) => ({
      number: e.number,
      createdAt: isoOrNull(e.created_at),
      prerelease: e.prerelease === true || !isStable(e.number),
      rubyVersion: typeof e.ruby_version === 'string' ? e.ruby_version : null,
      platform: e.platform,
    }));
  const stable = entries.filter((e) => !e.prerelease);
  const latest = maxVersion([...new Set(stable.map((e) => e.number))]);
  if (!latest) throw new ObservationError('no stable version listed');
  const major = majorOf(latest);
  // The plain-Ruby platform build when there is one; its required_ruby_version is the gem's own.
  const requirement = (number: string) => (entries.find((e) => e.number === number && e.platform === 'ruby') ?? entries.find((e) => e.number === number))?.rubyVersion ?? null;
  const curRuby = requirement(current);
  const latRuby = requirement(latest);
  return {
    latest_version: latest,
    latest_released_at: earliest(entries.filter((e) => e.number === latest).map((e) => e.createdAt)),
    latest_major_released_at: earliest(stable.filter((e) => majorOf(e.number) === major).map((e) => e.createdAt)),
    current_released_at: earliest(entries.filter((e) => e.number === current).map((e) => e.createdAt)),
    current_version_published: entries.some((e) => e.number === current),
    deprecated: null,
    upgrade_markers:
      latest !== current && curRuby !== null && latRuby !== null && curRuby !== latRuby
        ? [{ kind: 'runtime_requirement_changed', version: latest, detail: truncate(`required ruby ${curRuby} -> ${latRuby}`, 300), url: null }]
        : [],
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
    .map((r) => ({
      version: releaseVersion(r),
      draft: r['draft'] === true,
      prerelease: r['prerelease'] === true,
      publishedAt: isoOrNull(r['published_at']),
      body: typeof r['body'] === 'string' ? r['body'] : '',
      url: typeof r['html_url'] === 'string' && r['html_url'].startsWith('https://') ? truncate(r['html_url'], 500) : null,
    }))
    .filter((r): r is { version: string; draft: boolean; prerelease: boolean; publishedAt: string | null; body: string; url: string | null } => r.version !== null && !r.draft);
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
    // Stable releases newer than the version in use whose notes mention breaking changes.
    upgrade_markers: stable
      .filter((r) => compareVersions(r.version, current) > 0 && !matchesVersion(current, r.version) && /\bbreaking\b/i.test(r.body))
      .sort((a, b) => compareVersions(a.version, b.version))
      .slice(0, 10)
      .map((r) => ({ kind: 'release_notes_breaking' as const, version: r.version, detail: 'release notes mention "breaking"', url: r.url })),
  };
}

function urlFor(source: AuthorizedSource, dependency: RadarDependency): string {
  switch (source.kind) {
    case 'osv_advisories':
      throw new ObservationError('an advisory source does not serve release facts');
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

const FACTS: Record<ReleaseSourceKind, (doc: unknown, current: string) => Facts> = {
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
    const kind = source.kind;
    if (kind === ADVISORY_KIND) throw new ObservationError('an advisory source does not serve release facts');
    body = await fetchBody(url, kind, context);
    const facts = FACTS[kind](parseJson(body), dependency.current_version);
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

// ---------------------------------------------------------------- advisories (ADR-0028)

export interface RadarAdvisory {
  id: string;
  aliases: string[];
  summary: string | null;
  published_at: string | null;
  modified_at: string | null;
  withdrawn_at: string | null;
  database_severity: string | null;
  cvss: Array<{ type: string; vector: string }>;
  ranges: Array<{ type: 'SEMVER' | 'ECOSYSTEM'; introduced: string | null; fixed: string | null; last_affected: string | null }>;
  fixed_versions: string[];
  version_listed: boolean | null;
  references: string[];
  url: string;
}

export interface AdvisoryCheck {
  ecosystem: 'npm' | 'rubygems';
  name: string;
  version: string;
  source_key: string;
  source_url: string;
  request_sha256: string;
  retrieved_at: string;
  http_status: number;
  content_sha256: string;
  advisories: RadarAdvisory[];
}

const ADVISORY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,99}$/;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
type AdvisoryRange = RadarAdvisory['ranges'][number];

/**
 * Flattens OSV range events into intervals: each `introduced` opens one, closed
 * by the next `fixed` (exclusive) or `last_affected` (inclusive); an interval
 * left open affects every later version. GIT ranges (commit hashes) are skipped.
 */
export function flattenRanges(ranges: unknown): AdvisoryRange[] {
  const intervals: AdvisoryRange[] = [];
  for (const range of Array.isArray(ranges) ? ranges : []) {
    const type = (range as { type?: unknown } | null)?.type;
    if (type !== 'SEMVER' && type !== 'ECOSYSTEM') continue;
    const events = (range as { events?: unknown }).events;
    let open: AdvisoryRange | null = null;
    for (const event of Array.isArray(events) ? events : []) {
      const e = (event ?? {}) as Record<string, unknown>;
      const introduced = e['introduced'];
      const fixed = e['fixed'];
      const lastAffected = e['last_affected'];
      if (typeof introduced === 'string') {
        if (open) intervals.push(open);
        open = { type, introduced: truncate(introduced, 64), fixed: null, last_affected: null };
      } else if (typeof fixed === 'string' && open) {
        intervals.push({ ...open, fixed: truncate(fixed, 64) });
        open = null;
      } else if (typeof lastAffected === 'string' && open) {
        intervals.push({ ...open, last_affected: truncate(lastAffected, 64) });
        open = null;
      }
    }
    if (open) intervals.push(open);
  }
  return intervals.slice(0, 50);
}

/** The fields core-api evaluates, read from one OSV vulnerability record for one package and version. */
export function advisoryFacts(vuln: unknown, osvEcosystem: string, name: string, version: string): RadarAdvisory | null {
  if (!vuln || typeof vuln !== 'object') return null;
  const v = vuln as Record<string, unknown>;
  const id = typeof v['id'] === 'string' ? v['id'] : '';
  if (!ADVISORY_ID.test(id)) return null;
  const affected = (Array.isArray(v['affected']) ? v['affected'] : []).filter((a): a is Record<string, unknown> => {
    const pkg = (a as { package?: { ecosystem?: unknown; name?: unknown } } | null)?.package;
    return Boolean(pkg) && pkg?.ecosystem === osvEcosystem && pkg?.name === name;
  });
  const ranges = affected.flatMap((a) => flattenRanges(a['ranges'])).slice(0, 50);
  const lists = affected.filter((a) => Array.isArray(a['versions'])).map((a) => strings(a['versions']));
  const severityLabel = (v['database_specific'] as { severity?: unknown } | undefined)?.severity;
  const summary = v['summary'];
  return {
    id,
    aliases: strings(v['aliases']).map((a) => truncate(a, 100)).slice(0, 20),
    summary: typeof summary === 'string' && summary.trim() !== '' ? truncate(summary.trim(), 500) : null,
    published_at: isoOrNull(v['published']),
    modified_at: isoOrNull(v['modified']),
    withdrawn_at: isoOrNull(v['withdrawn']),
    database_severity: typeof severityLabel === 'string' && severityLabel.length <= 20 ? severityLabel : null,
    cvss: (Array.isArray(v['severity']) ? v['severity'] : [])
      .filter((s): s is { type: string; score: string } => typeof (s as { type?: unknown } | null)?.type === 'string' && typeof (s as { score?: unknown }).score === 'string')
      .filter((s) => s.type.startsWith('CVSS_'))
      .slice(0, 4)
      .map((s) => ({ type: truncate(s.type, 20), vector: truncate(s.score, 300) })),
    ranges,
    fixed_versions: [...new Set(ranges.map((r) => r.fixed).filter((f): f is string => f !== null))].slice(0, 50),
    version_listed: lists.length > 0 ? lists.some((list) => list.includes(version)) : null,
    references: (Array.isArray(v['references']) ? v['references'] : [])
      .map((r) => (r as { url?: unknown } | null)?.url)
      .filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u) && u.length <= 500)
      .slice(0, 10),
    url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
  };
}

/** The versions an advisory check asks about: the lockfile's, else the version the radar reports. */
export function advisoryVersions(dependency: RadarDependency): string[] {
  return dependency.locked_versions && dependency.locked_versions.length > 0 ? dependency.locked_versions : [dependency.current_version];
}

/**
 * Queries the authorized advisory source (OSV.dev `POST /v1/query`) once per
 * version in use. Every answer is a check with request and response digests;
 * an empty list is a recorded "no known advisories". Anything that is not a
 * parsed, complete 2xx answer is an error with check "advisory". Never throws.
 */
export async function checkAdvisories(
  dependency: RadarDependency,
  source: AuthorizedSource,
  context: FetchContext,
): Promise<{ checks: AdvisoryCheck[]; errors: RadarScanError[] }> {
  const result: { checks: AdvisoryCheck[]; errors: RadarScanError[] } = { checks: [], errors: [] };
  const ecosystem = dependency.ecosystem;
  const osvEcosystem = OSV_ECOSYSTEMS[ecosystem];
  if (source.kind !== ADVISORY_KIND || !osvEcosystem || (ecosystem !== 'npm' && ecosystem !== 'rubygems')) return result;
  const url = `${source.baseUrl}/v1/query`;
  for (const version of advisoryVersions(dependency)) {
    const request = JSON.stringify({ package: { name: dependency.name, ecosystem: osvEcosystem }, version });
    let status: number | null = null;
    let retrievedAt: string | null = null;
    try {
      const response = await context.fetchFn(url, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: request,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await response.text();
      status = response.status;
      retrievedAt = context.now().toISOString();
      if (status < 200 || status > 299) throw new ObservationError(`HTTP ${status}`, status);
      let doc: unknown;
      try {
        doc = JSON.parse(text);
      } catch {
        throw new ObservationError('response body is not JSON', status);
      }
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new ObservationError('response is not an object', status);
      const body = doc as { vulns?: unknown; next_page_token?: unknown };
      if (typeof body.next_page_token === 'string' && body.next_page_token !== '') {
        throw new ObservationError('paginated advisory response (next_page_token) is not supported; nothing recorded', status);
      }
      const vulns = Array.isArray(body.vulns) ? body.vulns : [];
      if (vulns.length > 500) throw new ObservationError(`${vulns.length} advisories exceed the 500 recorded per check`, status);
      const advisories = vulns.map((vuln) => advisoryFacts(vuln, osvEcosystem, dependency.name, version)).filter((a): a is RadarAdvisory => a !== null);
      if (advisories.length !== vulns.length) throw new ObservationError('an advisory without a valid id was returned; nothing recorded', status);
      result.checks.push({
        ecosystem,
        name: dependency.name,
        version,
        source_key: source.key,
        source_url: url,
        request_sha256: sha256(request),
        retrieved_at: retrievedAt,
        http_status: status,
        content_sha256: sha256(text),
        advisories,
      });
    } catch (error) {
      result.errors.push({
        ecosystem,
        name: dependency.name,
        source_key: source.key,
        source_url: url,
        retrieved_at: retrievedAt ?? context.now().toISOString(),
        http_status: error instanceof ObservationError ? error.httpStatus : status,
        message: truncate(`advisory check ${version}: ${describeFailure(error)}`, 500),
        check: 'advisory',
      });
    }
  }
  return result;
}
