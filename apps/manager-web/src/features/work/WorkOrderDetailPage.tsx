import { ArrowRight, CircleAlert, Play, ShieldAlert, Square } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import {
  useCancelAgentRun,
  useClassifyWorkOrder,
  useCreateAgentRun,
  useExecutionBackends,
  useTransitionWorkOrder,
  useWorkOrder,
} from '../../api/queries';
import type { AgentRunSummary, Approval, DataClassification, WorkOrderDetail, WorkOrderTransition } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { Button } from '../../components/Button';
import { CompanySwatch } from '../../components/CompanySwatch';
import fieldStyles from '../../components/Field.module.css';
import { KeyText, Occupant } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, formatNumber, shortHash } from '../../lib/format';
import { paths, unitHref } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import {
  agentRunStatusLabel,
  agentRunStatusTone,
  DATA_CLASSIFICATIONS,
  dataClassificationLabel,
  dataClassificationTone,
  formatProblemError,
  isTerminalWorkOrderState,
  parseAcceptanceCriterion,
  parseBudget,
  parseRequirement,
  readBoolean,
  readString,
  readStringArray,
  riskLevelLabel,
  riskLevelTone,
  transitionsForState,
  workOrderStateLabel,
  workOrderStateTone,
  type FormattedProblem,
  type TransitionActionSpec,
} from './workFormat';
import { ClarificationsPanel } from './ClarificationsPanel';
import { ExecutionRequestPanel } from './ExecutionRequestPanel';
import styles from './WorkOrderDetailPage.module.css';

export function WorkOrderDetailPage() {
  const { key } = useParams();
  const workOrder = useWorkOrder(key);
  useDocumentTitle(workOrder.data ? `${workOrder.data.key} · ${workOrder.data.title}` : 'Work Order');

  if (workOrder.isPending) return <LoadingState label="Loading work order" rows={8} />;
  if (workOrder.isError) {
    return <ErrorState error={workOrder.error} resource="Work Order" onRetry={() => void workOrder.refetch()} />;
  }

  return <WorkOrderDetailView workOrder={workOrder.data} />;
}

