import { CircleAlert, GitBranch, ShieldAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { isApiError } from '../../api/client';
import { useApplyProposal, useEvolutionProposals, useRevertProposal, useTransitionProposal } from '../../api/queries';
import type { LifecycleState, OrganizationChangeProposalRecord, ProposalApplication } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, formatNumber, lifecycleLabel } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { CapabilityGapsPanel } from './CapabilityGapsPanel';
import { SprawlReportPanel } from './SprawlReportPanel';
import styles from './EvolutionPage.module.css';
import { WorkforcePerformancePanel } from './WorkforcePerformancePanel';

const applicationMeta: Record<ProposalApplication['status'], { label: string; tone: BadgeTone }> = {
  not_applied: { label: 'Not applied', tone: 'outline' },
  applied: { label: 'Applied to the organization', tone: 'success' },
  reverted: { label: 'Reverted', tone: 'neutral' },
};

const LIFECYCLE_STATES: readonly LifecycleState[] = [
  'proposed',
  'review',
  'pilot',
  'active',
  'reassessment',
  'merged',
  'retired',
];

const GAP_HIERARCHY_STEPS = [
  { step: 1, label: 'Reuse existing role', humanRequired: false },
  { step: 2, label: 'Add or refine skill', humanRequired: false },
  { step: 3, label: 'Train & calibrate', humanRequired: false },
  { step: 4, label: 'Borrow capacity', humanRequired: false },
  { step: 5, label: 'Collaborate across units', humanRequired: false },
  { step: 6, label: 'Temp specialist', humanRequired: false },
  { step: 7, label: 'Temp team', humanRequired: false },
  { step: 8, label: 'Permanent role', humanRequired: false },
  { step: 9, label: 'Department', humanRequired: false },
  { step: 10, label: 'Subsidiary (explicit human auth)', humanRequired: true },
] as const;

const stateTone: Record<LifecycleState, BadgeTone> = {
  proposed: 'outline',
  review: 'accent',
  pilot: 'accent',
  active: 'success',
  reassessment: 'warning',
  merged: 'neutral',
  retired: 'neutral',
};

const approvalMeta: Record<NonNullable<OrganizationChangeProposalRecord['approval_status']>, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Approval: Pending', tone: 'warning' },
  approved: { label: 'Approval: Approved', tone: 'success' },
  rejected: { label: 'Approval: Rejected', tone: 'danger' },
};

const PROPOSAL_TYPE_LABELS: Record<string, string> = {
  temporary_specialist: 'Temporary specialist',
  temporary_team: 'Temporary team',
  permanent_role: 'Permanent role',
  department_create: 'Department create',
  department_merge: 'Department merge',
  department_retire: 'Department retire',
  subsidiary_create: 'Subsidiary create',
  reassignment: 'Reassignment',
};

function formatProposalType(raw: string): string {
  return PROPOSAL_TYPE_LABELS[raw] ?? raw.replaceAll('_', ' ');
}

