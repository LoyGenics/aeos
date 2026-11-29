import { CalendarPlus, CircleAlert, ShieldAlert } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useCompanies } from '../../api/queries';
import { useCreateSchedule } from '../../api/scheduling';
import type {
  RiskLevel,
  ScheduleBudgetPeriod,
  ScheduleCreateRequest,
  ScheduleNotifyOn,
  ScheduleOverlapPolicy,
  ScheduleTargetKind,
  ScheduleTriggerKind,
} from '../../api/types';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { SelectField } from '../../components/SelectField';
import { formatProblemError, RISK_LEVELS, riskLevelLabel } from '../work/workFormat';
import { browserTimeZone, budgetPeriodLabel, EVENT_TYPES, overlapPolicyLabel } from './scheduleFormat';
import styles from './SchedulesPage.module.css';

const ACCEPTED_PRESET = 'work_order.accepted';
const USD_PATTERN = /^[0-9]{1,10}(\.[0-9]{1,2})?$/;
const NOTIFY_OPTIONS: readonly ScheduleNotifyOn[] = ['succeeded', 'failed', 'skipped'] as const;
const OVERLAP_POLICIES: readonly ScheduleOverlapPolicy[] = ['skip', 'queue', 'allow'] as const;
const BUDGET_PERIODS: readonly ScheduleBudgetPeriod[] = ['day', 'week', 'month'] as const;

interface FormState {
  name: string;
  companyKey: string;
  description: string;
  triggerKind: ScheduleTriggerKind;
  runAt: string;
  cronExpression: string;
  timezone: string;
  eventChoice: string;
  targetKind: ScheduleTargetKind;
  title: string;
  risk: RiskLevel;
  workOrderBudget: string;
  submitForApproval: boolean;
  repositoryKey: string;
  overlapPolicy: ScheduleOverlapPolicy;
  maxAttempts: string;
  retryBackoffSeconds: string;
  budgetLimit: string;
  budgetPeriod: ScheduleBudgetPeriod;
  notifyOn: ScheduleNotifyOn[];
}

function initialState(): FormState {
  return {
    name: '',
    companyKey: '',
    description: '',
    triggerKind: 'cron',
    runAt: '',
    cronExpression: '',
    timezone: browserTimeZone(),
    eventChoice: ACCEPTED_PRESET,
    targetKind: 'work_order_template',
    title: '',
    risk: 'low',
    workOrderBudget: '10.00',
    submitForApproval: true,
    repositoryKey: 'aeos',
    overlapPolicy: 'skip',
    maxAttempts: '3',
    retryBackoffSeconds: '60',
    budgetLimit: '100.00',
    budgetPeriod: 'month',
    notifyOn: ['failed', 'skipped'],
  };
}

