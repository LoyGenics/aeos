import { CircleAlert, ClipboardList, Plus, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCompanies, useCreateWorkOrder, useWorkOrders } from '../../api/queries';
import type { DataClassification, RiskLevel, WorkOrderState, WorkOrderSummary } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CompanySwatch } from '../../components/CompanySwatch';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { Stat, StatGrid } from '../../components/Stat';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useSearchParamSetter } from '../../lib/useSearchParamState';
import {
  DATA_CLASSIFICATIONS,
  dataClassificationLabel,
  formatProblemError,
  isWorkOrderState,
  RISK_LEVELS,
  riskLevelLabel,
  riskLevelTone,
  WORK_ORDER_STATES,
  workOrderStateLabel,
  workOrderStateTone,
} from './workFormat';
import styles from './WorkOrdersPage.module.css';

const DECIMAL_PATTERN = /^[0-9]+(\.[0-9]{1,4})?$/;

export function WorkOrdersPage() {
  useDocumentTitle('Work Orders');
  const [searchParams] = useSearchParams();
  const setParams = useSearchParamSetter();
  const rawState = searchParams.get('state') ?? '';
  const stateFilter: WorkOrderState | '' = isWorkOrderState(rawState) ? rawState : '';
  const companyFilter = searchParams.get('company') ?? '';

  const [showCreateForm, setShowCreateForm] = useState(false);

  const companies = useCompanies();
  const workOrders = useWorkOrders({
    state: stateFilter || undefined,
    company: companyFilter || undefined,
  });

  const items: WorkOrderSummary[] = Array.isArray(workOrders.data) ? workOrders.data : [];
  const totalCount = items.length;
  const activeCount = items.filter(
    (wo) => wo.state === 'running' || wo.state === 'queued' || wo.state === 'approved',
  ).length;
  const blockedOrReviewCount = items.filter(
    (wo) => wo.state === 'blocked' || wo.state === 'review' || wo.state === 'rework_required',
  ).length;
  const deliveredCount = items.filter((wo) => wo.state === 'delivered').length;
  const filtered = Boolean(stateFilter || companyFilter);

  return (
    <>
      <PageHeader
        eyebrow="Work & Workforce"
        title="Work Orders"
        description="Structured business contracts owned by the Control Plane, tracked across all 14 lifecycle states with runaway caps and approval gates."
        actions={
          <Button
            variant={showCreateForm ? 'secondary' : 'primary'}
            aria-expanded={showCreateForm}
            onClick={() => setShowCreateForm((open) => !open)}
          >
            {showCreateForm ? <X aria-hidden size={16} /> : <Plus aria-hidden size={16} />}
            {showCreateForm ? 'Close form' : 'New Work Order'}
          </Button>
        }
      />

      <div className={styles.statsSection}>
        <StatGrid label="Work order counts">
          <Stat label="Total" value={totalCount} hint={filtered ? 'Matching active filters' : 'Visible work orders'} />
          <Stat label="Active / Running" value={activeCount} hint="Approved, queued or running" />
          <Stat
            label="Blocked / Review"
            value={blockedOrReviewCount}
            hint="Awaiting review, rework or unblock"
            tone={blockedOrReviewCount > 0 ? 'warning' : 'default'}
          />
          <Stat label="Delivered" value={deliveredCount} hint="Completed terminal deliveries" />
        </StatGrid>
      </div>

      {showCreateForm ? (
        <CreateWorkOrderPanel
          companies={companies.data ?? []}
          defaultCompanyKey={companyFilter}
          onCreated={() => setShowCreateForm(false)}
          onCancel={() => setShowCreateForm(false)}
        />
      ) : null}

      <Panel flush>
        <div className={fieldStyles.toolbar} role="search" aria-label="Filter work orders">
          <SelectField
            className={fieldStyles.fixed}
            label="State"
            value={stateFilter}
            onChange={(event) => setParams({ state: event.target.value || null })}
          >
            <option value="">All states</option>
            {WORK_ORDER_STATES.map((state) => (
              <option key={state} value={state}>
                {workOrderStateLabel[state]}
              </option>
            ))}
          </SelectField>

          <SelectField
            className={fieldStyles.fixed}
            label="Company"
            value={companyFilter}
            onChange={(event) => setParams({ company: event.target.value || null })}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((item) => (
              <option key={item.key} value={item.key}>
                {item.kind === 'holding' ? item.name : `${item.number} · ${item.short_name}`}
              </option>
            ))}
          </SelectField>

          {filtered ? (
            <Button variant="ghost" onClick={() => setParams({ state: null, company: null })}>
              Clear filters
            </Button>
          ) : null}
        </div>

        {workOrders.isPending ? (
          <LoadingState label="Loading work orders" rows={6} />
        ) : workOrders.isError ? (
          <ErrorState error={workOrders.error} resource="Work Orders" onRetry={() => void workOrders.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={20} />}
            title={filtered ? 'No work orders match these filters' : 'No work orders created yet'}
            description={
              filtered
                ? 'Try clearing the state or company filter.'
                : 'Create a Work Order to define scope, risk classification, budget limits and required capabilities.'
            }
          />
        ) : (
          <div className={[tableStyles.wrap, workOrders.isPlaceholderData ? styles.updating : ''].join(' ')}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-busy={workOrders.isFetching}>
              <thead>
                <tr>
                  <th scope="col">Work Order</th>
                  <th scope="col">Title</th>
                  <th scope="col">Company</th>
                  <th scope="col">Risk</th>
                  <th scope="col">State</th>
                  <th scope="col" className={tableStyles.numeric}>
                    Retries / Rework
                  </th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                {items.map((wo) => (
                  <WorkOrderRow key={wo.id} workOrder={wo} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

interface CreateWorkOrderPanelProps {
  companies: { key: string; name: string; short_name: string; kind: 'holding' | 'subsidiary'; number: string | null }[];
  defaultCompanyKey: string;
  onCreated: () => void;
  onCancel: () => void;
}

function CreateWorkOrderPanel({ companies, defaultCompanyKey, onCreated, onCancel }: CreateWorkOrderPanelProps) {
  const createWorkOrder = useCreateWorkOrder();
  const [title, setTitle] = useState('');
  const [selectedCompanyKey, setSelectedCompanyKey] = useState(defaultCompanyKey);
  const [riskClassification, setRiskClassification] = useState<RiskLevel>('low');
  const [dataClassification, setDataClassification] = useState<DataClassification>('internal');
  const [budgetLimit, setBudgetLimit] = useState('50');
  const [description, setDescription] = useState('');
  const [capabilitiesInput, setCapabilitiesInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const titleId = useId();
  const budgetId = useId();
  const descId = useId();
  const capsId = useId();

  const effectiveCompanyKey = selectedCompanyKey || companies[0]?.key || '';

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createWorkOrder.isPending) return;

    const trimmedTitle = title.trim();
    const trimmedBudget = budgetLimit.trim();
    if (trimmedTitle.length < 3) {
      setValidationError('Title must be at least 3 characters.');
      return;
    }
    if (!effectiveCompanyKey) {
      setValidationError('Select a company for this Work Order.');
      return;
    }
    if (trimmedBudget && !DECIMAL_PATTERN.test(trimmedBudget)) {
      setValidationError('Budget limit must be a non-negative decimal string (e.g. 50 or 125.50).');
      return;
    }
    setValidationError(null);

    const requiredCapabilities = Array.from(
      new Set(
        capabilitiesInput
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    );

    createWorkOrder.mutate(
      {
        company_key: effectiveCompanyKey,
        title: trimmedTitle,
        description: description.trim() || undefined,
        risk: { classification: riskClassification, domains: [] },
        data_classification: dataClassification,
        budget: trimmedBudget ? { currency: 'USD', limit: trimmedBudget } : undefined,
        required_capabilities: requiredCapabilities.length > 0 ? requiredCapabilities : undefined,
      },
      {
        onSuccess: () => {
          setTitle('');
          setDescription('');
          setCapabilitiesInput('');
          setBudgetLimit('50');
          setRiskClassification('low');
          setDataClassification('internal');
          onCreated();
        },
      },
    );
  };

  const serverProblem = createWorkOrder.isError ? formatProblemError(createWorkOrder.error) : null;

  return (
    <Panel
      title="New Work Order"
      description="Create a draft Work Order with risk classification, budget cap and optional capability requirements."
      className={styles.createPanel}
    >
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        {validationError ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <span>{validationError}</span>
          </div>
        ) : null}

        {serverProblem ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <div className={styles.alertBody}>
              <span className={styles.alertTitle}>{serverProblem.title}</span>
              {serverProblem.detail ? <span>{serverProblem.detail}</span> : null}
              {serverProblem.fieldErrors.length > 0 ? (
                <ul className={styles.alertList}>
                  {serverProblem.fieldErrors.map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className={fieldStyles.field}>
          <label htmlFor={titleId} className={fieldStyles.label}>
            Title
          </label>
          <input
            id={titleId}
            className={fieldStyles.input}
            type="text"
            required
            placeholder="e.g. Harden monthly report query"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        <div className={styles.formGrid}>
          <SelectField
            label="Lead company"
            value={effectiveCompanyKey}
            onChange={(event) => setSelectedCompanyKey(event.target.value)}
          >
            {companies.length === 0 ? <option value="">Loading companies…</option> : null}
            {companies.map((item) => (
              <option key={item.key} value={item.key}>
                {item.kind === 'holding' ? item.name : `${item.number} · ${item.short_name}`}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Risk classification"
            value={riskClassification}
            onChange={(event) => setRiskClassification(event.target.value as RiskLevel)}
          >
            {RISK_LEVELS.map((level) => (
              <option key={level} value={level}>
                {riskLevelLabel[level]}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Data classification"
            value={dataClassification}
            onChange={(event) => setDataClassification(event.target.value as DataClassification)}
          >
            {DATA_CLASSIFICATIONS.map((level) => (
              <option key={level} value={level}>
                {dataClassificationLabel[level]}
              </option>
            ))}
          </SelectField>

          <div className={fieldStyles.field}>
            <label htmlFor={budgetId} className={fieldStyles.label}>
              Budget limit (USD)
            </label>
            <input
              id={budgetId}
              className={fieldStyles.input}
              type="text"
              inputMode="decimal"
              placeholder="50"
              value={budgetLimit}
              onChange={(event) => setBudgetLimit(event.target.value)}
            />
          </div>
        </div>

        <div className={fieldStyles.field}>
          <label htmlFor={descId} className={fieldStyles.label}>
            Description
          </label>
          <textarea
            id={descId}
            className={styles.textarea}
            placeholder="Scope, problem statement, or operational constraints"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        <div className={fieldStyles.field}>
          <label htmlFor={capsId} className={fieldStyles.label}>
            Required capability keys (optional)
          </label>
          <input
            id={capsId}
            className={fieldStyles.input}
            type="text"
            placeholder="software.requirements-engineering, software.qa"
            value={capabilitiesInput}
            onChange={(event) => setCapabilitiesInput(event.target.value)}
          />
          <span className={styles.hint}>Comma-separated capability keys from the organization taxonomy.</span>
        </div>

        <div className={styles.formActions}>
          <Button type="submit" variant="primary" disabled={createWorkOrder.isPending}>
            {createWorkOrder.isPending ? 'Creating…' : 'Create Work Order'}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={createWorkOrder.isPending}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function WorkOrderRow({ workOrder }: { workOrder: WorkOrderSummary }) {
  return (
    <tr>
      <td data-label="Work Order" className={tableStyles.nowrap}>
        <Link to={paths.workOrder(workOrder.key)} className={styles.keyLink}>
          <KeyText>{workOrder.key}</KeyText>
        </Link>
      </td>
      <td data-label="Title">
        <span className={tableStyles.primary}>{workOrder.title}</span>
        {workOrder.required_capabilities.length > 0 ? (
          <div className={styles.capList} aria-label="Required capabilities">
            {workOrder.required_capabilities.map((cap) => (
              <span key={cap} className={styles.capChip}>
                {cap}
              </span>
            ))}
          </div>
        ) : null}
      </td>
      <td data-label="Company">
        <span className={styles.companyCell}>
          <CompanySwatch color={workOrder.company.color} />
          <Link to={paths.company(workOrder.company.key)}>{workOrder.company.short_name}</Link>
        </span>
      </td>
      <td data-label="Risk" className={tableStyles.nowrap}>
        <Badge tone={riskLevelTone(workOrder.risk_classification)}>{riskLevelLabel[workOrder.risk_classification]}</Badge>
      </td>
      <td data-label="State" className={tableStyles.nowrap}>
        <Badge tone={workOrderStateTone(workOrder.state)}>{workOrderStateLabel[workOrder.state]}</Badge>
        {workOrder.deadline_overdue ? (
          <>
            {' '}
            <Badge tone="danger" size="sm" title={workOrder.deadline_at ? `Deadline ${formatDateTime(workOrder.deadline_at)}` : undefined}>
              Overdue
            </Badge>
          </>
        ) : null}
      </td>
      <td data-label="Retries / Rework" className={tableStyles.numeric}>
        {workOrder.retries_used} / {workOrder.rework_cycles_used}
      </td>
      <td data-label="Created" className={tableStyles.nowrap}>
        {formatDateTime(workOrder.created_at)}
      </td>
    </tr>
  );
}
