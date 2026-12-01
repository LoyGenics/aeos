import { BellRing, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useBudgetAlerts, useCompanyBudgets, useSession, useSetCompanyBudget } from '../../api/queries';
import type {
  BudgetAlert,
  CompanyBudgetStatus,
  FinopsAgentBreakdown,
  FinopsAttribution,
  FinopsBucket,
  FinopsOrgUnitBreakdown,
} from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDate, formatDateTime, pluralize } from '../../lib/format';
import { paths } from '../../lib/routes';
import { formatProblemError } from '../work/workFormat';
import styles from './FinopsPage.module.css';

/** Formats a decimal string from the API as USD without converting it to a float. */
export function formatUsd(value: string | null): string {
  if (value === null) return 'Unbounded';
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '−' : ''}${grouped}.${fraction.padEnd(2, '0')} USD`;
}

function budgetState(status: CompanyBudgetStatus): { label: string; tone: BadgeTone } {
  if (status.monthly_limit_usd === null) return { label: 'No budget', tone: 'outline' };
  if (status.recorded_usd === null || status.exposure_usd === null) return { label: 'Cannot be bounded', tone: 'danger' };
  const percent = Number(status.percent_used ?? '0');
  if (percent >= 100) return { label: 'Budget reached', tone: 'danger' };
  if (percent >= 80) return { label: '80% reached', tone: 'warning' };
  return { label: 'Within budget', tone: 'success' };
}

/** Company monthly budgets (ADR-0037); human enterprise admins may set a new version. */
export function CompanyBudgetsPanel({ company }: { company: string | undefined }) {
  const budgets = useCompanyBudgets({ company });
  const session = useSession().data;
  const canSet =
    session?.principal.kind === 'human' && session.grants.some((grant) => grant.role === 'enterprise_admin');

  return (
    <Panel
      title="Company budgets"
      description="Monthly USD budgets per company (UTC months). Execution requests are refused when recorded cost plus executions in flight plus the Work Order's limit would exceed the budget; costs nobody measured count at their Work Order's limit."
      flush
    >
      {budgets.isPending ? (
        <LoadingState label="Loading company budgets" rows={3} />
      ) : budgets.isError ? (
        <ErrorState error={budgets.error} resource="Company budgets" onRetry={() => void budgets.refetch()} />
      ) : budgets.data.length === 0 ? (
        <EmptyState icon={<Wallet size={20} />} title="No companies in scope" description="Company budgets appear for the companies you can see." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Company budgets">
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col">Monthly budget</th>
                <th scope="col">Recorded this month</th>
                <th scope="col">Committed in flight</th>
                <th scope="col">Available</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {budgets.data.map((status) => {
                const state = budgetState(status);
                return (
                  <tr key={status.company.key}>
                    <td data-label="Company">{status.company.name}</td>
                    <td data-label="Monthly budget">
                      {status.monthly_limit_usd === null ? <span className={tableStyles.muted}>None</span> : formatUsd(status.monthly_limit_usd)}
                      {status.budget ? (
                        <span className={styles.phaseKey}>
                          Set by {status.budget.set_by_display_name} on {formatDate(status.budget.created_at)}
                        </span>
                      ) : null}
                    </td>
                    <td data-label="Recorded this month">
                      {formatUsd(status.recorded_usd)}
                      {status.unknown_cost_run_count > 0 ? (
                        <span className={styles.phaseKey}>
                          incl. {formatUsd(status.unknown_cost_charge_usd)} for {pluralize(status.unknown_cost_run_count, 'run')} with unmeasured cost
                        </span>
                      ) : null}
                    </td>
                    <td data-label="Committed in flight">
                      {formatUsd(status.committed_usd)}
                      <span className={styles.phaseKey}>{pluralize(status.open_request_count, 'execution')}</span>
                    </td>
                    <td data-label="Available">
                      {status.monthly_limit_usd === null ? <span className={tableStyles.muted}>—</span> : formatUsd(status.available_usd)}
                    </td>
                    <td data-label="Status">
                      <Badge tone={state.tone}>{state.label}</Badge>
                      {status.percent_used !== null ? <span className={styles.phaseKey}>{status.percent_used}% of budget recorded</span> : null}
                      {status.unbounded_reason ? <span className={styles.phaseKey}>{status.unbounded_reason}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {canSet && budgets.data && budgets.data.length > 0 ? <SetBudgetForm statuses={budgets.data} /> : null}
    </Panel>
  );
}

function SetBudgetForm({ statuses }: { statuses: CompanyBudgetStatus[] }) {
  const setBudget = useSetCompanyBudget();
  const [validation, setValidation] = useState<string | null>(null);
  const problem = setBudget.isError ? formatProblemError(setBudget.error) : null;
  const error = validation ?? (problem ? [problem.title, problem.detail].filter(Boolean).join('. ') : null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (setBudget.isPending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const read = (key: string) => String(values.get(key) ?? '').trim();
    const limit = read('limit');
    const reason = read('reason');
    if (limit !== '' && !/^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$/.test(limit)) {
      setValidation('Enter the monthly budget in USD with at most two decimals, or leave it empty to clear the budget.');
      return;
    }
    if (!reason) {
      setValidation('Give a reason; it is kept in the budget history.');
      return;
    }
    setValidation(null);
    setBudget.mutate(
      { companyKey: read('company'), monthly_limit_usd: limit === '' ? null : limit, reason },
      { onSuccess: () => form.reset() },
    );
  }

  return (
    <form className={styles.budgetForm} onSubmit={submit} aria-label="Set a company budget">
      <fieldset className={styles.budgetFields} disabled={setBudget.isPending}>
        <legend className={fieldStyles.label}>Set a new budget version (kept in the history)</legend>
        <SelectField label="Company" name="company" defaultValue={statuses[0]?.company.key} required>
          {statuses.map((status) => (
            <option key={status.company.key} value={status.company.key}>
              {status.company.name}
            </option>
          ))}
        </SelectField>
        <label className={fieldStyles.field}>
          <span className={fieldStyles.label}>Monthly budget (USD, empty clears it)</span>
          <input className={fieldStyles.input} name="limit" inputMode="decimal" maxLength={13} />
        </label>
        <label className={fieldStyles.field}>
          <span className={fieldStyles.label}>Reason</span>
          <input className={fieldStyles.input} name="reason" required maxLength={2000} />
        </label>
      </fieldset>
      {error ? (
        <p className={styles.formAlert} role="alert">
          {error}
        </p>
      ) : null}
      {setBudget.isSuccess ? (
        <p className={styles.formStatus} role="status">
          Budget for {setBudget.data.company.name} recorded.
        </p>
      ) : null}
      <Button type="submit" variant="primary" disabled={setBudget.isPending}>
        {setBudget.isPending ? 'Saving budget…' : 'Save budget'}
      </Button>
    </form>
  );
}

const ALERT_LABELS: Record<BudgetAlert['kind'], string> = {
  company_budget_threshold: 'Company budget',
  run_budget_exceeded: 'Run over budget',
  schedule_budget_exceeded: 'Schedule over budget',
  schedule_budget_exhausted: 'Schedule budget used up',
};

function alertTone(alert: BudgetAlert): BadgeTone {
  if (alert.kind === 'company_budget_threshold') return alert.threshold_percent === 100 ? 'danger' : 'warning';
  return alert.kind === 'schedule_budget_exhausted' ? 'warning' : 'danger';
}

/** Budget alerts recorded by core-api; nothing here is sent to an external service. */
export function BudgetAlertsPanel({ company }: { company: string | undefined }) {
  const alerts = useBudgetAlerts({ company });
  return (
    <Panel title="Budget alerts" description="Raised when month-to-date cost reaches 80% or 100% of a company budget, when a run records more than its budget, and when a schedule exceeds or uses up its budget.">
      {alerts.isPending ? (
        <LoadingState label="Loading budget alerts" rows={3} />
      ) : alerts.isError ? (
        <ErrorState error={alerts.error} resource="Budget alerts" onRetry={() => void alerts.refetch()} />
      ) : alerts.data.length === 0 ? (
        <EmptyState icon={<BellRing size={20} />} title="No budget alerts" description="No budget has been reached or exceeded in the companies you can see." />
      ) : (
        <ul role="list" className={styles.bucketList} aria-label="Budget alerts">
          {alerts.data.map((alert) => (
            <li key={alert.id} className={styles.alertRow}>
              <div className={styles.bucketInfo}>
                <span className={styles.bucketKind}>
                  <Badge tone={alertTone(alert)} size="sm">
                    {ALERT_LABELS[alert.kind]}
                    {alert.threshold_percent !== null ? ` ${alert.threshold_percent}%` : ''}
                  </Badge>{' '}
                  {alert.company.name}
                </span>
                <span className={styles.alertMessage}>{alert.message}</span>
                <span className={styles.bucketMeta}>
                  {formatDateTime(alert.raised_at)}
                  {alert.work_order_key ? (
                    <>
                      {' · '}
                      <Link to={paths.workOrder(alert.work_order_key)}>{alert.work_order_key}</Link>
                    </>
                  ) : null}
                  {alert.schedule ? ` · schedule ${alert.schedule.name}` : ''}
                </span>
              </div>
              <span className={styles.bucketAmount}>
                {formatUsd(alert.observed_usd)} / {formatUsd(alert.limit_usd)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const ATTRIBUTION_LABELS: Record<FinopsAttribution, string> = {
  attributed: '',
  not_visible: 'Outside your access',
  unattributed: 'Not attributed',
};

function BucketCell({ buckets, unknown }: { buckets: FinopsBucket[]; unknown: boolean }) {
  if (buckets.length === 0) return <span className={tableStyles.muted}>—</span>;
  return (
    <div className={styles.phaseCellList}>
      {buckets.map((bucket) => (
        <div key={`${bucket.kind}-${bucket.unit}-${bucket.currency ?? 'none'}`} className={styles.phaseCellLine}>
          <span className={styles.phaseCellKind}>{bucket.kind.replaceAll('_', ' ')}</span>
          <span className={unknown || bucket.total === null ? styles.phaseCellUnknown : styles.phaseCellVal}>
            {unknown || bucket.total === null
              ? `Unexposed (${pluralize(bucket.event_count, 'event')})`
              : `${bucket.total} ${bucket.currency ?? bucket.unit}`}
          </span>
        </div>
      ))}
    </div>
  );
}

type BreakdownRow = { key: string; name: string; detail: string | null; entry: FinopsOrgUnitBreakdown | FinopsAgentBreakdown };

function BreakdownTable({ label, subject, rows }: { label: string; subject: string; rows: BreakdownRow[] }) {
  if (rows.length === 0) return <p className={styles.emptyProvenance}>No usage events in scope.</p>;
  return (
    <div className={tableStyles.wrap}>
      <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label={label}>
        <thead>
          <tr>
            <th scope="col">{subject}</th>
            <th scope="col">Actual (Provider)</th>
            <th scope="col">Estimated (Rate card)</th>
            <th scope="col">Allocated Subscription (BYOR)</th>
            <th scope="col">Unknown (Unexposed)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <td data-label={subject}>
                <span className={styles.phaseName}>{row.name}</span>
                <span className={styles.phaseKey}>
                  {[row.detail, pluralize(row.entry.event_count, 'event')].filter(Boolean).join(' · ')}
                </span>
              </td>
              <td data-label="Actual (Provider)">
                <BucketCell buckets={row.entry.by_measurement.actual} unknown={false} />
              </td>
              <td data-label="Estimated (Rate card)">
                <BucketCell buckets={row.entry.by_measurement.estimated} unknown={false} />
              </td>
              <td data-label="Allocated Subscription (BYOR)">
                <BucketCell buckets={row.entry.by_measurement.allocated_subscription} unknown={false} />
              </td>
              <td data-label="Unknown (Unexposed)">
                <BucketCell buckets={row.entry.by_measurement.unknown} unknown />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Cost by department and by agent (C-20.3-02); provenance stays separated. */
export function CostBreakdownPanels({ byOrgUnit, byAgent }: { byOrgUnit: FinopsOrgUnitBreakdown[]; byAgent: FinopsAgentBreakdown[] }) {
  const unitRows: BreakdownRow[] = byOrgUnit.map((entry) => ({
    key: entry.org_unit?.key ?? entry.attribution,
    name: entry.org_unit?.name ?? ATTRIBUTION_LABELS[entry.attribution],
    detail: entry.company ? entry.company.name : null,
    entry,
  }));
  const agentRows: BreakdownRow[] = byAgent.map((entry) => ({
    key: entry.agent?.id ?? entry.attribution,
    name: entry.agent?.display_name ?? ATTRIBUTION_LABELS[entry.attribution],
    detail: entry.agent?.handle ?? null,
    entry,
  }));
  return (
    <>
      <Panel title="Cost by department" description="The department recorded on each usage event. Departments outside your access are grouped, never named." flush>
        <BreakdownTable label="Cost by department" subject="Department" rows={unitRows} />
      </Panel>
      <Panel title="Cost by agent" description="Agents outside your access are grouped, never named." flush>
        <BreakdownTable label="Cost by agent" subject="Agent" rows={agentRows} />
      </Panel>
    </>
  );
}
