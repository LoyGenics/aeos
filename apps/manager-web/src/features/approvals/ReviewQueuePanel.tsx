import { Check, CircleAlert, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useExperienceEpisodes, useTransitionWorkOrder, useWorkOrders } from '../../api/queries';
import type { ExperienceEpisodeRecord, WorkOrderSummary } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { ErrorState } from '../../components/States';
import { formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import { formatProblemError, riskLevelTone } from '../work/workFormat';
import styles from './ApprovalsPage.module.css';

const QA_LABEL: Record<ExperienceEpisodeRecord['outcome_status'], string> = {
  accepted: 'QA accepted',
  rejected: 'QA rejected',
  abandoned: 'Run abandoned',
  partially_resolved: 'QA partially resolved',
};

const QA_TONE: Record<ExperienceEpisodeRecord['outcome_status'], BadgeTone> = {
  accepted: 'success',
  rejected: 'danger',
  abandoned: 'warning',
  partially_resolved: 'warning',
};

/**
 * Work Orders in `review` wait for a person to accept them or send them back. That
 * is a lifecycle transition, not an approval record, so without this panel the
 * Approvals page looked empty while work was waiting for its reviewer.
 */
export function ReviewQueuePanel() {
  const review = useWorkOrders({ state: 'review' });
  const items: WorkOrderSummary[] = Array.isArray(review.data) ? review.data : [];

  if (review.isError) {
    return (
      <Panel title="Work Orders awaiting review">
        <ErrorState error={review.error} resource="Work Orders awaiting review" onRetry={() => void review.refetch()} />
      </Panel>
    );
  }
  if (items.length === 0) return null;

  return (
    <Panel
      title="Work Orders awaiting review"
      description="AI agents finished these Work Orders and independent QA checked them. Accept the work, or send it back for rework. Agents never accept their own work."
    >
      <ul role="list" aria-label="Work Orders awaiting review" className={styles.cards}>
        {items.map((workOrder) => (
          <ReviewItem key={workOrder.id} workOrder={workOrder} />
        ))}
      </ul>
    </Panel>
  );
}

function ReviewItem({ workOrder }: { workOrder: WorkOrderSummary }) {
  const transition = useTransitionWorkOrder(workOrder.key);
  const episodes = useExperienceEpisodes({ work_order_id: workOrder.id });
  const [submitting, setSubmitting] = useState<'accept' | 'request_rework' | null>(null);
  const latest: ExperienceEpisodeRecord | undefined = Array.isArray(episodes.data) ? episodes.data[0] : undefined;
  const problem = transition.isError ? formatProblemError(transition.error, 'The Work Order could not be updated.') : null;

  const act = (event: 'accept' | 'request_rework') => {
    if (transition.isPending) return;
    setSubmitting(event);
    transition.mutate(
      {
        event,
        reason:
          event === 'request_rework'
            ? latest?.outcome_status === 'rejected'
              ? 'Independent QA rejected the revision.'
              : 'Sent back for rework from the review queue.'
            : null,
      },
      { onSettled: () => setSubmitting(null) },
    );
  };

  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.cardTitleGroup}>
          <div className={styles.badges}>
            <Badge tone="warning">Awaiting review</Badge>
            <Badge tone={riskLevelTone(workOrder.risk_classification)}>{workOrder.risk_classification} risk</Badge>
            {latest ? <Badge tone={QA_TONE[latest.outcome_status]}>{QA_LABEL[latest.outcome_status]}</Badge> : null}
          </div>
          <div className={styles.subjectLine}>
            <Link to={paths.workOrder(workOrder.key)}>
              <KeyText>{workOrder.key}</KeyText>
            </Link>
            <span>{workOrder.title}</span>
          </div>
        </div>
        <div className={styles.meta}>
          <span>{workOrder.company.name}</span>
          <span>Updated {formatDateTime(workOrder.updated_at)}</span>
        </div>
      </div>

      {latest?.outcome_status === 'rejected' ? (
        <div className={styles.ruleNote}>
          <CircleAlert aria-hidden size={14} />
          <span>Independent QA rejected this revision. Open the Work Order for the evidence before accepting it.</span>
        </div>
      ) : null}

      <div className={styles.resolveBox}>
        {problem ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <div className={styles.alertBody}>
              <span className={styles.alertTitle}>{problem.title}</span>
              {problem.detail ? <span>{problem.detail}</span> : null}
            </div>
          </div>
        ) : null}
        <div className={styles.resolveActions}>
          <Button variant="primary" disabled={transition.isPending} onClick={() => act('accept')}>
            <Check aria-hidden size={15} />
            {submitting === 'accept' ? 'Accepting…' : 'Accept'}
          </Button>
          <Button variant="secondary" disabled={transition.isPending} onClick={() => act('request_rework')}>
            <RotateCcw aria-hidden size={15} />
            {submitting === 'request_rework' ? 'Sending back…' : 'Request rework'}
          </Button>
        </div>
      </div>
    </li>
  );
}
