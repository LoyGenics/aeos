import { ExternalLink, Radar } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useCompanies } from '../../api/queries';
import { useRadarEntries, useRadarScan, useRadarScans } from '../../api/scheduling';
import type { RadarEntry, RadarRing, RadarScan } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDate, formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useSearchParamSetter } from '../../lib/useSearchParamState';
import { AdvisoriesPanel, EntryAdvisories, EntryAssessment } from './RadarInsights';
import { RadarSourcesPanel } from './RadarSourcesPanel';
import styles from './TechnologyRadarPage.module.css';

const RINGS: ReadonlyArray<{ ring: RadarRing; label: string; meaning: string; tone: BadgeTone }> = [
  { ring: 'adopt', label: 'Adopt', meaning: 'On the latest major version; keep up with routine upgrades.', tone: 'success' },
  { ring: 'trial', label: 'Trial', meaning: 'A newer major version has been out for a while; trial the upgrade.', tone: 'accent' },
  {
    ring: 'assess',
    label: 'Assess',
    meaning: 'Very new major, ahead of the source, or not comparable; assess before acting.',
    tone: 'warning',
  },
  {
    ring: 'hold',
    label: 'Hold',
    meaning: 'A confirmed security advisory affects the version in use, or it is deprecated, unpublished or unmaintained; do not expand its use.',
    tone: 'danger',
  },
];

const SCAN_STATUS_TONE: Record<RadarScan['status'], BadgeTone> = { completed: 'success', partial: 'warning', failed: 'danger' };
const SCAN_STATUS_LABEL: Record<RadarScan['status'], string> = { completed: 'Completed', partial: 'Partial', failed: 'Failed' };

const GAP_LABEL: Record<RadarEntry['version_gap'], string> = {
  none: 'Up to date',
  patch: 'Patch behind',
  minor: 'Minor behind',
  major: 'Major behind',
  ahead: 'Ahead of source',
  unknown: 'Not comparable',
};

/**
 * Technology Radar (ADR-0023): this repository's real dependencies compared with
 * the latest releases on authorized sources. Entries exist only for fetched
 * responses; rings are derived by core-api from that evidence.
 */
export function TechnologyRadarPage() {
  useDocumentTitle('Technology Radar');
  const [searchParams] = useSearchParams();
  const setParams = useSearchParamSetter();
  const companyFilter = searchParams.get('company') ?? '';
  const companies = useCompanies();
  const entries = useRadarEntries({ company: companyFilter || undefined });
  const scans = useRadarScans({ company: companyFilter || undefined });
  const scanList: RadarScan[] = scans.data ?? [];
  const latest = scanList[0];

  return (
    <>
      <PageHeader
        eyebrow="Governance & Insight"
        title="Technology Radar"
        description="The dependencies this repository actually uses, compared with the latest releases and security advisories on authorized public sources. Every entry links to the response it came from and shows how its relevance and effort were scored; nothing is adopted automatically."
      />
      <div className={styles.page}>
        <div className={styles.filterBar}>
          <SelectField
            label="Company"
            className={styles.filterField}
            value={companyFilter}
            onChange={(e) => setParams({ company: e.target.value || null })}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((company) => (
              <option key={company.key} value={company.key}>
                {company.name}
              </option>
            ))}
          </SelectField>
        </div>

        {scans.isPending || entries.isPending ? (
          <Panel>
            <LoadingState label="Loading the radar" rows={5} />
          </Panel>
        ) : scans.isError ? (
          <Panel>
            <ErrorState error={scans.error} resource="Radar scans" onRetry={() => void scans.refetch()} />
          </Panel>
        ) : entries.isError ? (
          <Panel>
            <ErrorState error={entries.error} resource="Radar entries" onRetry={() => void entries.refetch()} />
          </Panel>
        ) : !latest ? (
          <Panel>
            <EmptyState
              icon={<Radar size={20} />}
              title="No radar scan has been recorded yet"
              description={
                <>
                  Entries appear only after the workflow worker has fetched real release data from authorized sources.
                  Authorize sources below, then schedule a Technology Radar scan on the{' '}
                  <Link to={paths.schedules()}>Scheduled Operations</Link> page.
                </>
              }
            />
          </Panel>
        ) : (
          <>
            <RingBoard entries={entries.data ?? []} updating={entries.isPlaceholderData} />
            <AdvisoriesPanel companyFilter={companyFilter} />
            <LatestReport scan={latest} />
            <ScanHistory scans={scanList} />
          </>
        )}

        <RadarSourcesPanel companyFilter={companyFilter} />
      </div>
    </>
  );
}

