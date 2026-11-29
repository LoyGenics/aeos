import { Award } from 'lucide-react';
import { Link } from 'react-router';
import { useAgentPerformance } from '../../api/queries';
import type { AgentPerformance } from '../../api/types';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDate, formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './PerformancePanel.module.css';

export const PERFORMANCE_NOTE =
  'Counted only from Work Orders a person accepted, independent QA outcomes, sealed predictions and recorded costs — never task counts or self-reports, and never combined into a ranking.';

export function formatRatio(value: number | null): string {
  return value === null ? 'Not assessed' : `${Math.round(value * 100)}%`;
}

/** Cost per accepted outcome, one line per measurement; actual and estimated are never added together. */
export function costLines(performance: AgentPerformance): string[] {
  return performance.cost_per_accepted_outcome
    .filter((entry) => entry.measurement !== 'unknown')
    .map((entry) =>
      entry.per_accepted_outcome === null
        ? `${entry.total ?? '—'} ${entry.currency ?? ''} ${entry.measurement} (no accepted outcome yet)`
        : `${entry.per_accepted_outcome} ${entry.currency ?? ''} ${entry.measurement}`,
    );
}

export function AgentPerformancePanel({ handle }: { handle: string }) {
  const performance = useAgentPerformance(handle);

  return (
    <Panel title="Verified contributions" description={PERFORMANCE_NOTE}>
      {performance.isPending ? (
        <LoadingState label="Loading verified contributions" rows={3} />
      ) : performance.isError ? (
        <ErrorState compact error={performance.error} resource="Verified contributions" onRetry={() => void performance.refetch()} />
      ) : (
        <PerformanceDetail performance={performance.data} />
      )}
    </Panel>
  );
}

function PerformanceDetail({ performance }: { performance: AgentPerformance }) {
  const { workload } = performance;
  const workloadLine = `${formatNumber(workload.active_assignments)} assignment(s), ${formatNumber(workload.active_runs)} active run(s), ${formatNumber(workload.open_work_orders)} open Work Order(s)`;
  if (!performance.has_verified_contributions) {
    return (
      <>
        <EmptyState
          compact
          title="No verified contributions recorded"
          description="Contributions appear after independent QA and a person accept work this agent authored or reviewed."
        />
        <p className={styles.workload}>Workload: {workloadLine}</p>
      </>
    );
  }

  const accuracy = performance.prediction_accuracy;
  const costs = costLines(performance);
  return (
    <div className={styles.detail}>
      <dl className={styles.metrics} aria-label="Verified contribution metrics">
        <Metric label="Accepted Work Orders" value={formatNumber(performance.accepted_work_orders.count)} />
        <Metric
          label="Runs accepted by independent QA"
          value={formatNumber(performance.qa_verified_runs.accepted)}
          hint={`${formatNumber(performance.qa_verified_runs.rejected)} rejected`}
        />
        <Metric
          label="Regressions introduced"
          value={formatNumber(performance.regressions_introduced.total)}
          hint={`${formatNumber(performance.regressions_introduced.open)} still open`}
        />
        <Metric label="Rework cycles" value={formatNumber(performance.rework_cycles)} />
        <Metric
          label="Prediction precision / recall"
          value={`${formatRatio(accuracy.precision)} / ${formatRatio(accuracy.recall)}`}
          hint={`${formatNumber(accuracy.assessed_effects)} assessed effect(s), ${formatNumber(accuracy.unpredicted_regressions)} unpredicted regression(s)`}
        />
        <Metric label="Independent reviews" value={formatNumber(performance.independent_reviews)} />
        <Metric label="Cost per accepted outcome" value={costs.length > 0 ? costs.join(' · ') : 'No cost recorded'} />
        <Metric label="Workload" value={workloadLine} />
      </dl>

      {performance.accepted_work_orders.work_orders.length > 0 ? (
        <div>
          <h3 className={styles.subTitle}>Accepted Work Orders</h3>
          <ul role="list" className={styles.links} aria-label="Accepted Work Orders">
            {performance.accepted_work_orders.work_orders.map((wo) => (
              <li key={wo.key}>
                <Link to={paths.workOrder(wo.key)}>{wo.key}</Link> <span className={styles.muted}>{wo.title}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h3 className={styles.subTitle}>Recognition</h3>
        {performance.achievements.length === 0 ? (
          <p className={styles.muted}>No recognition earned yet. Recognition is derived only from the metrics above.</p>
        ) : (
          <ul role="list" className={styles.achievements} aria-label="Recognition">
            {performance.achievements.map((achievement) => (
              <li key={achievement.key} className={styles.achievement}>
                <Award aria-hidden size={16} />
                <div>
                  <p className={styles.achievementTitle}>
                    {achievement.title}
                    {achievement.earned_at ? <span className={styles.muted}> · {formatDate(achievement.earned_at)}</span> : null}
                  </p>
                  <p className={styles.muted}>{achievement.description}</p>
                  <p className={styles.evidence}>
                    Evidence:{' '}
                    {achievement.evidence.map((ref, index) => (
                      <span key={`${ref.kind}-${ref.id}`}>
                        {index > 0 ? ', ' : null}
                        {ref.key ? <Link to={paths.workOrder(ref.key)}>{ref.key}</Link> : ref.kind.replaceAll('_', ' ')}
                      </span>
                    ))}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className={styles.metric}>
      <dt>{label}</dt>
      <dd className={styles.value}>{value}</dd>
      {hint ? <dd className={styles.muted}>{hint}</dd> : null}
    </div>
  );
}
