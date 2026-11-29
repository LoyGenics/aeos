import type { CoreApiClient, FetchFn, ScheduleOccurrenceRecord } from '../coreApi.ts';
import { loadRepositoryRegistry } from '../dispatcher.ts';
import { discoverDependencies, type RadarDependency } from './manifests.ts';
import {
  ADVISORY_KIND,
  checkAdvisories,
  observe,
  selectSources,
  SOURCE_KIND_FOR,
  type AdvisoryCheck,
  type RadarObservation,
  type RadarScanError,
  type SourceInput,
} from './sources.ts';

/**
 * Technology Radar scan (ADR-0023): discovers what a repository depends on and
 * asks authorized public sources what is current, producing an
 * `aeos.technology-radar-scan/v1` document of facts. core-api derives gaps,
 * rings and rationale from it; the scanner never assigns a ring.
 *
 * ADR-0028: when the company authorized an advisory source (OSV.dev), every npm
 * and RubyGems dependency is also checked for security advisories at the
 * versions in use; core-api derives severity and whether they affect the version.
 */

export const TECHNOLOGY_RADAR_SCAN_SCHEMA = 'aeos.technology-radar-scan/v1';
/** Repository key for the monorepo this worker runs from. */
export const SELF_REPOSITORY_KEY = 'aeos';
const REPOSITORY_KEY = /^[a-z0-9][a-z0-9._-]{0,62}$/;
const DEFAULT_CONCURRENCY = 4;

export interface TechnologyRadarScan {
  schema: typeof TECHNOLOGY_RADAR_SCAN_SCHEMA;
  repository_key: string;
  schedule_occurrence_id: string | null;
  occurrence_attempt: number | null;
  started_at: string;
  finished_at: string;
  dependencies: RadarDependency[];
  observations: RadarObservation[];
  errors: RadarScanError[];
  advisory_checks: AdvisoryCheck[];
}

export interface RunRadarScanOptions {
  repoDir: string;
  repositoryKey: string;
  /** Sources from GET /technology_radar/sources for the company; only active, canonical ones are used. */
  sources: readonly SourceInput[];
  fetchFn?: FetchFn;
  now?: () => Date;
  scheduleOccurrenceId?: string | null;
  occurrenceAttempt?: number | null;
  concurrency?: number;
}

async function pool<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T);
    }
  });
  await Promise.all(lanes);
  return results;
}

export async function runRadarScan(options: RunRadarScanOptions): Promise<TechnologyRadarScan> {
  const now = options.now ?? (() => new Date());
  const fetchFn: FetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
  const startedAt = now().toISOString();
  const dependencies = discoverDependencies(options.repoDir);
  const { selected, refused } = selectSources(options.sources);
  const refusedNote = refused.length > 0 ? ` (refused: ${refused.map((r) => `${r.key}: ${r.reason}`).join('; ')})` : '';

  const advisorySource = selected[ADVISORY_KIND];
  const outcomes = await pool(dependencies, options.concurrency ?? DEFAULT_CONCURRENCY, async (dependency) => {
    const advisories = advisorySource ? await checkAdvisories(dependency, advisorySource, { fetchFn, now }) : { checks: [], errors: [] };
    const kind = SOURCE_KIND_FOR[dependency.ecosystem];
    const source = selected[kind];
    if (!source) {
      const error: RadarScanError = {
        ecosystem: dependency.ecosystem,
        name: dependency.name,
        source_key: null,
        source_url: null,
        retrieved_at: now().toISOString(),
        http_status: null,
        message: `no authorized ${kind} source for this company${refusedNote}`.slice(0, 500),
      };
      return { error, advisories };
    }
    return { ...(await observe(dependency, source, { fetchFn, now })), advisories };
  });

  return {
    schema: TECHNOLOGY_RADAR_SCAN_SCHEMA,
    repository_key: options.repositoryKey,
    schedule_occurrence_id: options.scheduleOccurrenceId ?? null,
    occurrence_attempt: options.occurrenceAttempt ?? null,
    started_at: startedAt,
    finished_at: now().toISOString(),
    dependencies,
    observations: outcomes.flatMap((o) => ('observation' in o && o.observation ? [o.observation] : [])),
    errors: outcomes.flatMap((o) => [...('error' in o && o.error ? [o.error] : []), ...o.advisories.errors]),
    advisory_checks: outcomes.flatMap((o) => o.advisories.checks),
  };
}

/**
 * Resolves a repository key to a local directory: `aeos` is this worker's own
 * monorepo, anything else must be in the operator's registry file. Paths never
 * come from core-api or the web (ADR-0017).
 */
export function resolveRepositoryDir(repositoryKey: unknown, options: { selfRoot: string; repositoriesFile: string }): string {
  if (typeof repositoryKey !== 'string' || !REPOSITORY_KEY.test(repositoryKey)) {
    throw new Error(`Invalid repository_key ${JSON.stringify(repositoryKey)} in the schedule target.`);
  }
  if (repositoryKey === SELF_REPOSITORY_KEY) return options.selfRoot;
  const entry = loadRepositoryRegistry(options.repositoriesFile)[repositoryKey];
  if (!entry) throw new Error(`Repository "${repositoryKey}" is not registered on this workflow worker.`);
  return entry.path;
}

export interface RadarScannerDeps {
  coreApi: CoreApiClient;
  selfRoot: string;
  repositoriesFile: string;
  fetchFn?: FetchFn;
  now?: () => Date;
}

/** Builds the scan of a leased technology_radar_scan occurrence (sources come from core-api for its company). */
export function createRadarScanner(deps: RadarScannerDeps) {
  return async (occurrence: ScheduleOccurrenceRecord): Promise<TechnologyRadarScan> => {
    const repositoryKey = occurrence.target['repository_key'];
    const repoDir = resolveRepositoryDir(repositoryKey, deps);
    const sources = await deps.coreApi.listRadarSources(occurrence.company.key);
    return runRadarScan({
      repoDir,
      repositoryKey: repositoryKey as string,
      sources,
      scheduleOccurrenceId: occurrence.id,
      occurrenceAttempt: occurrence.attempts,
      ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
  };
}

/** Counts for logs and the CLI. */
export function summarizeScan(scan: TechnologyRadarScan) {
  const byEcosystem: Record<string, { dependencies: number; observations: number; errors: number }> = {};
  const bump = (ecosystem: string, field: 'dependencies' | 'observations' | 'errors') => {
    byEcosystem[ecosystem] ??= { dependencies: 0, observations: 0, errors: 0 };
    byEcosystem[ecosystem][field] += 1;
  };
  scan.dependencies.forEach((d) => bump(d.ecosystem, 'dependencies'));
  scan.observations.forEach((o) => bump(o.ecosystem, 'observations'));
  scan.errors.forEach((e) => bump(e.ecosystem, 'errors'));
  return {
    repository_key: scan.repository_key,
    dependencies: scan.dependencies.length,
    observations: scan.observations.length,
    errors: scan.errors.length,
    by_ecosystem: byEcosystem,
    advisory_checks: scan.advisory_checks.length,
    advisories_returned: scan.advisory_checks.reduce((sum, check) => sum + check.advisories.length, 0),
    advisory_errors: scan.errors.filter((e) => e.check === 'advisory').length,
  };
}