function RingBoard({ entries, updating }: { entries: RadarEntry[]; updating: boolean }) {
  return (
    <section aria-label="Radar rings" className={[styles.rings, updating ? styles.updating : ''].join(' ')}>
      {RINGS.map(({ ring, label, meaning, tone }) => {
        const inRing = entries.filter((entry) => entry.ring === ring);
        return (
          <section key={ring} className={styles.ring} aria-label={`${label} ring`}>
            <header className={styles.ringHeader}>
              <h2 className={styles.ringTitle}>
                {label} <Badge tone={tone}>{inRing.length}</Badge>
              </h2>
              <p className={styles.ringMeaning}>{meaning}</p>
            </header>
            {inRing.length === 0 ? (
              <p className={styles.empty}>No entries in this ring.</p>
            ) : (
              <ul role="list" className={styles.entries}>
                {inRing.map((entry) => (
                  <EntryCard key={entry.id} entry={entry} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}

function EntryCard({ entry }: { entry: RadarEntry }) {
  return (
    <li className={styles.entry} aria-label={`${entry.package_name} (${entry.ecosystem})`}>
      <div className={styles.entryHead}>
        <span className={styles.packageName}>{entry.package_name}</span>
        <div className={styles.badges}>
          <Badge size="sm" tone="outline">
            {entry.ecosystem}
          </Badge>
          {entry.freshness === 'fresh' ? (
            <Badge size="sm" tone="success">
              Fresh
            </Badge>
          ) : (
            <Badge size="sm" tone="warning" title="Retrieved more than 7 days ago">
              {entry.freshness === 'stale' ? `Stale · ${entry.age_days} days` : 'Retired'}
            </Badge>
          )}
        </div>
      </div>
      <span className={styles.versions}>
        {entry.current_version} → {entry.latest_version} · {GAP_LABEL[entry.version_gap]}
      </span>
      <span className={styles.rationale}>{entry.rationale}</span>
      {entry.deprecated_message ? <span className={styles.deprecated}>Deprecated: {entry.deprecated_message}</span> : null}
      <EntryAdvisories entry={entry} />
      <EntryAssessment assessment={entry.assessment} />
      <span className={styles.evidence}>
        Latest released {formatDate(entry.latest_released_at)} · retrieved {formatDateTime(entry.retrieved_at)} from{' '}
        <a href={entry.source_url} target="_blank" rel="noreferrer noopener">
          {entry.source_key} <ExternalLink aria-hidden size={11} />
        </a>
      </span>
    </li>
  );
}

interface ReportError {
  ecosystem?: string;
  name?: string;
  message?: string;
}

function reportErrors(report: Record<string, unknown> | undefined): ReportError[] {
  const raw = report?.errors;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is ReportError => typeof item === 'object' && item !== null);
}

function LatestReport({ scan }: { scan: RadarScan }) {
  const detail = useRadarScan(scan.id);
  const errors = reportErrors(detail.data?.report);
  return (
    <Panel
      title="Latest scan report"
      description={`Repository ${scan.repository_key} · ${scan.company.name} · finished ${formatDateTime(scan.finished_at)}`}
      actions={<Badge tone={SCAN_STATUS_TONE[scan.status]}>{SCAN_STATUS_LABEL[scan.status]}</Badge>}
    >
      <dl className={styles.reportFacts} aria-label="Scan counts">
        <div>
          <dt>Dependencies found</dt>
          <dd>{scan.dependencies_found}</dd>
        </div>
        <div>
          <dt>Entries recorded</dt>
          <dd>{scan.entries_recorded}</dd>
        </div>
        <div>
          <dt>Fetch errors</dt>
          <dd>{scan.errors_count}</dd>
        </div>
        {RINGS.map(({ ring, label }) => (
          <div key={ring}>
            <dt>{label}</dt>
            <dd>{scan.ring_counts[ring]}</dd>
          </div>
        ))}
      </dl>
      {errors.length > 0 ? (
        <ul className={styles.reportErrors} aria-label="Fetch errors">
          {errors.map((error, index) => (
            <li key={`${error.ecosystem ?? ''}-${error.name ?? ''}-${index}`}>
              {[error.ecosystem, error.name].filter(Boolean).join(' ')}: {error.message ?? 'fetch failed'}
            </li>
          ))}
        </ul>
      ) : null}
      {detail.isPending ? (
        <LoadingState label="Loading report" rows={3} />
      ) : detail.isError ? (
        <ErrorState error={detail.error} resource="Scan report" compact onRetry={() => void detail.refetch()} />
      ) : (
        <pre className={styles.markdown} aria-label="Report">
          {detail.data.report_markdown}
        </pre>
      )}
    </Panel>
  );
}

function ScanHistory({ scans }: { scans: RadarScan[] }) {
  return (
    <Panel title="Scan history" flush>
      <div className={tableStyles.wrap}>
        <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Scan history">
          <thead>
            <tr>
              <th scope="col">Finished</th>
              <th scope="col">Repository</th>
              <th scope="col">Status</th>
              <th scope="col" className={tableStyles.numeric}>
                Dependencies
              </th>
              <th scope="col" className={tableStyles.numeric}>
                Entries
              </th>
              <th scope="col" className={tableStyles.numeric}>
                Errors
              </th>
              <th scope="col">Rings (A/T/As/H)</th>
              <th scope="col">Trigger</th>
            </tr>
          </thead>
          <tbody>
            {scans.map((scan) => (
              <tr key={scan.id}>
                <td data-label="Finished" className={tableStyles.nowrap}>
                  {formatDateTime(scan.finished_at)}
                </td>
                <td data-label="Repository">{scan.repository_key}</td>
                <td data-label="Status">
                  <Badge tone={SCAN_STATUS_TONE[scan.status]}>{SCAN_STATUS_LABEL[scan.status]}</Badge>
                </td>
                <td data-label="Dependencies" className={tableStyles.numeric}>
                  {scan.dependencies_found}
                </td>
                <td data-label="Entries" className={tableStyles.numeric}>
                  {scan.entries_recorded}
                </td>
                <td data-label="Errors" className={tableStyles.numeric}>
                  {scan.errors_count}
                </td>
                <td data-label="Rings">
                  {scan.ring_counts.adopt}/{scan.ring_counts.trial}/{scan.ring_counts.assess}/{scan.ring_counts.hold}
                </td>
                <td data-label="Trigger">{scan.schedule_occurrence_id ? 'Schedule' : 'Operator'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
