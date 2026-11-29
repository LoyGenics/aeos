import { Link } from 'react-router';
import { useWorkforcePerformance } from '../../api/queries';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import { costLines, formatRatio, PERFORMANCE_NOTE } from '../agents/PerformancePanel';
import styles from './EvolutionPage.module.css';

export function WorkforcePerformancePanel() {
  const performance = useWorkforcePerformance();

  return (
    <Panel title="Verified contributions" description="Agents with recorded runs, listed by handle — not ranked." flush>
      <p className={styles.panelNote}>{PERFORMANCE_NOTE}</p>
      {performance.isPending ? (
        <LoadingState label="Loading verified contributions" rows={3} />
      ) : performance.isError ? (
        <ErrorState compact error={performance.error} resource="Verified contributions" onRetry={() => void performance.refetch()} />
      ) : performance.data.length === 0 ? (
        <EmptyState compact title="No agent runs recorded" description="Contributions appear once agents run Work Orders." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Verified contributions by agent">
            <thead>
              <tr>
                <th scope="col">Agent</th>
                <th scope="col">Accepted Work Orders</th>
                <th scope="col">QA accepted / rejected runs</th>
                <th scope="col">Regressions</th>
                <th scope="col">Rework</th>
                <th scope="col">Prediction precision / recall</th>
                <th scope="col">Reviews</th>
                <th scope="col">Cost per accepted outcome</th>
                <th scope="col">Workload</th>
              </tr>
            </thead>
            <tbody>
              {performance.data.map(({ agent, performance: p }) => (
                <tr key={agent.id}>
                  <td data-label="Agent">
                    <Link to={paths.agent(agent.handle)}>{agent.display_name}</Link>
                    <span className={tableStyles.secondary}>{agent.company?.short_name ?? '—'}</span>
                  </td>
                  <td data-label="Accepted Work Orders" className={tableStyles.numeric}>
                    {formatNumber(p.accepted_work_orders.count)}
                  </td>
                  <td data-label="QA accepted / rejected runs" className={tableStyles.numeric}>
                    {formatNumber(p.qa_verified_runs.accepted)} / {formatNumber(p.qa_verified_runs.rejected)}
                  </td>
                  <td data-label="Regressions" className={tableStyles.numeric}>
                    {formatNumber(p.regressions_introduced.total)}
                  </td>
                  <td data-label="Rework" className={tableStyles.numeric}>
                    {formatNumber(p.rework_cycles)}
                  </td>
                  <td data-label="Prediction precision / recall">
                    {formatRatio(p.prediction_accuracy.precision)} / {formatRatio(p.prediction_accuracy.recall)}
                  </td>
                  <td data-label="Reviews" className={tableStyles.numeric}>
                    {formatNumber(p.independent_reviews)}
                  </td>
                  <td data-label="Cost per accepted outcome">{costLines(p).join(' · ') || '—'}</td>
                  <td data-label="Workload">
                    {formatNumber(p.workload.active_runs)} active run(s), {formatNumber(p.workload.open_work_orders)} open WO(s)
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