function ProblemAlert({ error, label }: { error: unknown; label: string }) {
  if (!error) return null;
  if (isApiError(error)) {
    const fieldErrors = error.problem.errors ? Object.entries(error.problem.errors) : [];
    return (
      <div className={styles.problemAlert} role="alert" aria-label={label}>
        <CircleAlert aria-hidden size={16} />
        <div>
          <p className={styles.problemTitle}>
            {error.problem.title} (HTTP {error.status})
          </p>
          {error.problem.detail ? <p className={styles.problemDetail}>{error.problem.detail}</p> : null}
          {fieldErrors.length > 0 ? (
            <ul className={styles.problemList}>
              {fieldErrors.map(([field, messages]) => (
                <li key={field}>
                  <strong>{field}:</strong> {messages.join('; ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className={styles.problemAlert} role="alert" aria-label={label}>
      <CircleAlert aria-hidden size={16} />
      <div>
        <p className={styles.problemTitle}>Transition failed</p>
        <p className={styles.problemDetail}>{error instanceof Error ? error.message : 'An unexpected error occurred.'}</p>
      </div>
    </div>
  );
}

export function EvolutionPage() {
  useDocumentTitle('Organization Evolution');
  const [stateFilter, setStateFilter] = useState<LifecycleState | ''>('');
  const proposals = useEvolutionProposals({ state: stateFilter || undefined });
  const rows = proposals.data ?? [];

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Organization Evolution"
        title="Organization evolution (OCP)"
        description="Evidence-guided organizational change proposals. Structural changes follow the 10-step gap hierarchy and explicit governance approval — AEOS never auto-creates agents."
      />

      <section className={styles.hierarchy} aria-label="10-step capability gap hierarchy">
        <div className={styles.hierarchyHeader}>
          <GitBranch aria-hidden size={18} />
          <div>
            <h2 className={styles.hierarchyTitle}>10-step capability gap hierarchy (never auto-creating agents)</h2>
            <p className={styles.hierarchyLead}>
              Exhaust lower-cost adaptations before introducing structural roles, departments, or subsidiaries. Every
              structural proposal moves through review, governance approval, and auditable change events.
            </p>
          </div>
        </div>
        <ol className={styles.steps}>
          {GAP_HIERARCHY_STEPS.map((item) => (
            <li
              key={item.step}
              className={[styles.step, item.humanRequired ? styles.stepHuman : ''].filter(Boolean).join(' ')}
            >
              <span className={styles.stepNum}>{item.step}.</span>
              <span>{item.label}</span>
            </li>
          ))}
        </ol>
      </section>

      <Panel flush>
        <div className={fieldStyles.toolbar} role="search">
          <SelectField
            className={fieldStyles.fixed}
            label="Lifecycle state"
            value={stateFilter}
            onChange={(event) => setStateFilter(event.target.value as LifecycleState | '')}
          >
            <option value="">All states</option>
            {LIFECYCLE_STATES.map((value) => (
              <option key={value} value={value}>
                {lifecycleLabel[value]}
              </option>
            ))}
          </SelectField>
          {stateFilter ? (
            <Button variant="ghost" onClick={() => setStateFilter('')}>
              Clear filter
            </Button>
          ) : null}
        </div>

        {proposals.isPending ? (
          <LoadingState label="Loading organizational change proposals" rows={6} />
        ) : proposals.isError ? (
          <ErrorState
            error={proposals.error}
            resource="Organizational change proposals"
            onRetry={() => void proposals.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<GitBranch size={20} />}
            title={stateFilter ? 'No proposals in this state' : 'No organizational change proposals recorded'}
            description={
              stateFilter
                ? 'Select another lifecycle state or clear the filter.'
                : 'Evidence-backed structural change proposals (OCP) appear here when submitted to the control plane.'
            }
          />
        ) : (
          <>
            <p className={styles.resultsNote} aria-live="polite">
              {formatNumber(rows.length)} {rows.length === 1 ? 'proposal' : 'proposals'}
            </p>
            <ul role="list" className={styles.cards}>
              {rows.map((proposal) => (
                <li key={proposal.id}>
                  <ProposalCard proposal={proposal} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      <CapabilityGapsPanel />
      <SprawlReportPanel />
      <WorkforcePerformancePanel />
    </div>
  );
}

function ApplicationControls({ proposal }: { proposal: OrganizationChangeProposalRecord }) {
  const application = proposal.application;
  const apply = useApplyProposal();
  const revert = useRevertProposal();
  const [reason, setReason] = useState('');
  const reasonId = useId();
  if (application.intervention_count === 0) {
    return <p className={styles.muted}>No structural interventions — this proposal records a decision only.</p>;
  }

  const meta = applicationMeta[application.status];
  const canApply = application.status === 'not_applied' && (proposal.state === 'pilot' || proposal.state === 'active');
  return (
    <div className={styles.applicationBlock}>
      <h4 className={styles.sectionTitle}>Organization changes</h4>
      <div className={styles.cardIds}>
        <Badge tone={meta.tone}>{meta.label}</Badge>
        <Badge tone={application.impact === 'high' ? 'warning' : 'outline'}>
          {application.impact === 'high' ? 'High impact: human authorization, two independent reviews' : 'Low impact'}
        </Badge>
        <span className={styles.muted}>
          {formatNumber(application.intervention_count)} intervention(s)
          {application.applied_at ? ` · applied ${formatDateTime(application.applied_at)} by ${application.applied_by ?? 'unknown'}` : ''}
          {application.reverted_at ? ` · reverted ${formatDateTime(application.reverted_at)}: ${application.revert_reason ?? ''}` : ''}
        </span>
      </div>
      {application.effects.length > 0 ? (
        <ul role="list" className={styles.effects} aria-label={`Recorded changes for ${proposal.key}`}>
          {application.effects.map((effect, index) => (
            <li key={`${effect.subject_type}-${effect.subject_key}-${index}`}>
              <KeyText>{effect.subject_key}</KeyText> {effect.op === 'create' ? 'created' : effect.op === 'end' ? 'ended' : 'changed'}
            </li>
          ))}
        </ul>
      ) : null}
      {apply.isError ? <ProblemAlert error={apply.error} label={`Apply error for ${proposal.key}`} /> : null}
      {revert.isError ? <ProblemAlert error={revert.error} label={`Revert error for ${proposal.key}`} /> : null}
      {canApply ? (
        <Button size="sm" variant="primary" disabled={apply.isPending} onClick={() => apply.mutate({ id: proposal.id })}>
          Apply changes to the organization
        </Button>
      ) : null}
      {application.status === 'applied' ? (
        <form
          className={styles.revertForm}
          onSubmit={(event) => {
            event.preventDefault();
            revert.mutate({ id: proposal.id, reason });
          }}
        >
          <label htmlFor={reasonId} className={fieldStyles.label}>
            Reason for reverting
          </label>
          <input
            id={reasonId}
            className={fieldStyles.input}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            minLength={5}
            required
          />
          <Button size="sm" variant="secondary" type="submit" disabled={revert.isPending || reason.trim().length < 5}>
            Revert changes
          </Button>
        </form>
      ) : null}
    </div>
  );
}

function ProposalCard({ proposal }: { proposal: OrganizationChangeProposalRecord }) {
  const titleId = useId();
  const transition = useTransitionProposal();
  const approval = proposal.approval_status ? approvalMeta[proposal.approval_status] : null;

  const trigger = (toState: LifecycleState) => {
    transition.mutate({ id: proposal.id, to_state: toState });
  };

  return (
    <article
      className={[styles.card, proposal.human_authorization_required ? styles.cardHumanRequired : '']
        .filter(Boolean)
        .join(' ')}
      aria-labelledby={titleId}
    >
      <header className={styles.cardHeader}>
        <div className={styles.cardIds}>
          <KeyText>{proposal.key}</KeyText>
          <Badge tone={stateTone[proposal.state]}>{lifecycleLabel[proposal.state]}</Badge>
          <Badge tone="neutral">{formatProposalType(proposal.proposal_type)}</Badge>
          {proposal.human_authorization_required ? (
            <Badge tone="warning" title="Explicit human principal authorization is required before pilot or activation.">
              <span className={styles.humanBadgeWrap}>
                <ShieldAlert aria-hidden size={12} />
                Human authorization required
              </span>
            </Badge>
          ) : (
            <Badge tone="outline">Standard governance review</Badge>
          )}
          {approval ? (
            <Badge tone={approval.tone}>{approval.label}</Badge>
          ) : (
            <Badge tone="outline">Approval: Not linked</Badge>
          )}
          <span className={styles.cardVersion}>v{proposal.version}</span>
        </div>
        <h3 id={titleId} className={styles.cardTitle}>
          {proposal.title}
        </h3>
      </header>

      <div className={styles.gapBlock}>
        <h4 className={styles.sectionTitle}>Capability gap</h4>
        <p className={styles.gapText}>{proposal.capability_gap}</p>
      </div>

      <dl className={styles.meta}>
        <div>
          <dt>Proposal type</dt>
          <dd>
            <KeyText>{proposal.proposal_type}</KeyText>
          </dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatDateTime(proposal.created_at)}</dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>{formatDateTime(proposal.updated_at)}</dd>
        </div>
      </dl>

      <ApplicationControls proposal={proposal} />

      {transition.isError ? <ProblemAlert error={transition.error} label={`Transition error for ${proposal.key}`} /> : null}

      <div className={styles.actionsRow}>
        {proposal.state === 'proposed' ? (
          <Button size="sm" variant="primary" disabled={transition.isPending} onClick={() => trigger('review')}>
            Submit for review
          </Button>
        ) : null}
        {proposal.state === 'review' ? (
          <Button size="sm" variant="primary" disabled={transition.isPending} onClick={() => trigger('pilot')}>
            Start pilot
          </Button>
        ) : null}
        {proposal.state === 'pilot' || proposal.state === 'reassessment' ? (
          <Button size="sm" variant="primary" disabled={transition.isPending} onClick={() => trigger('active')}>
            Activate
          </Button>
        ) : null}
        {proposal.state === 'pilot' || proposal.state === 'active' ? (
          <Button size="sm" variant="secondary" disabled={transition.isPending} onClick={() => trigger('reassessment')}>
            Mark for reassessment
          </Button>
        ) : null}
        {proposal.state === 'active' || proposal.state === 'reassessment' ? (
          <Button size="sm" variant="secondary" disabled={transition.isPending} onClick={() => trigger('merged')}>
            Mark merged
          </Button>
        ) : null}
        {proposal.state !== 'retired' ? (
          <Button size="sm" variant="ghost" disabled={transition.isPending} onClick={() => trigger('retired')}>
            Retire
          </Button>
        ) : (
          <span className={styles.muted}>Retired — preserved in organizational history.</span>
        )}
      </div>
    </article>
  );
}
