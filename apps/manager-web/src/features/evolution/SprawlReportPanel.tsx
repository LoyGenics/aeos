import { useSprawlReport } from '../../api/queries';
import type { SprawlFinding, SprawlFindingType } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, formatNumber } from '../../lib/format';
import styles from './EvolutionPage.module.css';

const TYPE_LABELS: Record<SprawlFindingType, string> = {
  duplicate_capability: 'Duplicate capability',
  overlapping_role: 'Overlapping roles',
  underutilized_agent: 'Underutilized agent',
  expired_temporary_team: 'Expired temporary team',
  excessive_management_layers: 'Excessive management layers',
};

const ACTION_LABELS: Record<SprawlFinding['recommended_action'], string> = {
  merge: 'merge',
  reassign: 'reassign',
  retire: 'retire',
  flatten_hierarchy: 'flatten the hierarchy',
  dissolve_team: 'dissolve the team',
};

const SEVERITY_TONES: Record<SprawlFinding['severity'], BadgeTone> = { high: 'danger', medium: 'warning', low: 'neutral' };

/** Anti-sprawl measurement (Constitution §14.5, ADR-0037): read-only; changes go through proposals. */
export function SprawlReportPanel() {
  const report = useSprawlReport();
  return (
    <Panel
      title="Anti-sprawl report"
      description="Measured on request from the organization you can see. Findings are signals for a person to review; nothing changes unless an organization change proposal is submitted and authorized."
      flush
    >
      {report.isPending ? (
        <LoadingState label="Measuring organizational sprawl" rows={3} />
      ) : report.isError ? (
        <ErrorState compact error={report.error} resource="Anti-sprawl report" onRetry={() => void report.refetch()} />
      ) : (
        <div className={styles.sprawl}>
          <p className={styles.resultsNote}>
            Captured {formatDateTime(report.data.captured_at)} · {formatNumber(report.data.summary.active_agent_count)} active agent(s) ·
            average utilization{' '}
            {report.data.summary.average_utilization === null ? 'not measured' : report.data.summary.average_utilization.toFixed(2)}
          </p>
          <ul role="list" className={styles.sprawlCounts} aria-label="Findings by type">
            {(Object.keys(TYPE_LABELS) as SprawlFindingType[]).map((type) => (
              <li key={type}>
                <strong>{formatNumber(report.data.summary.counts_by_type[type] ?? 0)}</strong> {TYPE_LABELS[type]}
              </li>
            ))}
          </ul>
          <details className={styles.sprawlInputs}>
            <summary>How the inputs were measured</summary>
            <dl>
              {Object.entries(report.data.inputs).map(([key, text]) => (
                <div key={key}>
                  <dt>{key.replaceAll('_', ' ')}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </details>
          {report.data.findings.length === 0 ? (
            <EmptyState compact title="No sprawl found" description="No finding crossed the thresholds in the companies you can see." />
          ) : (
            <ul role="list" aria-label="Sprawl findings" className={styles.sprawlFindings}>
              {report.data.findings.map((finding, index) => (
                <li key={`${finding.type}-${finding.affected_ids.join('-')}-${index}`} className={styles.sprawlFinding}>
                  <div className={styles.cardIds}>
                    <Badge tone={SEVERITY_TONES[finding.severity]} size="sm">
                      {finding.severity}
                    </Badge>
                    <span>{TYPE_LABELS[finding.type]}</span>
                    <span>{finding.company.name}</span>
                  </div>
                  <p>{finding.detail}</p>
                  <p className={styles.resultsNote}>Suggested review: {ACTION_LABELS[finding.recommended_action]}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Panel>
  );
}
