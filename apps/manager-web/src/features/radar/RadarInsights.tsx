import { ExternalLink, ShieldAlert } from 'lucide-react';
import { useRadarAdvisories } from '../../api/scheduling';
import type { RadarAdvisorySeverity, RadarAssessment, RadarEntry, RadarScoreComponent } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDate } from '../../lib/format';
import styles from './TechnologyRadarPage.module.css';

export const SEVERITY_TONE: Record<RadarAdvisorySeverity, BadgeTone> = {
  critical: 'danger',
  high: 'danger',
  moderate: 'warning',
  low: 'neutral',
  unknown: 'outline',
};

const RANGE_CHECK_LABEL: Record<string, string> = {
  in_range: 'version inside a recorded affected range',
  listed: "version in the source's affected list",
  not_confirmed: 'reported, but the recorded ranges do not confirm this version',
  withdrawn: 'withdrawn by the source',
};

const EFFORT_TONE: Record<RadarAssessment['upgrade_effort']['level'], BadgeTone> = {
  none: 'success',
  low: 'neutral',
  medium: 'warning',
  high: 'danger',
  unknown: 'outline',
};

/** Advisories on an entry card: what the advisory source said, or that nothing was checked. */
export function EntryAdvisories({ entry }: { entry: RadarEntry }) {
  if (!entry.advisory_check) {
    return <span className={styles.evidence}>Security advisories: not checked in this scan (no advisory source, or the query failed).</span>;
  }
  if (entry.advisories.length === 0) {
    return (
      <span className={styles.evidence}>
        No known advisories for {entry.advisory_check.versions_checked.join(', ')} ({entry.advisory_check.source_key}, retrieved{' '}
        {formatDate(entry.advisory_check.retrieved_at)}).
      </span>
    );
  }
  return (
    <ul className={styles.advisoryList} aria-label={`Advisories for ${entry.package_name}`}>
      {entry.advisories.map((advisory) => (
        <li key={advisory.id} className={styles.advisoryItem}>
          <Badge size="sm" tone={advisory.affects_version ? SEVERITY_TONE[advisory.severity] : 'outline'}>
            {advisory.severity}
          </Badge>{' '}
          <a href={advisory.advisory_url} target="_blank" rel="noreferrer noopener">
            {advisory.advisory_id} <ExternalLink aria-hidden size={11} />
          </a>{' '}
          <span className={styles.evidence}>
            {advisory.version}: {RANGE_CHECK_LABEL[advisory.range_check] ?? advisory.range_check}
            {advisory.fixed_versions.length > 0 ? `; fixed in ${advisory.fixed_versions.slice(0, 3).join(', ')}` : '; no fixed version recorded'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function ComponentRows({ components }: { components: RadarScoreComponent[] }) {
  return (
    <ul className={styles.scoreList}>
      {components.map((component) => (
        <li key={component.factor}>
          <span className={styles.scoreFactor}>{component.factor.replace(/_/g, ' ')}</span>{' '}
          <span className={styles.scorePoints}>
            {component.max_points === 0 ? 'not measured' : `${component.points}/${component.max_points}`}
          </span>{' '}
          <span className={styles.evidence}>{component.input}</span>
        </li>
      ))}
    </ul>
  );
}

/** Relevance, urgency, expected value and effort with every input; never a bare number. */
export function EntryAssessment({ assessment }: { assessment: RadarAssessment | null }) {
  if (!assessment) return <span className={styles.evidence}>No assessment recorded (entry predates ADR-0028).</span>;
  const effort = assessment.upgrade_effort;
  return (
    <details className={styles.assessment}>
      <summary>
        Expected value <strong>{assessment.expected_value.score}</strong> · relevance {assessment.relevance.score} · urgency{' '}
        {assessment.urgency.score} ·{' '}
        <Badge size="sm" tone={EFFORT_TONE[effort.level]}>
          effort {effort.level}
        </Badge>
      </summary>
      <div className={styles.assessmentBody}>
        <p className={styles.evidence}>
          Expected value = {assessment.expected_value.rule}. Urgency basis: {assessment.urgency.basis}.
        </p>
        <h4 className={styles.assessmentHeading}>Relevance ({assessment.relevance.score}/100)</h4>
        <ComponentRows components={assessment.relevance.components} />
        <h4 className={styles.assessmentHeading}>Upgrade effort ({effort.points} points)</h4>
        {effort.components.length === 0 ? (
          <p className={styles.evidence}>No effort signals recorded.</p>
        ) : (
          <ComponentRows components={effort.components} />
        )}
      </div>
    </details>
  );
}

/** Every current advisory for the versions in use, most severe first. */
export function AdvisoriesPanel({ companyFilter }: { companyFilter: string }) {
  const advisories = useRadarAdvisories({ company: companyFilter || undefined });
  const rows = advisories.data ?? [];
  return (
    <Panel
      title="Security advisories"
      description="Advisories an authorized advisory source returned for the exact versions in use. Severity comes from the source database's label, else the CVSS v3 base score; only advisories whose recorded ranges confirm the version put an entry on hold."
      flush
    >
      {advisories.isPending ? (
        <LoadingState label="Loading advisories" rows={3} />
      ) : advisories.isError ? (
        <ErrorState error={advisories.error} resource="Advisories" compact onRetry={() => void advisories.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert size={20} />}
          title="No advisories recorded"
          description="Either no scan has queried an authorized advisory source yet, or it returned none for the versions in use. Entries say which of the two applies."
        />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Security advisories">
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Advisory</th>
                <th scope="col">Dependency</th>
                <th scope="col">Affects version</th>
                <th scope="col">Fixed in</th>
                <th scope="col">Evidence</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td data-label="Severity">
                    <Badge tone={SEVERITY_TONE[row.severity]}>{row.severity}</Badge>
                    <span className={styles.evidence}>
                      {' '}
                      {row.severity_basis === 'database'
                        ? `label ${row.database_severity ?? ''}`
                        : row.severity_basis === 'cvss_v3'
                          ? `CVSS ${row.cvss_score ?? ''}`
                          : 'no usable severity'}
                    </span>
                  </td>
                  <td data-label="Advisory">
                    <a href={row.advisory_url} target="_blank" rel="noreferrer noopener">
                      {row.advisory_id}
                    </a>
                    {row.summary ? <span className={styles.evidence}> {row.summary}</span> : null}
                  </td>
                  <td data-label="Dependency">
                    {row.ecosystem} <span className={styles.packageName}>{row.package_name}</span> {row.version}
                  </td>
                  <td data-label="Affects version">{row.affects_version ? 'Yes' : (RANGE_CHECK_LABEL[row.range_check] ?? row.range_check)}</td>
                  <td data-label="Fixed in">{row.fixed_versions.length > 0 ? row.fixed_versions.slice(0, 3).join(', ') : 'none recorded'}</td>
                  <td data-label="Evidence" className={styles.evidence}>
                    {row.source_key} · {formatDate(row.retrieved_at)} · sha256 {row.content_sha256.slice(0, 12)}…
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