/** Builds the request body or returns the first problem the person must fix. */
function buildRequest(state: FormState, companyKey: string): ScheduleCreateRequest | string {
  const name = state.name.trim();
  if (name.length < 3) return 'Give the schedule a name of at least 3 characters.';
  if (!companyKey) return 'Choose a company.';
  if (!USD_PATTERN.test(state.budgetLimit.trim())) return 'Budget limit must be an amount in USD, e.g. 100 or 100.00.';

  const trigger: Partial<ScheduleCreateRequest> = { trigger_kind: state.triggerKind, timezone: state.timezone.trim() || 'UTC' };
  if (state.triggerKind === 'once') {
    const runAt = new Date(state.runAt);
    if (!state.runAt || Number.isNaN(runAt.getTime())) return 'Choose when the one-time run should happen.';
    trigger.run_at = runAt.toISOString();
  } else if (state.triggerKind === 'cron') {
    if (!state.cronExpression.trim()) return 'Enter a cron expression, e.g. 0 9 * * 1 for Mondays at 09:00.';
    trigger.cron_expression = state.cronExpression.trim();
  } else if (state.eventChoice === ACCEPTED_PRESET) {
    trigger.event_type = 'work_order.state_changed';
    trigger.event_filter = { to_state: 'accepted' };
  } else {
    trigger.event_type = state.eventChoice;
    trigger.event_filter = {};
  }

  let target: Record<string, unknown>;
  if (state.targetKind === 'work_order_template') {
    const title = state.title.trim();
    if (title.length < 3) return 'Give the Work Order a title of at least 3 characters.';
    if (!USD_PATTERN.test(state.workOrderBudget.trim())) return 'Work Order budget limit must be an amount in USD.';
    target = {
      title,
      risk: { classification: state.risk, domains: [] },
      budget: { limit: state.workOrderBudget.trim(), currency: 'USD' },
      submit_for_approval: state.submitForApproval,
    };
  } else if (state.targetKind === 'evolution_expire_temporary') {
    target = {};
  } else {
    const repositoryKey = state.repositoryKey.trim();
    if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(repositoryKey)) {
      return 'Repository key must be a registered key such as aeos (lowercase letters, digits, . _ -).';
    }
    target = { repository_key: repositoryKey };
  }

  return {
    company_key: companyKey,
    name,
    description: state.description.trim() || null,
    ...trigger,
    trigger_kind: state.triggerKind,
    target_kind: state.targetKind,
    target,
    overlap_policy: state.overlapPolicy,
    max_attempts: Number(state.maxAttempts),
    retry_backoff_seconds: Number(state.retryBackoffSeconds),
    budget_limit_usd: state.budgetLimit.trim(),
    budget_period: state.budgetPeriod,
    notify_on: state.notifyOn,
  };
}

