import { Link } from 'react-router';
import { useCapabilityGaps } from '../../api/queries';
import type { CapabilityGap } from '../../api/types';
import { Badge } from '../../components/Badge';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatNumber } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './EvolutionPage.module.css';

const KIND_LABELS: Record<CapabilityGap['kinds'][number], string> = {
  unmatched: 'No staffed agent',
  repeated_failure: 'Repeated failures',
};

export function CapabilityGapsPanel() {
  const gaps = useCapabilityGaps();

  return (
    <Panel
      title="Capability gaps from actual work"
      description="Detected from Work Orders, runs and independent QA outcomes. Each gap stops at the least expansive step of the ladder the evidence supports; nothing is created until a person submits and authorizes a proposal."
      flush
    >
      {gaps.isPending ? (
        <LoadingState label="Detecting capability gaps" rows={3} />
      ) : gaps.isError ? (
        <ErrorState compact error={gaps.error} resource="Capability gaps" onRetry={() => void gaps.refetch()} />
      ) : gaps.data.data.length === 0 ? (
        <EmptyState
          compact
          title="No capability gaps in recorded work"
          description={`${formatNumber(gaps.data.meta.work_orders_scanned)} Work Order(s) with required capabilities were checked; each has a staffed agent and no repeated failures.`}
        />
      ) : (
        <ul role="list" aria-label="Capability gaps">
          {gaps.data.data.map((gap) => (
            <li key={gap.id}>
              <GapCard gap={gap} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function GapCard({ gap }: { gap: CapabilityGap }) {
  const { recommendation, signals } = gap;
  const workOrderKeys = [...new Set(gap.evidence.map((item) => item.work_order_key).filter((key): key is string => Boolean(key)))];
  return (
    <article className={styles.gapCard} aria-label={`Gap ${gap.capability.key} in ${gap.company.name}`}>
      <div className={styles.cardIds}>
        <KeyText>{gap.capability.key}</KeyText>
        <span>{gap.company.name}</span>
        {gap.kinds.map((kind) => (
          <Badge key={kind} tone="warning">
            {KIND_LABELS[kind]}
          </Badge>
        ))}
        {gap.capability.registered ? null : <Badge tone="outline">Not in the capability registry</Badge>}
      </div>
      <p className={styles.muted}>
        {formatNumber(signals.open_work_orders)} open of {formatNumber(signals.work_orders)} Work Order(s) · {formatNumber(signals.failed_runs)} failed
        run(s) · {formatNumber(signals.qa_rejections)} QA rejection(s) · {formatNumber(signals.rework_requests)} rework request(s)
      </p>
      <p>
        <strong>
          Step {recommendation.step}: {recommendation.option.replaceAll('_', ' ')}
        </strong>{' '}
        — {recommendation.action}
      </p>
      <div className={styles.cardIds}>
        {recommendation.requires_proposal ? (
          <Badge tone="accent">Needs an organization change proposal ({recommendation.proposal_type?.replaceAll('_', ' ')})</Badge>
        ) : (
          <Badge tone="success">Operational action, no structural change</Badge>
        )}
        {recommendation.requires_human_authorization ? <Badge tone="warning">Human authorization required</Badge> : null}
      </div>
      {recommendation.proposal_draft ? (
        <p className={styles.muted}>
          Draft prepared with {formatNumber(recommendation.proposal_draft.interventions.length)} intervention(s). Still needed:{' '}
          {recommendation.proposal_draft.open_questions.join(' ')}
        </p>
      ) : null}
      <div className={styles.evidenceList} aria-label={`Evidence for ${gap.capability.key}`}>
        <span className={styles.muted}>Evidence:</span>
        {workOrderKeys.map((key) => (
          <Link key={key} to={paths.workOrder(key)}>
            {key}
          </Link>
        ))}
      </div>
      <details>
        <summary>Escalation ladder</summary>
        <ol className={styles.ladder}>
          {gap.ladder.map((rung) => (
            <li key={rung.step} className={rung.feasible ? styles.rungFeasible : undefined}>
              {rung.step}. {rung.option.replaceAll('_', ' ')} — {rung.feasible ? 'supported' : 'not supported'}: {rung.reason}
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}