function ProblemAlert({ problem }: { problem: FormattedProblem }) {
  return (
    <div className={styles.alert} role="alert">
      <CircleAlert aria-hidden size={16} />
      <div className={styles.alertBody}>
        <span className={styles.alertTitle}>{problem.title}</span>
        {problem.detail ? <span>{problem.detail}</span> : null}
        {problem.fieldErrors.length > 0 ? (
          <ul className={styles.alertList}>
            {problem.fieldErrors.map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function WorkOrderDetailView({ workOrder }: { workOrder: WorkOrderDetail }) {
  const budget = parseBudget(workOrder.budget);
  const riskDomains = readStringArray(workOrder.risk, 'domains');
  const riskRationale = readString(workOrder.risk, 'rationale');
  const approvalPolicyKey = readString(workOrder.approval_policy, 'key');
  const independentReviewRequired = readBoolean(workOrder.approval_policy, 'independent_review_required') ?? true;

  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs items={[{ label: 'Work Orders', to: paths.workOrders() }, { label: workOrder.key }]} />
        }
        eyebrow="Work Order"
        title={workOrder.title}
        description={workOrder.description ?? undefined}
      >
        <div className={styles.headerBadges}>
          <KeyText>{workOrder.key}</KeyText>
          <Badge tone={workOrderStateTone(workOrder.state)}>{workOrderStateLabel[workOrder.state]}</Badge>
          <Badge tone={riskLevelTone(workOrder.risk_classification)}>
            {riskLevelLabel[workOrder.risk_classification]}
          </Badge>
          <Badge tone={dataClassificationTone(workOrder.data_classification)}>
            {dataClassificationLabel[workOrder.data_classification]} data
          </Badge>
          <Link to={paths.company(workOrder.company.key)} className={styles.companyLink}>
            <CompanySwatch color={workOrder.company.color} />
            <span>{workOrder.company.name}</span>
          </Link>
          {workOrder.responsible_org_unit ? (
            <Link to={unitHref(workOrder.responsible_org_unit, workOrder.company.key)} className={styles.companyLink}>
              {workOrder.responsible_org_unit.name}
            </Link>
          ) : null}
          {workOrder.responsible_agent ? <Occupant agent={workOrder.responsible_agent} /> : null}
          {workOrder.deadline_at ? (
            workOrder.deadline_overdue ? (
              <Badge tone="danger" title="The deadline has passed and the Work Order is not accepted, delivered, rejected or cancelled.">
                Overdue since {formatDateTime(workOrder.deadline_at)}
              </Badge>
            ) : (
              <Badge tone="outline">Due {formatDateTime(workOrder.deadline_at)}</Badge>
            )
          ) : null}
        </div>
      </PageHeader>

      <div className={styles.layout}>
        <div className={styles.main}>
          <ClarificationsPanel workOrder={workOrder} />
          <LifecycleActionsPanel workOrder={workOrder} />
          <RequirementsPanel workOrder={workOrder} />
          <AcceptanceCriteriaPanel workOrder={workOrder} />
          <ExecutionRequestPanel workOrder={workOrder} />
          <AgentRunsPanel workOrder={workOrder} />
          <TransitionTimelinePanel transitions={workOrder.transitions} />
        </div>

        <aside className={styles.side} aria-label="Work order governance, budget and approvals">
          <Panel
            title="Budget & Runaway Caps"
            description="Control Plane limits enforced on every retry, rework cycle and delegation."
          >
            <dl className={styles.facts}>
              <div>
                <dt>Budget limit</dt>
                <dd>
                  {budget.limit} {budget.currency}
                  {budget.tokenLimit !== null ? (
                    <span className={styles.factSub}>{formatNumber(budget.tokenLimit)} token cap</span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Retries</dt>
                <dd>
                  {workOrder.retries_used} / {budget.maxRetries ?? '—'}
                  <span className={styles.factSub}>max_retries</span>
                </dd>
              </div>
              <div>
                <dt>Rework cycles</dt>
                <dd>
                  {workOrder.rework_cycles_used} / {budget.maxReworkCycles ?? '—'}
                  <span className={styles.factSub}>max_rework_cycles</span>
                </dd>
              </div>
              <div>
                <dt>Delegation depth</dt>
                <dd>
                  {workOrder.delegation_depth} / {budget.maxDelegationDepth ?? '—'}
                  <span className={styles.factSub}>max_delegation_depth</span>
                </dd>
              </div>
              <div>
                <dt>Wall-clock cap</dt>
                <dd>
                  {budget.maxWallClockMinutes !== null ? `${budget.maxWallClockMinutes} min` : '—'}
                  <span className={styles.factSub}>max_wall_clock_minutes</span>
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDateTime(workOrder.created_at)}</dd>
              </div>
            </dl>

            {workOrder.required_capabilities.length > 0 ? (
              <div className={styles.sectionNote}>
                <strong>Required capabilities:</strong>
                <div className={styles.chips} style={{ marginTop: 6 }}>
                  {workOrder.required_capabilities.map((cap) => (
                    <span key={cap} className={styles.chip}>
                      {cap}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className={styles.sectionNote}>
              <strong>Approval policy:</strong>{' '}
              {approvalPolicyKey ? <KeyText>{approvalPolicyKey}</KeyText> : 'Default'} ·{' '}
              {independentReviewRequired ? 'Independent review required' : 'Standard review'}
              {riskDomains.length > 0 ? <div>Risk domains: {riskDomains.join(', ')}</div> : null}
              {riskRationale ? <div>Rationale: {riskRationale}</div> : null}
            </div>
          </Panel>

          <DataClassificationPanel workOrder={workOrder} />
          <LinkedApprovalsPanel approvals={workOrder.approvals} />
        </aside>
      </div>
    </>
  );
}

/**
 * ADR-0040: the classification every routing decision of the run uses. A person with manage
 * rights changes it, with a reason, until execution is approved; the Control Plane refuses
 * services, agents and later changes.
 */
function DataClassificationPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const classify = useClassifyWorkOrder(workOrder.key);
  const [selected, setSelected] = useState<DataClassification>(workOrder.data_classification);
  const [reason, setReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const reasonId = useId();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (classify.isPending) return;
    if (reason.trim().length < 3) {
      setValidationError('Give a reason of at least 3 characters for the audit trail.');
      return;
    }
    setValidationError(null);
    classify.mutate({ data_classification: selected, reason: reason.trim() }, { onSuccess: () => setReason('') });
  };

  return (
    <Panel
      title="Data classification"
      description="Only AI connections allowed this classification receive the Work Order's model calls; its episodes record it."
    >
      <p>
        <Badge tone={dataClassificationTone(workOrder.data_classification)}>{dataClassificationLabel[workOrder.data_classification]}</Badge>
      </p>
      {workOrder.data_classification_locked ? (
        <p className={styles.muted}>Locked: execution was approved under this classification. Create a new Work Order to run under another.</p>
      ) : (
        <form className={styles.transitionBody} onSubmit={onSubmit} noValidate>
          {validationError ? (
            <div className={styles.alert} role="alert">
              <CircleAlert aria-hidden size={16} />
              <span>{validationError}</span>
            </div>
          ) : null}
          {classify.isError ? <ProblemAlert problem={formatProblemError(classify.error)} /> : null}
          <SelectField label="New classification" value={selected} onChange={(event) => setSelected(event.target.value as DataClassification)}>
            {DATA_CLASSIFICATIONS.map((level) => (
              <option key={level} value={level}>
                {dataClassificationLabel[level]}
              </option>
            ))}
          </SelectField>
          <div className={fieldStyles.field}>
            <label htmlFor={reasonId} className={fieldStyles.label}>
              Reason
            </label>
            <input
              id={reasonId}
              className={fieldStyles.input}
              type="text"
              placeholder="Why this classification applies"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" disabled={classify.isPending || selected === workOrder.data_classification}>
            {classify.isPending ? 'Saving…' : 'Change classification'}
          </Button>
        </form>
      )}
    </Panel>
  );
}

function LifecycleActionsPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const transition = useTransitionWorkOrder(workOrder.key);
  const [reason, setReason] = useState('');
  const [activeEvent, setActiveEvent] = useState<string | null>(null);
  const reasonId = useId();

  const actions = transitionsForState(workOrder.state);
  const approvedRecord = workOrder.approvals.find((approval) => approval.status === 'approved');

  const trigger = (action: TransitionActionSpec) => {
    if (transition.isPending) return;
    setActiveEvent(`${action.event}:${action.toState ?? ''}`);
    transition.mutate(
      {
        event: action.event,
        to_state: action.toState,
        reason: reason.trim() || undefined,
        approval_id: action.requiresApproval ? approvedRecord?.id : undefined,
      },
      {
        onSuccess: () => {
          setReason('');
          setActiveEvent(null);
        },
        onError: () => {
          setActiveEvent(null);
        },
      },
    );
  };

  return (
    <Panel
      title="Lifecycle transitions"
      description={
        isTerminalWorkOrderState(workOrder.state)
          ? `This Work Order is in terminal state "${workOrderStateLabel[workOrder.state]}".`
          : `Current state: ${workOrderStateLabel[workOrder.state]}. Transitions are validated by the Control Plane state machine.`
      }
    >
      {actions.length === 0 ? (
        <p className={styles.muted}>No further transitions are permitted from this terminal state.</p>
      ) : (
        <div className={styles.transitionBody}>
          {transition.isError ? <ProblemAlert problem={formatProblemError(transition.error)} /> : null}

          <div className={styles.transitionRow}>
            <div className={[fieldStyles.field, styles.reasonField].join(' ')}>
              <label htmlFor={reasonId} className={fieldStyles.label}>
                Transition note / reason (optional)
              </label>
              <input
                id={reasonId}
                className={fieldStyles.input}
                type="text"
                placeholder="Context for the immutable transition ledger"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </div>

          <div className={styles.actionButtons} role="group" aria-label="Available lifecycle transitions">
            {actions.map((action) => {
              const keyId = `${action.event}:${action.toState ?? ''}`;
              const isBusy = transition.isPending && activeEvent === keyId;
              return (
                <Button
                  key={keyId}
                  variant={action.variant}
                  disabled={transition.isPending}
                  onClick={() => trigger(action)}
                >
                  {isBusy ? 'Applying…' : action.label}
                </Button>
              );
            })}
          </div>
        </div>
      )}
    </Panel>
  );
}

function RequirementsPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const requirements = workOrder.requirements.map((raw, index) => parseRequirement(raw, index));
  return (
    <Panel title="Requirements" description="Formal scope items tracked under this Work Order.">
      {requirements.length === 0 ? (
        <p className={styles.muted}>No structured requirements recorded yet.</p>
      ) : (
        <ul role="list" className={styles.list}>
          {requirements.map((req) => (
            <li key={req.id} className={styles.itemCard}>
              <div className={styles.itemHeader}>
                <KeyText>{req.id}</KeyText>
                {req.priority ? (
                  <Badge tone={req.priority === 'must' ? 'accent' : 'outline'} size="sm">
                    {req.priority}
                  </Badge>
                ) : null}
                {req.source ? (
                  <Badge tone="neutral" size="sm">
                    {req.source}
                  </Badge>
                ) : null}
              </div>
              <p className={styles.itemStatement}>{req.statement}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AcceptanceCriteriaPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const criteria = workOrder.acceptance_criteria.map((raw, index) => parseAcceptanceCriterion(raw, index));
  return (
    <Panel
      title="Acceptance Criteria"
      description="Objective verification methods and concrete evidence required for independent review."
    >
      {criteria.length === 0 ? (
        <p className={styles.muted}>No acceptance criteria recorded yet.</p>
      ) : (
        <ul role="list" className={styles.list}>
          {criteria.map((ac) => (
            <li key={ac.id} className={styles.itemCard}>
              <div className={styles.itemHeader}>
                <KeyText>{ac.id}</KeyText>
                {ac.verificationMethod ? (
                  <Badge tone="outline" size="sm">
                    {ac.verificationMethod}
                  </Badge>
                ) : null}
                {ac.requirementIds.map((reqId) => (
                  <Badge key={reqId} tone="neutral" size="sm">
                    {reqId}
                  </Badge>
                ))}
              </div>
              <p className={styles.itemStatement}>{ac.statement}</p>
              {ac.verificationEvidence ? (
                <div className={styles.verificationBox}>
                  <strong>Evidence required:</strong> {ac.verificationEvidence}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function LinkedApprovalsPanel({ approvals }: { approvals: Approval[] }) {
  return (
    <Panel
      title="Linked Approvals"
      description="Authorization gates attached to this Work Order."
      actions={
        <Link to={paths.approvals()} className={styles.companyLink}>
          Manage approvals
        </Link>
      }
    >
      {approvals.length === 0 ? (
        <EmptyState compact title="No approvals yet" description="Approvals appear once the Work Order enters review or ready gates." />
      ) : (
        <ul role="list" className={styles.list}>
          {approvals.map((approval) => (
            <li key={approval.id} className={styles.itemCard}>
              <div className={styles.itemHeader}>
                <Badge
                  tone={
                    approval.status === 'approved'
                      ? 'success'
                      : approval.status === 'rejected'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  {approval.status}
                </Badge>
                <KeyText>{approval.kind}</KeyText>
                {approval.independent_review_required ? (
                  <Badge tone="warning" size="sm">
                    <ShieldAlert aria-hidden size={12} />
                    Independent review
                  </Badge>
                ) : null}
              </div>
              <div className={styles.itemMeta}>
                <span>Requested {formatDateTime(approval.requested_at)}</span>
                {approval.resolved_at ? <span>Resolved {formatDateTime(approval.resolved_at)}</span> : null}
              </div>
              {approval.resolution_note ? <p className={styles.timelineReason}>{approval.resolution_note}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AgentRunsPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const backends = useExecutionBackends();
  const createRun = useCreateAgentRun();
  const cancelRun = useCancelAgentRun();

  const [agentHandle, setAgentHandle] = useState(workOrder.responsible_agent?.handle ?? '');
  const [selectedBackendKey, setSelectedBackendKey] = useState('');
  const [cancellingRunId, setCancellingRunId] = useState<string | null>(null);
  const [runValidationError, setRunValidationError] = useState<string | null>(null);

  const handleInputId = useId();
  const backendList = backends.data ?? [];
  const effectiveBackendKey = selectedBackendKey || backendList[0]?.key || '';

  const onStartRun = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createRun.isPending) return;

    const trimmedHandle = agentHandle.trim();
    if (!trimmedHandle) {
      setRunValidationError('Enter an agent handle to start a run.');
      return;
    }
    if (!effectiveBackendKey) {
      setRunValidationError('Select a registered execution backend.');
      return;
    }
    setRunValidationError(null);

    createRun.mutate({
      work_order_key: workOrder.key,
      agent_handle: trimmedHandle,
      backend_key: effectiveBackendKey,
    });
  };

  const onCancelRun = (run: AgentRunSummary) => {
    if (cancelRun.isPending) return;
    setCancellingRunId(run.id);
    cancelRun.mutate(
      { id: run.id, reason: 'Cancelled from Work Order detail' },
      {
        onSettled: () => setCancellingRunId(null),
      },
    );
  };

  return (
    <Panel
      title="Linked Agent Runs"
      description="Real execution runs recorded against registered backends, with sealed digest references."
    >
      {cancelRun.isError ? (
        <div style={{ marginBottom: 12 }}>
          <ProblemAlert problem={formatProblemError(cancelRun.error)} />
        </div>
      ) : null}

      {workOrder.agent_runs.length === 0 ? (
        <p className={styles.muted}>No execution runs recorded for this Work Order yet.</p>
      ) : (
        <ul role="list" className={styles.list} aria-label="Linked agent runs">
          {workOrder.agent_runs.map((run) => {
            const isActive = run.status === 'running' || run.status === 'queued';
            const sealedDigests = [
              { label: 'Standards lock', value: run.standards_lock_digest },
              { label: 'Context packet', value: run.context_packet_digest },
              { label: 'Execution metadata', value: run.execution_metadata_digest },
            ].filter((entry): entry is { label: string; value: string } => Boolean(entry.value));

            return (
              <li key={run.id} className={styles.itemCard}>
                <div className={styles.runHeader}>
                  <div className={styles.runHeaderLeft}>
                    <Badge tone={agentRunStatusTone(run.status)}>{agentRunStatusLabel[run.status]}</Badge>
                    <Link to={paths.agent(run.agent.handle)}>{run.agent.display_name}</Link>
                    <KeyText>{run.backend_key}</KeyText>
                    <Badge tone={riskLevelTone(run.governing_risk)} size="sm">
                      {riskLevelLabel[run.governing_risk]}
                    </Badge>
                  </div>
                  {isActive ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={cancelRun.isPending}
                      onClick={() => onCancelRun(run)}
                    >
                      <Square aria-hidden size={12} />
                      {cancellingRunId === run.id ? 'Cancelling…' : 'Cancel run'}
                    </Button>
                  ) : null}
                </div>

                <div className={styles.digestList}>
                  <span>
                    <strong>Sealed digests:</strong> {sealedDigests.length}
                  </span>
                  {sealedDigests.map((digest) => (
                    <span key={digest.label} title={digest.value}>
                      {digest.label}: <KeyText>{`${shortHash(digest.value, 14)}…`}</KeyText>
                    </span>
                  ))}
                </div>

                <div className={styles.itemMeta}>
                  <span>Started {formatDateTime(run.started_at ?? run.created_at)}</span>
                  {run.ended_at ? <span>Ended {formatDateTime(run.ended_at)}</span> : null}
                  {run.heartbeat_at ? <span>Heartbeat {formatDateTime(run.heartbeat_at)}</span> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form className={styles.runForm} onSubmit={onStartRun} noValidate>
        <h3 className={styles.runFormTitle}>Start Agent Run</h3>
        {runValidationError ? (
          <ProblemAlert problem={{ title: 'Invalid run parameters', detail: runValidationError, fieldErrors: [] }} />
        ) : null}
        {createRun.isError ? <ProblemAlert problem={formatProblemError(createRun.error)} /> : null}

        <div className={styles.runFormGrid}>
          <div className={fieldStyles.field}>
            <label htmlFor={handleInputId} className={fieldStyles.label}>
              Agent handle
            </label>
            <input
              id={handleInputId}
              className={fieldStyles.input}
              type="text"
              placeholder="e.g. software.product-requirements.business-analyst"
              value={agentHandle}
              onChange={(event) => setAgentHandle(event.target.value)}
            />
          </div>

          <SelectField
            label="Execution backend"
            value={effectiveBackendKey}
            onChange={(event) => setSelectedBackendKey(event.target.value)}
            disabled={backends.isPending || backendList.length === 0}
          >
            {backendList.length === 0 ? (
              <option value="">{backends.isPending ? 'Loading backends…' : 'No registered backends'}</option>
            ) : (
              backendList.map((backend) => (
                <option key={backend.key} value={backend.key}>
                  {backend.key} ({backend.contract === 'agent_session' ? 'Agent Session' : 'Model Execution'} ·{' '}
                  {backend.availability_status})
                </option>
              ))
            )}
          </SelectField>

          <div>
            <Button
              type="submit"
              variant="primary"
              disabled={createRun.isPending || backendList.length === 0}
            >
              <Play aria-hidden size={14} />
              {createRun.isPending ? 'Starting…' : 'Start Agent Run'}
            </Button>
          </div>
        </div>
      </form>
    </Panel>
  );
}

function TransitionTimelinePanel({ transitions }: { transitions: WorkOrderTransition[] }) {
  return (
    <Panel
      title="Transition Audit Timeline"
      description="Append-only ledger of every state transition applied to this Work Order."
    >
      {transitions.length === 0 ? (
        <p className={styles.muted}>No transitions recorded yet.</p>
      ) : (
        <ol role="list" className={styles.timeline} aria-label="Transition audit timeline">
          {transitions.map((entry) => (
            <li key={entry.id} className={styles.timelineItem}>
              <span className={styles.timelineRail} aria-hidden>
                <span className={styles.timelineDot} />
              </span>
              <div className={styles.timelineBody}>
                <div className={styles.timelineHeading}>
                  <Badge tone={workOrderStateTone(entry.from_state)} size="sm">
                    {workOrderStateLabel[entry.from_state]}
                  </Badge>
                  <ArrowRight aria-hidden size={13} />
                  <Badge tone={workOrderStateTone(entry.to_state)} size="sm">
                    {workOrderStateLabel[entry.to_state]}
                  </Badge>
                  <KeyText>{entry.event}</KeyText>
                </div>
                {entry.reason ? <p className={styles.timelineReason}>{entry.reason}</p> : null}
                <div className={styles.timelineMeta}>
                  <span>{entry.actor_display}</span>
                  <span>{formatDateTime(entry.occurred_at)}</span>
                  {entry.correlation_id ? (
                    <span title={entry.correlation_id}>
                      Correlation <KeyText>{shortHash(entry.correlation_id, 8)}</KeyText>
                    </span>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