export function CreateScheduleForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
  const id = useId();
  const companies = useCompanies();
  const create = useCreateSchedule();
  const [state, setState] = useState<FormState>(initialState);
  const [localError, setLocalError] = useState<string | null>(null);
  const companyList = companies.data ?? [];
  const companyKey = state.companyKey || companyList[0]?.key || '';

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setState((previous) => ({ ...previous, [key]: value }));
  const toggleNotify = (option: ScheduleNotifyOn, checked: boolean) =>
    setState((previous) => ({
      ...previous,
      notifyOn: checked ? [...previous.notifyOn.filter((o) => o !== option), option] : previous.notifyOn.filter((o) => o !== option),
    }));

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    const request = buildRequest(state, companyKey);
    if (typeof request === 'string') {
      setLocalError(request);
      return;
    }
    setLocalError(null);
    create.mutate(request, {
      onSuccess: () => {
        setState(initialState());
        onCreated();
      },
    });
  };

  const problem = create.isError ? formatProblemError(create.error) : null;
  const field = (suffix: string) => `${id}-${suffix}`;

  return (
    <form className={styles.form} onSubmit={onSubmit} aria-label="Create schedule" noValidate>
      <fieldset className={styles.formSection}>
        <legend className={styles.sectionTitle}>Schedule</legend>
        <div className={styles.formGrid}>
          <div className={fieldStyles.field}>
            <label htmlFor={field('name')} className={fieldStyles.label}>
              Name
            </label>
            <input
              id={field('name')}
              className={fieldStyles.input}
              value={state.name}
              maxLength={120}
              onChange={(e) => set('name', e.target.value)}
              placeholder="e.g. Weekly dependency radar"
            />
          </div>
          <SelectField label="Company" value={companyKey} onChange={(e) => set('companyKey', e.target.value)}>
            {companyList.map((company) => (
              <option key={company.key} value={company.key}>
                {company.name}
              </option>
            ))}
          </SelectField>
          <div className={fieldStyles.field}>
            <label htmlFor={field('description')} className={fieldStyles.label}>
              Description (optional)
            </label>
            <input
              id={field('description')}
              className={fieldStyles.input}
              value={state.description}
              maxLength={2000}
              onChange={(e) => set('description', e.target.value)}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className={styles.formSection}>
        <legend className={styles.sectionTitle}>When</legend>
        <div className={styles.formGrid}>
          <SelectField
            label="Trigger"
            value={state.triggerKind}
            onChange={(e) => set('triggerKind', e.target.value as ScheduleTriggerKind)}
          >
            <option value="cron">Recurring (cron)</option>
            <option value="once">One time</option>
            <option value="event">On a domain event</option>
          </SelectField>
          {state.triggerKind === 'once' ? (
            <div className={fieldStyles.field}>
              <label htmlFor={field('run-at')} className={fieldStyles.label}>
                Run at (your local time)
              </label>
              <input
                id={field('run-at')}
                type="datetime-local"
                className={fieldStyles.input}
                value={state.runAt}
                onChange={(e) => set('runAt', e.target.value)}
              />
            </div>
          ) : null}
          {state.triggerKind === 'cron' ? (
            <div className={fieldStyles.field}>
              <label htmlFor={field('cron')} className={fieldStyles.label}>
                Cron expression
              </label>
              <input
                id={field('cron')}
                className={fieldStyles.input}
                value={state.cronExpression}
                onChange={(e) => set('cronExpression', e.target.value)}
                placeholder="0 9 * * 1"
                aria-describedby={field('cron-hint')}
              />
              <span id={field('cron-hint')} className={styles.hint}>
                minute hour day-of-month month day-of-week, or @daily / @weekly; at most every 5 minutes.
              </span>
            </div>
          ) : null}
          {state.triggerKind === 'event' ? (
            <SelectField label="Event" value={state.eventChoice} onChange={(e) => set('eventChoice', e.target.value)}>
              <option value={ACCEPTED_PRESET}>Work Order accepted</option>
              {EVENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </SelectField>
          ) : null}
          <div className={fieldStyles.field}>
            <label htmlFor={field('timezone')} className={fieldStyles.label}>
              Time zone (IANA)
            </label>
            <input
              id={field('timezone')}
              className={fieldStyles.input}
              value={state.timezone}
              onChange={(e) => set('timezone', e.target.value)}
              placeholder="Europe/Berlin"
            />
          </div>
        </div>
      </fieldset>

      <fieldset className={styles.formSection}>
        <legend className={styles.sectionTitle}>What</legend>
        <div className={styles.formGrid}>
          <SelectField
            label="Operation"
            value={state.targetKind}
            onChange={(e) => set('targetKind', e.target.value as ScheduleTargetKind)}
          >
            <option value="work_order_template">Create a Work Order</option>
            <option value="technology_radar_scan">Run a Technology Radar scan</option>
            <option value="evolution_expire_temporary">Expire temporary teams, positions and agents (enterprise admins)</option>
          </SelectField>
          {state.targetKind === 'work_order_template' ? (
            <>
              <div className={fieldStyles.field}>
                <label htmlFor={field('title')} className={fieldStyles.label}>
                  Work Order title
                </label>
                <input
                  id={field('title')}
                  className={fieldStyles.input}
                  value={state.title}
                  maxLength={200}
                  onChange={(e) => set('title', e.target.value)}
                  placeholder="Review dependency upgrades {{date}}"
                  aria-describedby={field('title-hint')}
                />
                <span id={field('title-hint')} className={styles.hint}>
                  {'{{date}}'} is replaced with the run date.
                </span>
              </div>
              <SelectField label="Risk" value={state.risk} onChange={(e) => set('risk', e.target.value as RiskLevel)}>
                {RISK_LEVELS.map((risk) => (
                  <option key={risk} value={risk}>
                    {riskLevelLabel[risk]}
                  </option>
                ))}
              </SelectField>
              <div className={fieldStyles.field}>
                <label htmlFor={field('wo-budget')} className={fieldStyles.label}>
                  Work Order budget limit (USD)
                </label>
                <input
                  id={field('wo-budget')}
                  className={fieldStyles.input}
                  inputMode="decimal"
                  value={state.workOrderBudget}
                  onChange={(e) => set('workOrderBudget', e.target.value)}
                />
              </div>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={state.submitForApproval}
                  onChange={(e) => set('submitForApproval', e.target.checked)}
                />
                Mark ready and request approval
              </label>
            </>
          ) : state.targetKind === 'evolution_expire_temporary' ? (
            <p className={styles.hint}>
              Retires temporary structure whose expiry has passed across the whole enterprise (ADR-0024). It makes no paid
              calls; only enterprise admins can schedule it.
            </p>
          ) : (
            <div className={fieldStyles.field}>
              <label htmlFor={field('repository')} className={fieldStyles.label}>
                Repository key
              </label>
              <input
                id={field('repository')}
                className={fieldStyles.input}
                value={state.repositoryKey}
                onChange={(e) => set('repositoryKey', e.target.value)}
                aria-describedby={field('repository-hint')}
              />
              <span id={field('repository-hint')} className={styles.hint}>
                A key the workflow worker knows (aeos is its own repository); never a path.
              </span>
            </div>
          )}
        </div>
        {state.targetKind === 'work_order_template' ? (
          <p className={styles.approvalNote}>
            <ShieldAlert aria-hidden size={16} />
            <span>
              A scheduled Work Order is never approved by the schedule. It waits for a person, or for a standing approval
              policy created by someone other than you.
            </span>
          </p>
        ) : null}
      </fieldset>

      <fieldset className={styles.formSection}>
        <legend className={styles.sectionTitle}>Limits</legend>
        <div className={styles.formGrid}>
          <SelectField
            label="If the previous run is still going"
            value={state.overlapPolicy}
            onChange={(e) => set('overlapPolicy', e.target.value as ScheduleOverlapPolicy)}
          >
            {OVERLAP_POLICIES.map((policy) => (
              <option key={policy} value={policy}>
                {overlapPolicyLabel[policy]}
              </option>
            ))}
          </SelectField>
          <div className={fieldStyles.field}>
            <label htmlFor={field('attempts')} className={fieldStyles.label}>
              Max attempts
            </label>
            <input
              id={field('attempts')}
              type="number"
              min={1}
              max={10}
              className={fieldStyles.input}
              value={state.maxAttempts}
              onChange={(e) => set('maxAttempts', e.target.value)}
            />
          </div>
          <div className={fieldStyles.field}>
            <label htmlFor={field('backoff')} className={fieldStyles.label}>
              Retry backoff (seconds)
            </label>
            <input
              id={field('backoff')}
              type="number"
              min={10}
              max={3600}
              className={fieldStyles.input}
              value={state.retryBackoffSeconds}
              onChange={(e) => set('retryBackoffSeconds', e.target.value)}
            />
          </div>
          <div className={fieldStyles.field}>
            <label htmlFor={field('budget')} className={fieldStyles.label}>
              Schedule budget limit (USD)
            </label>
            <input
              id={field('budget')}
              className={fieldStyles.input}
              inputMode="decimal"
              value={state.budgetLimit}
              onChange={(e) => set('budgetLimit', e.target.value)}
            />
          </div>
          <SelectField
            label="Budget period"
            value={state.budgetPeriod}
            onChange={(e) => set('budgetPeriod', e.target.value as ScheduleBudgetPeriod)}
          >
            {BUDGET_PERIODS.map((period) => (
              <option key={period} value={period}>
                {budgetPeriodLabel[period]}
              </option>
            ))}
          </SelectField>
        </div>
        <fieldset className={styles.formSection}>
          <legend className={styles.hint}>Notify me when an occurrence</legend>
          <div className={styles.checkRow}>
            {NOTIFY_OPTIONS.map((option) => (
              <label key={option} className={styles.check}>
                <input
                  type="checkbox"
                  checked={state.notifyOn.includes(option)}
                  onChange={(e) => toggleNotify(option, e.target.checked)}
                />
                {option}
              </label>
            ))}
          </div>
        </fieldset>
      </fieldset>

      {localError || problem ? (
        <div className={styles.alert} role="alert">
          <CircleAlert aria-hidden size={16} />
          <div className={styles.alertBody}>
            {localError ? (
              <span>{localError}</span>
            ) : problem ? (
              <>
                <strong>{problem.title}</strong>
                {problem.detail ? <span>{problem.detail}</span> : null}
                {problem.fieldErrors.map((message) => (
                  <span key={message}>{message}</span>
                ))}
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={styles.formActions}>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          <CalendarPlus aria-hidden size={15} /> {create.isPending ? 'Creating…' : 'Create schedule'}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Close
        </Button>
      </div>
    </form>
  );
}
