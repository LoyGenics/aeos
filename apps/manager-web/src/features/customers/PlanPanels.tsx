import { CircleAlert, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useAllocationSuggestions, useAssignWorkOrder, useDecidePlan, useSubmitPlan } from '../../api/queries';
import type {
  CompanySummary,
  CustomerRequestDetail,
  CustomerRequestPlan,
  CustomerRequestWorkItem,
  RiskLevel,
} from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { paths } from '../../lib/routes';
import { formatProblemError, RISK_LEVELS, riskLevelLabel, workOrderStateLabel, workOrderStateTone } from '../work/workFormat';
import {
  ASSIGNABLE_STATES,
  draftsFromPlan,
  emptyItemDraft,
  itemsFromDrafts,
  planStatusLabel,
  planStatusTone,
  REPLACE_ON_REVISION_STATES,
  validateDrafts,
  VERIFICATION_METHODS,
  verificationMethodLabel,
  type PlanItemDraft,
  type VerificationMethod,
} from './customerFormat';
import styles from './CustomerRequests.module.css';

function ProblemAlert({ error }: { error: unknown }) {
  const problem = formatProblemError(error);
  return (
    <div className={styles.alert} role="alert">
      <CircleAlert aria-hidden size={16} />
      <div className={styles.alertBody}>
        <span className={styles.alertTitle}>{problem.title}</span>
        {problem.detail ? <span>{problem.detail}</span> : null}
        {problem.fieldErrors.map((error) => (
          <span key={error}>{error}</span>
        ))}
      </div>
    </div>
  );
}

const indentClass = [undefined, styles.indent1, styles.indent2, styles.indent3];

