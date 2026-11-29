import { CircleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  useCompanies,
  useCustomerRequest,
  useDeliverCustomerRequest,
  useRecordCustomerAcceptance,
  useSession,
  useTransitionCustomerRequest,
} from '../../api/queries';
import type { CustomerRequestDetail } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { Stat, StatGrid } from '../../components/Stat';
import { ErrorState, LoadingState } from '../../components/States';
import { formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { formatProblemError, workOrderStateLabel } from '../work/workFormat';
import {
  blockerKindLabel,
  customerRequestStateLabel,
  customerRequestStateTone,
  derivedStatusLabel,
  derivedStatusTone,
  eventLabel,
  isHttpUrl,
  priorityLabel,
  priorityTone,
} from './customerFormat';
import styles from './CustomerRequests.module.css';
import { PlanDecisionPanel, PlanEditorPanel, PlanHistoryPanel, WorkItemsPanel } from './PlanPanels';

const PLANNABLE_STATES = ['analyzing', 'planned', 'in_delivery'];

export function CustomerRequestDetailPage() {
  const { key } = useParams();
  const request = useCustomerRequest(key);
  useDocumentTitle(request.data ? `${request.data.key} · ${request.data.title}` : 'Customer request');

  if (request.isPending) return <LoadingState label="Loading customer request" rows={8} />;
  if (request.isError) {
    return <ErrorState error={request.error} resource="Customer request" onRetry={() => void request.refetch()} />;
  }
  return <CustomerRequestView request={request.data} />;
}

function ProblemAlert({ error }: { error: unknown }) {
  const problem = formatProblemError(error);
  return (
    <div className={styles.alert} role="alert">
      <CircleAlert aria-hidden size={16} />
      <div className={styles.alertBody}>
        <span className={styles.alertTitle}>{problem.title}</span>
        {problem.detail ? <span>{problem.detail}</span> : null}
      </div>
    </div>
  );
}

function CustomerRequestView({ request }: { request: CustomerRequestDetail }) {
  const session = useSession();
  const companies = useCompanies();
  const principalId = session.data?.principal.id;
  const draft = request.plans.find((plan) => plan.status === 'draft') ?? null;

  return (
    <>
      <PageHeader
        breadcrumbs={<Breadcrumbs items={[{ label: 'Customer Requests', to: paths.customerRequests() }, { label: request.key }]} />}
        eyebrow={`Customer request ${request.key}`}
        title={request.title}
        description={`From ${request.requester_name}${request.requester_organization ? `, ${request.requester_organization}` : ''} to ${request.company.name}${request.requesting_company ? ` on behalf of ${request.requesting_company.name}` : ''}.`}
      >
        <div className={styles.badges}>
          <Badge tone={customerRequestStateTone(request.state)}>{customerRequestStateLabel[request.state]}</Badge>
          <Badge tone={priorityTone(request.priority)}>{priorityLabel[request.priority]}</Badge>
          <Badge tone={derivedStatusTone(request.rollup.derived_status)}>{derivedStatusLabel[request.rollup.derived_status]}</Badge>
        </div>
      </PageHeader>

      <StateActions request={request} />

      <div className={styles.twoColumns}>
        <RequestSummary request={request} />
        <ProgressPanel request={request} />
      </div>

      <WorkItemsPanel request={request} />
      {draft ? <PlanDecisionPanel request={request} plan={draft} principalId={principalId} /> : null}
      {!draft && PLANNABLE_STATES.includes(request.state) ? <PlanEditorPanel request={request} companies={companies.data ?? []} /> : null}
      <DeliveryPanel request={request} />
      <PlanHistoryPanel plans={request.plans} />
      <LedgerPanel request={request} />
    </>
  );
}

function StateActions({ request }: { request: CustomerRequestDetail }) {
  const transition = useTransitionCustomerRequest(request.key);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const canStartAnalysis = request.state === 'received';
  const canStartDelivery = request.state === 'planned';
  const canDecline = ['received', 'analyzing', 'planned'].includes(request.state);
  if (!canStartAnalysis && !canStartDelivery && !canDecline) return null;

  return (
    <Panel title="Next step" className={styles.section}>
      <div className={styles.form}>
        {transition.isError ? <ProblemAlert error={transition.error} /> : null}
        <div className={styles.actions}>
          {canStartAnalysis ? (
            <Button variant="primary" disabled={transition.isPending} onClick={() => transition.mutate({ event: 'start_analysis' })}>
              Start analysis
            </Button>
          ) : null}
          {canStartDelivery ? (
            <Button variant="primary" disabled={transition.isPending} onClick={() => transition.mutate({ event: 'start_delivery' })}>
              Start delivery
            </Button>
          ) : null}
          {canDecline && !declining ? (
            <Button variant="ghost" onClick={() => setDeclining(true)}>
              Decline request
            </Button>
          ) : null}
        </div>
        {declining ? (
          <div className={styles.formGrid}>
            <div className={fieldStyles.field}>
              <label htmlFor={reasonId} className={fieldStyles.label}>
                Reason for declining
              </label>
              <input id={reasonId} className={fieldStyles.input} type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className={styles.actions}>
              <Button
                variant="secondary"
                disabled={transition.isPending || reason.trim().length === 0}
                onClick={() => transition.mutate({ event: 'decline', reason: reason.trim() })}
              >
                Confirm decline
              </Button>
              <Button variant="ghost" onClick={() => setDeclining(false)}>
                Keep request
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function RequestSummary({ request }: { request: CustomerRequestDetail }) {
  return (
    <Panel title="Request">
      <dl className={styles.facts}>
        <dt>Problem</dt>
        <dd>{request.problem_statement}</dd>
        <dt>Desired outcome</dt>
        <dd>{request.desired_outcome}</dd>
        <dt>Requester</dt>
        <dd>
          {request.requester_name}
          {request.requester_contact ? ` · ${request.requester_contact}` : ''}
        </dd>
        <dt>Constraints</dt>
        <dd>
          {request.constraints.length === 0 ? (
            <span className={styles.muted}>None recorded</span>
          ) : (
            <ul className={styles.list}>
              {request.constraints.map((constraint) => (
                <li key={constraint}>{constraint}</li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Attachments</dt>
        <dd>
          {request.attachments.length === 0 ? (
            <span className={styles.muted}>None</span>
          ) : (
            <ul className={styles.list} aria-label="Attachments">
              {request.attachments.map((attachment) => (
                <li key={`${attachment.label}-${attachment.reference}`}>
                  {isHttpUrl(attachment.reference) ? (
                    <a href={attachment.reference} target="_blank" rel="noreferrer noopener">
                      {attachment.label}
                    </a>
                  ) : (
                    <>
                      {attachment.label}: <span className={styles.muted}>{attachment.reference}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </dd>
        <dt>Received</dt>
        <dd>{formatDateTime(request.created_at)}</dd>
        {request.decline_reason ? (
          <>
            <dt>Declined because</dt>
            <dd>{request.decline_reason}</dd>
          </>
        ) : null}
      </dl>
    </Panel>
  );
}

function ProgressPanel({ request }: { request: CustomerRequestDetail }) {
  const { rollup, blockers, thresholds } = request;
  return (
    <Panel
      title="Progress and blockers"
      description={`Computed from Work Order states, runs and approvals. Runs count as stale after ${thresholds.stale_run_minutes} minutes without evidence; approvals and plan decisions after ${thresholds.approval_pending_hours} hours.`}
    >
      <div className={styles.form}>
        <StatGrid label="Plan roll-up">
          <Stat label="Required accepted" value={rollup.accepted_required} hint={`of ${rollup.required} required Work Orders`} />
          <Stat label="Work Orders" value={rollup.total} hint={`${rollup.delivered} delivered`} />
          <Stat label="Blockers" value={blockers.length} tone={blockers.length > 0 ? 'warning' : 'default'} hint={rollup.progress_percent === null ? 'No approved plan' : `${rollup.progress_percent}% of required work accepted`} />
        </StatGrid>
        {Object.keys(rollup.by_state).length > 0 ? (
          <div className={styles.chips} aria-label="Work Orders by state">
            {Object.entries(rollup.by_state).map(([state, count]) => (
              <span key={state} className={styles.chip}>
                {workOrderStateLabel[state as keyof typeof workOrderStateLabel] ?? state}: {count}
              </span>
            ))}
          </div>
        ) : null}
        {blockers.length === 0 ? (
          <p className={styles.muted}>No blockers detected.</p>
        ) : (
          <ul className={styles.blockers} aria-label="Blockers">
            {blockers.map((blocker, index) => (
              <li key={`${blocker.kind}-${blocker.work_order_key ?? 'request'}-${index}`} className={styles.blocker}>
                <span className={styles.blockerHeader}>
                  <Badge tone={blocker.severity === 'critical' ? 'danger' : 'warning'} size="sm">
                    {blocker.severity === 'critical' ? 'Critical' : 'Warning'}
                  </Badge>
                  {blockerKindLabel[blocker.kind]}
                  {blocker.work_order_key ? <Link to={paths.workOrder(blocker.work_order_key)}>{blocker.work_order_key}</Link> : null}
                </span>
                <span>{blocker.detail}</span>
                {blocker.since ? <span className={styles.hint}>Since {formatDateTime(blocker.since)}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

function DeliveryPanel({ request }: { request: CustomerRequestDetail }) {
  const deliver = useDeliverCustomerRequest(request.key);
  const record = useRecordCustomerAcceptance(request.key);
  const [note, setNote] = useState('');
  const [decision, setDecision] = useState<'accepted' | 'revision_requested'>('accepted');
  const [answerNote, setAnswerNote] = useState('');
  const noteId = useId();
  const answerId = useId();
  const deliverable = request.state === 'planned' || request.state === 'in_delivery';

  if (request.state === 'delivered') {
    return (
      <Panel title="Delivery" className={styles.section}>
        <div className={styles.form}>
          <dl className={styles.facts}>
            <dt>Delivered</dt>
            <dd>{formatDateTime(request.delivered_at)}</dd>
            <dt>Delivery note</dt>
            <dd>{request.delivery_note ?? <span className={styles.muted}>—</span>}</dd>
            <dt>Customer's answer</dt>
            <dd>
              {request.customer_acceptance === 'accepted'
                ? `Accepted${request.customer_acceptance_note ? `: ${request.customer_acceptance_note}` : ''}`
                : 'Not recorded yet'}
            </dd>
          </dl>
          {request.customer_acceptance === null ? (
            <>
              <p className={styles.hint}>Customers do not sign in to AEOS yet; record their answer on their behalf.</p>
              <div className={styles.formGrid}>
                <SelectField label="Customer's answer" value={decision} onChange={(e) => setDecision(e.target.value as 'accepted' | 'revision_requested')}>
                  <option value="accepted">Accepted</option>
                  <option value="revision_requested">Revision requested</option>
                </SelectField>
                <div className={fieldStyles.field}>
                  <label htmlFor={answerId} className={fieldStyles.label}>
                    {decision === 'accepted' ? 'Note (optional)' : 'What should change'}
                  </label>
                  <input id={answerId} className={fieldStyles.input} type="text" value={answerNote} onChange={(e) => setAnswerNote(e.target.value)} />
                </div>
              </div>
              {record.isError ? <ProblemAlert error={record.error} /> : null}
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  disabled={record.isPending || (decision === 'revision_requested' && answerNote.trim().length === 0)}
                  onClick={() => record.mutate({ decision, note: answerNote.trim() || null })}
                >
                  Record customer's answer
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </Panel>
    );
  }
  if (!deliverable) return null;

  const { rollup } = request;
  return (
    <Panel
      title="Delivery"
      description="A person delivers once every required Work Order is accepted by its independent reviewer; accepted Work Orders become delivered."
      className={styles.section}
    >
      <div className={styles.form}>
        {request.customer_acceptance === 'revision_requested' ? (
          <p className={styles.note}>The customer asked for a revision: {request.customer_acceptance_note}</p>
        ) : null}
        {rollup.ready_for_delivery ? null : (
          <p className={styles.hint}>
            {rollup.required === 0
              ? 'Delivery is possible after a plan is approved and its required Work Orders are accepted.'
              : `${rollup.accepted_required} of ${rollup.required} required Work Orders accepted.`}
          </p>
        )}
        <div className={fieldStyles.field}>
          <label htmlFor={noteId} className={fieldStyles.label}>
            Delivery note (optional)
          </label>
          <input id={noteId} className={fieldStyles.input} type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {deliver.isError ? <ProblemAlert error={deliver.error} /> : null}
        <div className={styles.actions}>
          <Button variant="primary" disabled={!rollup.ready_for_delivery || deliver.isPending} onClick={() => deliver.mutate(note.trim() || null)}>
            Deliver to customer
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function LedgerPanel({ request }: { request: CustomerRequestDetail }) {
  return (
    <Panel title="History" description="Append-only record of everything that happened to this request." className={styles.section}>
      <ol className={styles.ledger} aria-label="Request history">
        {request.events.map((event) => (
          <li key={event.id} className={styles.ledgerEntry}>
            <span className={styles.muted}>{formatDateTime(event.occurred_at)}</span>
            <span>
              <strong>{eventLabel[event.event] ?? event.event}</strong>
              {event.from_state !== event.to_state
                ? ` · ${customerRequestStateLabel[event.from_state]} → ${customerRequestStateLabel[event.to_state]}`
                : ''}{' '}
              · {event.actor_display}
              {event.reason ? <div className={styles.hint}>{event.reason}</div> : null}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
