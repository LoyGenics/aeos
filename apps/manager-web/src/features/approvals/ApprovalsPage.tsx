import { BadgeCheck, Check, CircleAlert, ShieldAlert, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { isApiError, isUnavailableError } from '../../api/client';
import { useApprovals, useResolveApproval } from '../../api/queries';
import type { Approval } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, shortHash } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useSearchParamSetter } from '../../lib/useSearchParamState';
import styles from './ApprovalsPage.module.css';
import { ReviewQueuePanel } from './ReviewQueuePanel';
import { StandingPoliciesPanel } from './StandingPoliciesPanel';

type ApprovalFilter = 'pending' | 'approved' | 'rejected' | 'all';

const FILTER_OPTIONS: readonly { value: ApprovalFilter; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
] as const;

function parseFilter(raw: string | null): ApprovalFilter {
  if (raw === 'approved' || raw === 'rejected' || raw === 'all' || raw === 'pending') return raw;
  return 'pending';
}

function statusTone(status: Approval['status']): BadgeTone {
  switch (status) {
    case 'pending':
      return 'warning';
    case 'approved':
      return 'success';
    case 'rejected':
      return 'danger';
  }
}

const statusLabel: Record<Approval['status'], string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
};

function describeResolveError(error: unknown): { title: string; detail: string | null } {
  if (isUnavailableError(error)) {
    return {
      title: 'Core API unavailable',
      detail: 'Could not reach the AEOS Core API to resolve this approval.',
    };
  }
  if (isApiError(error)) {
    return {
      title: error.problem.title,
      detail: error.problem.detail ?? `Request rejected with HTTP ${error.status}.`,
    };
  }
  return {
    title: 'Approval resolution failed',
    detail: error instanceof Error ? error.message : 'An unexpected error occurred.',
  };
}

export function ApprovalsPage() {
  useDocumentTitle('Approvals');
  const [searchParams] = useSearchParams();
  const setParams = useSearchParamSetter();
  const filter = parseFilter(searchParams.get('status'));

  const approvals = useApprovals({
    status: filter === 'all' ? undefined : filter,
  });

  const items: Approval[] = Array.isArray(approvals.data) ? approvals.data : [];

  return (
    <>
      <PageHeader
        eyebrow="Governance & Insight"
        title="Approvals"
        description="Authorization gates for Work Orders and organizational change proposals. Approvals marked for independent review enforce the non-self-approval rule."
      />

      <ReviewQueuePanel />

      <StandingPoliciesPanel />

      <div className={styles.filterBar}>
        <div className={styles.tabs} role="group" aria-label="Filter approvals by status">
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={styles.tab}
              aria-pressed={filter === option.value}
              onClick={() => setParams({ status: option.value === 'pending' ? null : option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {approvals.isPending ? (
        <Panel>
          <LoadingState label="Loading approvals" rows={6} />
        </Panel>
      ) : approvals.isError ? (
        <Panel>
          <ErrorState error={approvals.error} resource="Approvals" onRetry={() => void approvals.refetch()} />
        </Panel>
      ) : items.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<BadgeCheck size={20} />}
            title={filter === 'all' ? 'No approvals recorded' : `No ${filter} approvals`}
            description={
              filter === 'pending'
                ? 'All authorization gates are currently resolved.'
                : 'Try switching to another status filter.'
            }
          />
        </Panel>
      ) : (
        <ul
          role="list"
          className={[styles.cards, approvals.isPlaceholderData ? styles.updating : ''].join(' ')}
          aria-busy={approvals.isFetching}
        >
          {items.map((approval) => (
            <ApprovalCard key={approval.id} approval={approval} />
          ))}
        </ul>
      )}
    </>
  );
}

function ApprovalCard({ approval }: { approval: Approval }) {
  const resolveApproval = useResolveApproval();
  const [note, setNote] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState<'approved' | 'rejected' | null>(null);
  const noteId = useId();

  const handleDecision = (decision: 'approved' | 'rejected') => {
    if (resolveApproval.isPending) return;
    setSubmittingDecision(decision);
    resolveApproval.mutate(
      {
        id: approval.id,
        decision,
        resolution_note: note.trim() || undefined,
      },
      {
        onSuccess: () => {
          setNote('');
          setSubmittingDecision(null);
        },
        onError: () => {
          setSubmittingDecision(null);
        },
      },
    );
  };

  const problem = resolveApproval.isError ? describeResolveError(resolveApproval.error) : null;

  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.cardTitleGroup}>
          <div className={styles.badges}>
            <Badge tone={statusTone(approval.status)}>{statusLabel[approval.status]}</Badge>
            <Badge tone="outline">{approval.kind}</Badge>
            {approval.resolved_by_policy_id ? <Badge tone="accent">Standing policy</Badge> : null}
            {approval.independent_review_required ? (
              <Badge tone="warning">
                <ShieldAlert aria-hidden size={12} />
                Independent review required
              </Badge>
            ) : null}
          </div>

          <div className={styles.subjectLine}>
            <span>{approval.subject_type}</span>
            {approval.work_order_key ? (
              <Link to={paths.workOrder(approval.work_order_key)}>
                <KeyText>{approval.work_order_key}</KeyText>
              </Link>
            ) : (
              <KeyText>{shortHash(approval.subject_id, 12)}</KeyText>
            )}
          </div>
        </div>

        <div className={styles.meta}>
          <span>Requested {formatDateTime(approval.requested_at)}</span>
          {approval.resolved_at ? <span>Resolved {formatDateTime(approval.resolved_at)}</span> : null}
        </div>
      </div>

      {approval.independent_review_required && approval.status === 'pending' ? (
        <div className={styles.ruleNote}>
          <ShieldAlert aria-hidden size={14} />
          <span>Non-self-approval rule: the author who submitted this item cannot approve or reject it.</span>
        </div>
      ) : null}

      {approval.status === 'pending' ? (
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

          <div className={styles.resolveRow}>
            <div className={[fieldStyles.field, styles.noteField].join(' ')}>
              <label htmlFor={noteId} className={fieldStyles.label}>
                Resolution note
              </label>
              <input
                id={noteId}
                className={fieldStyles.input}
                type="text"
                placeholder="Rationale or review evidence reference"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                disabled={resolveApproval.isPending}
              />
            </div>

            <div className={styles.resolveActions}>
              <Button
                variant="primary"
                disabled={resolveApproval.isPending}
                onClick={() => handleDecision('approved')}
              >
                <Check aria-hidden size={15} />
                {submittingDecision === 'approved' ? 'Approving…' : 'Approve'}
              </Button>
              <Button
                variant="secondary"
                disabled={resolveApproval.isPending}
                onClick={() => handleDecision('rejected')}
              >
                <X aria-hidden size={15} />
                {submittingDecision === 'rejected' ? 'Rejecting…' : 'Reject'}
              </Button>
            </div>
          </div>
        </div>
      ) : approval.resolution_note ? (
        <p className={styles.resolvedNote}>
          <strong>Resolution note:</strong> {approval.resolution_note}
        </p>
      ) : null}
    </li>
  );
}