/** Child Work Orders of the approved plan, dependencies first, with allocation suggestions. */
export function WorkItemsPanel({ request }: { request: CustomerRequestDetail }) {
  const items = request.work_items;
  return (
    <Panel
      title="Plan in dependency order"
      description={
        request.parent_work_order ? (
          <>
            Children of parent Work Order{' '}
            <Link to={paths.workOrder(request.parent_work_order.key)}>{request.parent_work_order.key}</Link>. Blocking dependencies keep a Work
            Order from being queued until they are accepted.
          </>
        ) : (
          'Work Orders appear here once a person approves a plan.'
        )
      }
      flush
      className={styles.section}
    >
      {items.length === 0 ? (
        <EmptyState compact title="No approved plan yet" description="Draft a plan below; a different person approves it." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Plan Work Orders">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Work Order</th>
                <th scope="col">State</th>
                <th scope="col">Depends on</th>
                <th scope="col">Responsible</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <WorkItemRow key={item.ref} item={item} requestCompanyKey={request.company.key} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function WorkItemRow({ item, requestCompanyKey }: { item: CustomerRequestWorkItem; requestCompanyKey: string }) {
  const wo = item.work_order;
  const crossCompany = wo.company.key !== requestCompanyKey;
  return (
    <tr>
      <td data-label="#">{item.position}</td>
      <td data-label="Work Order" className={indentClass[Math.min(item.level, 3)]}>
        <Link to={paths.workOrder(wo.key)} className={styles.keyLink}>
          <KeyText>{wo.key}</KeyText>
        </Link>{' '}
        <span className={tableStyles.primary}>{wo.title}</span>
        <div className={styles.chips}>
          <span className={styles.chip}>{item.ref}</span>
          {item.required ? null : <Badge size="sm">Optional</Badge>}
          {crossCompany ? (
            <Badge size="sm" tone="outline" title={`Cross-company Work Order requested by ${wo.requesting_company?.short_name ?? requestCompanyKey}`}>
              {wo.company.short_name}
            </Badge>
          ) : null}
        </div>
      </td>
      <td data-label="State">
        <Badge tone={workOrderStateTone(wo.state)} size="sm">
          {workOrderStateLabel[wo.state]}
        </Badge>
      </td>
      <td data-label="Depends on">
        {item.dependencies.length === 0 ? (
          <span className={styles.muted}>—</span>
        ) : (
          <ul className={styles.list} aria-label={`Dependencies of ${wo.key}`}>
            {item.dependencies.map((dep) => (
              <li key={dep.id}>
                {dep.work_order_key} · {workOrderStateLabel[dep.state]}
                {dep.kind === 'informs' ? ' (informs)' : dep.satisfied ? ' ✓' : ' (waiting)'}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td data-label="Responsible">
        {!item.work_order_visible ? (
          // The Work Order lives in a company you cannot see; its assignees are withheld, not empty.
          <span className={styles.muted}>Not visible to you</span>
        ) : (
          <>
            {wo.responsible_agent ? wo.responsible_agent.display_name : wo.responsible_org_unit ? wo.responsible_org_unit.name : <span className={styles.muted}>Unassigned</span>}
            <AllocationSuggestion item={item} requestCompanyKey={requestCompanyKey} />
          </>
        )}
      </td>
    </tr>
  );
}

function AllocationSuggestion({ item, requestCompanyKey }: { item: CustomerRequestWorkItem; requestCompanyKey: string }) {
  const wo = item.work_order;
  const [open, setOpen] = useState(false);
  const capability = wo.required_capabilities[0] ?? '';
  const suggestions = useAllocationSuggestions(capability, requestCompanyKey, open);
  const assign = useAssignWorkOrder(wo.key);
  const assignable = ASSIGNABLE_STATES.includes(wo.state);
  if (!capability || !assignable) return null;

  // Rows needing the same capability share cached suggestions; show them only where asked.
  const recommended = open ? (suggestions.data?.suggestions[0]?.recommended ?? null) : null;
  return (
    <div className={styles.suggestion}>
      {open ? null : (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Suggest who should do ${wo.key}`}>
          Suggest assignee
        </Button>
      )}
      {open && suggestions.isPending ? <span className={styles.hint}>Looking up staffed candidates…</span> : null}
      {open && suggestions.isError ? <ProblemAlert error={suggestions.error} /> : null}
      {open && suggestions.isSuccess && !recommended ? (
        <span className={styles.hint}>No staffed candidate for {capability} in companies you can see.</span>
      ) : null}
      {recommended ? (
        <>
          <span>
            Suggested: <strong>{recommended.agent.display_name}</strong> ({recommended.org_unit.name}, {recommended.company.name})
          </span>
          <span className={styles.hint}>
            {recommended.workload.open_work_orders} open Work Orders · {recommended.workload.active_runs} active runs
            {recommended.cross_company ? ' · cross-company' : ''}
          </span>
          {recommended.company.key === wo.company.key ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={assign.isPending}
              onClick={() =>
                assign.mutate({ responsible_org_unit_key: recommended.org_unit.key, responsible_agent_handle: recommended.agent.handle })
              }
            >
              Assign {recommended.agent.display_name}
            </Button>
          ) : (
            <span className={styles.hint}>This capability lives in {recommended.company.name}; route the item there with a plan revision.</span>
          )}
          {assign.isError ? <ProblemAlert error={assign.error} /> : null}
        </>
      ) : null}
    </div>
  );
}

/** A draft plan version waiting for a person who did not author it. */
export function PlanDecisionPanel({ request, plan, principalId }: { request: CustomerRequestDetail; plan: CustomerRequestPlan; principalId: string | undefined }) {
  const decide = useDecidePlan(request.key);
  const [note, setNote] = useState('');
  const noteId = useId();
  const isAuthor = principalId !== undefined && plan.authored_by_principal_id === principalId;
  // Until the session is known nobody can tell whether the viewer authored the plan.
  const canApprove = principalId !== undefined && !isAuthor;

  return (
    <Panel
      title={`Plan v${plan.version} awaiting a decision`}
      description={`Submitted by ${plan.author_display}${plan.author_kind === 'ai' ? ' (AI agent)' : plan.author_kind === 'service' ? ' (service)' : ''}. Approving creates or updates the Work Orders below.`}
      className={styles.section}
    >
      <div className={styles.form}>
        <p>{plan.summary}</p>
        {plan.revision_reason ? (
          <p className={styles.note}>
            Revision reason: {plan.revision_reason}
            {plan.trigger_work_order_key ? ` (triggered by ${plan.trigger_work_order_key})` : ''}
          </p>
        ) : null}
        <ol className={styles.list} aria-label={`Items of plan v${plan.version}`}>
          {plan.items.map((item) => (
            <li key={item.ref}>
              <strong>{item.title}</strong> <span className={styles.chip}>{item.ref}</span>
              {item.company_key ? ` · ${item.company_key}` : ''}
              {item.work_order_key ? ` · keeps ${item.work_order_key}` : ' · new Work Order'}
              {item.depends_on && item.depends_on.length > 0 ? ` · after ${item.depends_on.join(', ')}` : ''}
              {item.required === false ? ' · optional' : ''}
            </li>
          ))}
        </ol>
        {isAuthor ? (
          <p className={styles.note}>You authored this plan, so another person must approve it. You can still reject it.</p>
        ) : null}
        <div className={fieldStyles.field}>
          <label htmlFor={noteId} className={fieldStyles.label}>
            Decision note (optional)
          </label>
          <input id={noteId} className={fieldStyles.input} type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {decide.isError ? <ProblemAlert error={decide.error} /> : null}
        <div className={styles.actions}>
          <Button
            variant="primary"
            disabled={!canApprove || decide.isPending}
            onClick={() => decide.mutate({ version: plan.version, decision: 'approved', note: note.trim() || null })}
          >
            Approve plan v{plan.version}
          </Button>
          <Button
            variant="ghost"
            disabled={decide.isPending}
            onClick={() => decide.mutate({ version: plan.version, decision: 'rejected', note: note.trim() || null })}
          >
            Reject
          </Button>
        </div>
      </div>
    </Panel>
  );
}

interface PlanEditorProps {
  request: CustomerRequestDetail;
  companies: CompanySummary[];
}

/** Drafts a new plan version; a revision starts from the current plan with failed or closed children replaced. */
export function PlanEditorPanel({ request, companies }: PlanEditorProps) {
  const current = request.plans.find((p) => p.status === 'approved') ?? null;
  const [open, setOpen] = useState(false);
  const submit = useSubmitPlan(request.key);
  const [summary, setSummary] = useState('');
  const [reason, setReason] = useState('');
  const [trigger, setTrigger] = useState('');
  const [drafts, setDrafts] = useState<PlanItemDraft[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const summaryId = useId();
  const reasonId = useId();
  const replaceable = request.work_items.filter((item) => REPLACE_ON_REVISION_STATES.includes(item.work_order.state));

  const start = () => {
    setDrafts(current ? draftsFromPlan(current, request.work_items) : [emptyItemDraft(0)]);
    setSummary(current ? current.summary : '');
    setTrigger(replaceable[0]?.work_order.key ?? '');
    setReason(replaceable[0] ? `${replaceable[0].work_order.key} ${replaceable[0].work_order.state}` : '');
    setOpen(true);
  };

  const update = (index: number, patch: Partial<PlanItemDraft>) =>
    setDrafts((list) => list.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)));

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submit.isPending) return;
    if (summary.trim().length < 3) return setValidationError('Summarise the plan in at least 3 characters.');
    const problem = validateDrafts(drafts);
    if (problem) return setValidationError(problem);
    setValidationError(null);
    submit.mutate(
      {
        summary: summary.trim(),
        revision_reason: current ? reason.trim() || null : null,
        trigger_work_order_key: current ? trigger || null : null,
        items: itemsFromDrafts(drafts),
      },
      { onSuccess: () => setOpen(false) },
    );
  };

  if (!open) {
    return (
      <Panel
        title={current ? 'Revise the plan' : 'Draft a plan'}
        description={
          current
            ? 'A revision is a new version. Children that failed or closed without acceptance get a new Work Order; the rest are carried over.'
            : 'Break the request into Work Orders with acceptance criteria, required capabilities and dependencies.'
        }
        className={styles.section}
      >
        <Button variant="secondary" onClick={start}>
          {current ? 'Revise plan' : 'Draft plan'}
        </Button>
      </Panel>
    );
  }

  return (
    <Panel title={current ? `Revise plan v${current.version}` : 'Draft a plan'} className={styles.section}>
      <form className={styles.form} onSubmit={onSubmit} noValidate aria-label="Plan editor">
        {validationError ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <span>{validationError}</span>
          </div>
        ) : null}
        {submit.isError ? <ProblemAlert error={submit.error} /> : null}
        <div className={fieldStyles.field}>
          <label htmlFor={summaryId} className={fieldStyles.label}>
            Plan summary
          </label>
          <textarea id={summaryId} className={styles.textarea} value={summary} onChange={(e) => setSummary(e.target.value)} />
        </div>
        {current ? (
          <div className={styles.formGrid}>
            <div className={fieldStyles.field}>
              <label htmlFor={reasonId} className={fieldStyles.label}>
                Revision reason
              </label>
              <input id={reasonId} className={fieldStyles.input} type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <SelectField label="Triggered by" value={trigger} onChange={(e) => setTrigger(e.target.value)}>
              <option value="">No specific Work Order</option>
              {request.work_items.map((item) => (
                <option key={item.ref} value={item.work_order.key}>
                  {item.work_order.key} ({workOrderStateLabel[item.work_order.state]})
                </option>
              ))}
            </SelectField>
          </div>
        ) : null}
        {drafts.map((draft, index) => (
          <ItemEditor
            key={index}
            index={index}
            draft={draft}
            companies={companies}
            onChange={(patch) => update(index, patch)}
            onRemove={drafts.length > 1 ? () => setDrafts((list) => list.filter((_, i) => i !== index)) : undefined}
          />
        ))}
        <div className={styles.actions}>
          <Button type="button" variant="ghost" onClick={() => setDrafts((list) => [...list, emptyItemDraft(list.length)])}>
            <Plus aria-hidden size={16} /> Add item
          </Button>
        </div>
        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={submit.isPending}>
            {submit.isPending ? 'Submitting…' : 'Submit plan for approval'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={submit.isPending}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

interface ItemEditorProps {
  index: number;
  draft: PlanItemDraft;
  companies: CompanySummary[];
  onChange: (patch: Partial<PlanItemDraft>) => void;
  onRemove?: () => void;
}

function ItemEditor({ index, draft, companies, onChange, onRemove }: ItemEditorProps) {
  const id = useId();
  const field = (name: keyof PlanItemDraft, label: string, placeholder?: string) => (
    <div className={fieldStyles.field}>
      <label htmlFor={`${id}-${name}`} className={fieldStyles.label}>
        {label}
      </label>
      <input
        id={`${id}-${name}`}
        className={fieldStyles.input}
        type="text"
        value={String(draft[name])}
        placeholder={placeholder}
        onChange={(e) => onChange({ [name]: e.target.value })}
      />
    </div>
  );
  return (
    <fieldset className={styles.itemEditor} aria-label={`Plan item ${index + 1}`}>
      <legend className={styles.itemHeader}>
        Item {index + 1}
        {draft.workOrderKey ? <Badge size="sm">Keeps {draft.workOrderKey}</Badge> : <Badge size="sm" tone="accent">New Work Order</Badge>}
      </legend>
      <div className={styles.formGrid}>
        {field('ref', 'Reference', 'e.g. requirements')}
        {field('title', 'Title')}
        <SelectField label="Company" value={draft.companyKey} onChange={(e) => onChange({ companyKey: e.target.value })} disabled={Boolean(draft.workOrderKey)}>
          <option value="">Request's company</option>
          {companies.map((company) => (
            <option key={company.key} value={company.key}>
              {company.short_name}
            </option>
          ))}
        </SelectField>
      </div>
      {field('description', 'Description (optional)')}
      <div className={styles.formGrid}>
        {field('capabilities', 'Required capabilities', 'software.product, software.qa')}
        {field('dependsOn', 'Depends on items', 'requirements, build')}
        <SelectField label="Risk" value={draft.risk} onChange={(e) => onChange({ risk: e.target.value as RiskLevel })}>
          {RISK_LEVELS.map((level) => (
            <option key={level} value={level}>
              {riskLevelLabel[level]}
            </option>
          ))}
        </SelectField>
      </div>
      <div className={fieldStyles.field}>
        <label htmlFor={`${id}-criteria`} className={fieldStyles.label}>
          Acceptance criteria
        </label>
        <textarea id={`${id}-criteria`} className={styles.textarea} value={draft.criteria} onChange={(e) => onChange({ criteria: e.target.value })} />
        <span className={styles.hint}>One criterion per line.</span>
      </div>
      <div className={styles.formGrid}>
        <SelectField label="Verification method" value={draft.method} onChange={(e) => onChange({ method: e.target.value as VerificationMethod })}>
          {VERIFICATION_METHODS.map((method) => (
            <option key={method} value={method}>
              {verificationMethodLabel[method]}
            </option>
          ))}
        </SelectField>
        {field('evidence', 'Evidence the reviewer inspects', 'e.g. CI test report')}
      </div>
      <div className={styles.formGrid}>
        {field('orgUnitKey', 'Responsible org unit (optional)')}
        {field('agentHandle', 'Responsible agent (optional)')}
      </div>
      <div className={styles.actions}>
        <label className={styles.checkbox}>
          <input type="checkbox" checked={draft.required} onChange={(e) => onChange({ required: e.target.checked })} />
          Required for delivery
        </label>
        {draft.workOrderKey ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ workOrderKey: '' })}>
            Replace with a new Work Order
          </Button>
        ) : null}
        {onRemove ? (
          <Button type="button" size="sm" variant="ghost" onClick={onRemove} aria-label={`Remove item ${index + 1}`}>
            <Trash2 aria-hidden size={14} /> Remove
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}

/** Every plan version, newest first: what changed, why, who authored and who decided. */
export function PlanHistoryPanel({ plans }: { plans: CustomerRequestPlan[] }) {
  if (plans.length === 0) return null;
  return (
    <Panel title="Plan history" description="Versions are never edited or deleted; a revision supersedes the previous plan." flush className={styles.section}>
      <div className={tableStyles.wrap}>
        <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Plan versions">
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Status</th>
              <th scope="col">Authored by</th>
              <th scope="col">Decided by</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => (
              <tr key={plan.id}>
                <td data-label="Version">
                  v{plan.version}
                  {plan.supersedes_version ? <div className={styles.hint}>revises v{plan.supersedes_version}</div> : null}
                </td>
                <td data-label="Status">
                  <Badge tone={planStatusTone(plan.status)} size="sm">
                    {planStatusLabel[plan.status]}
                  </Badge>
                </td>
                <td data-label="Authored by">
                  {plan.author_display}
                  {plan.author_kind !== 'human' ? <div className={styles.hint}>{plan.author_kind === 'ai' ? 'AI agent' : 'Service'}</div> : null}
                </td>
                <td data-label="Decided by">{plan.decided_by_display ?? <span className={styles.muted}>—</span>}</td>
                <td data-label="Reason">
                  {plan.revision_reason ?? plan.decision_note ?? <span className={styles.muted}>—</span>}
                  {plan.trigger_work_order_key ? <div className={styles.hint}>after {plan.trigger_work_order_key}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
