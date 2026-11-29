import { CalendarClock, ChevronDown, ChevronRight, CircleAlert, Pause, Play, Plus, Zap } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCompanies } from '../../api/queries';
import { useSchedule, useScheduleAction, useScheduleOccurrences, useSchedules, type ScheduleAction } from '../../api/scheduling';
import type { Schedule, ScheduleOccurrence, ScheduleStatus } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, shortHash } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useSearchParamSetter } from '../../lib/useSearchParamState';
import { formatProblemError } from '../work/workFormat';
import { CreateScheduleForm } from './CreateScheduleForm';
import {
  budgetPeriodLabel,
  describeTarget,
  describeTrigger,
  formatUsd,
  occurrenceStatusLabel,
  occurrenceStatusTone,
  occurrenceTriggerLabel,
  overlapPolicyLabel,
  SCHEDULE_STATUSES,
  scheduleStatusLabel,
  scheduleStatusTone,
} from './scheduleFormat';
import styles from './SchedulesPage.module.css';

function parseStatus(raw: string | null): ScheduleStatus | '' {
  return raw && (SCHEDULE_STATUSES as readonly string[]).includes(raw) ? (raw as ScheduleStatus) : '';
}

/**
 * Scheduled Operations (ADR-0023): one-time, recurring and event-triggered
 * schedules that create Work Orders or run deterministic operations such as a
 * Technology Radar scan. Occurrences fire once each through the workflow worker.
 */
export function SchedulesPage() {
  useDocumentTitle('Scheduled Operations');
  const [searchParams] = useSearchParams();
  const setParams = useSearchParamSetter();
  const companyFilter = searchParams.get('company') ?? '';
  const statusFilter = parseStatus(searchParams.get('status'));
  const [creating, setCreating] = useState(false);

  const companies = useCompanies();
  const schedules = useSchedules({ company: companyFilter || undefined, status: statusFilter || undefined });
  const items: Schedule[] = Array.isArray(schedules.data) ? schedules.data : [];

  return (
    <>
      <PageHeader
        eyebrow="Work & Workforce"
        title="Scheduled Operations"
        description="One-time, recurring and event-triggered operations. Each occurrence fires exactly once through the workflow worker, within the schedule's budget, overlap and retry limits. Scheduled Work Orders still need a person or a standing approval policy to be approved."
        actions={
          creating ? null : (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden size={15} /> New schedule
            </Button>
          )
        }
      />

      <div className={styles.page}>
        {creating ? (
          <Panel title="New schedule" description="Only people who manage the company can create schedules.">
            <CreateScheduleForm onCreated={() => setCreating(false)} onCancel={() => setCreating(false)} />
          </Panel>
        ) : null}

        <div className={styles.filterBar}>
          <SelectField
            label="Company"
            className={styles.filterField}
            value={companyFilter}
            onChange={(e) => setParams({ company: e.target.value || null })}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((company) => (
              <option key={company.key} value={company.key}>
                {company.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Status"
            className={styles.filterField}
            value={statusFilter}
            onChange={(e) => setParams({ status: e.target.value || null })}
          >
            <option value="">All statuses</option>
            {SCHEDULE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {scheduleStatusLabel[status]}
              </option>
            ))}
          </SelectField>
        </div>

        {schedules.isPending ? (
          <Panel>
            <LoadingState label="Loading schedules" rows={5} />
          </Panel>
        ) : schedules.isError ? (
          <Panel>
            <ErrorState error={schedules.error} resource="Schedules" onRetry={() => void schedules.refetch()} />
          </Panel>
        ) : items.length === 0 ? (
          <Panel>
            <EmptyState
              icon={<CalendarClock size={20} />}
              title={companyFilter || statusFilter ? 'No schedules match these filters' : 'No schedules yet'}
              description="Create a schedule to run a Technology Radar scan or open a Work Order on a recurring basis or when a domain event happens."
            />
          </Panel>
        ) : (
          <ul
            role="list"
            aria-label="Schedules"
            className={[styles.cards, schedules.isPlaceholderData ? styles.updating : ''].join(' ')}
            aria-busy={schedules.isFetching}
          >
            {items.map((schedule) => (
              <ScheduleCard key={schedule.id} schedule={schedule} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ScheduleCard({ schedule }: { schedule: Schedule }) {
  const action = useScheduleAction();
  const [expanded, setExpanded] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const run = (kind: ScheduleAction) => {
    if (action.isPending) return;
    action.mutate({ id: schedule.id, action: kind }, { onSettled: () => setConfirmingCancel(false) });
  };
  const problem = action.isError ? formatProblemError(action.error) : null;
  const open = schedule.status === 'active' || schedule.status === 'paused';

  return (
    <li className={styles.card} aria-label={schedule.name}>
      <div className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <span className={styles.name}>{schedule.name}</span>
          <div className={styles.badges}>
            <Badge tone={scheduleStatusTone(schedule.status)}>{scheduleStatusLabel[schedule.status]}</Badge>
            <Badge tone="outline">{describeTrigger(schedule)}</Badge>
            <Badge tone="accent">{describeTarget(schedule)}</Badge>
          </div>
        </div>
        <div className={styles.actions}>
          {schedule.status === 'active' ? (
            <>
              <Button size="sm" variant="secondary" disabled={action.isPending} onClick={() => run('run_now')}>
                <Zap aria-hidden size={14} /> Run now
              </Button>
              <Button size="sm" variant="secondary" disabled={action.isPending} onClick={() => run('pause')}>
                <Pause aria-hidden size={14} /> Pause
              </Button>
            </>
          ) : null}
          {schedule.status === 'paused' ? (
            <Button size="sm" variant="secondary" disabled={action.isPending} onClick={() => run('resume')}>
              <Play aria-hidden size={14} /> Resume
            </Button>
          ) : null}
          {open && !confirmingCancel ? (
            <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => setConfirmingCancel(true)}>
              Cancel schedule
            </Button>
          ) : null}
          {open && confirmingCancel ? (
            <>
              <Button size="sm" variant="primary" disabled={action.isPending} onClick={() => run('cancel')}>
                Yes, cancel for good
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmingCancel(false)}>
                Keep schedule
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <dl className={styles.facts}>
        <div>
          <dt>Company</dt>
          <dd>{schedule.company.name}</dd>
        </div>
        <div>
          <dt>Next run</dt>
          <dd>
            {schedule.next_run_at
              ? formatDateTime(schedule.next_run_at)
              : schedule.trigger_kind === 'event' && schedule.status === 'active'
                ? `When ${schedule.event_type ?? 'the event'} happens`
                : '—'}
          </dd>
        </div>
        <div>
          <dt>Last occurrence</dt>
          <dd>{formatDateTime(schedule.last_occurrence_at)}</dd>
        </div>
        <div>
          <dt>Budget committed</dt>
          <dd>
            {formatUsd(schedule.budget_committed_usd)} of {formatUsd(schedule.budget_limit_usd)}{' '}
            {budgetPeriodLabel[schedule.budget_period]}
          </dd>
        </div>
        <div>
          <dt>Overlap · retries</dt>
          <dd>
            {overlapPolicyLabel[schedule.overlap_policy]} · up to {schedule.max_attempts} attempts, backoff from{' '}
            {schedule.retry_backoff_seconds}s
          </dd>
        </div>
        <div>
          <dt>Owner</dt>
          <dd>{schedule.created_by_display}</dd>
        </div>
      </dl>

      {schedule.status_reason ? <p className={styles.mutedText}>{schedule.status_reason}</p> : null}

      {problem ? (
        <div className={styles.alert} role="alert">
          <CircleAlert aria-hidden size={16} />
          <div className={styles.alertBody}>
            <strong>{problem.title}</strong>
            {problem.detail ? <span>{problem.detail}</span> : null}
          </div>
        </div>
      ) : null}

      <div>
        <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? <ChevronDown aria-hidden size={14} /> : <ChevronRight aria-hidden size={14} />}
          {expanded ? 'Hide run history' : 'Show run history'}
        </Button>
      </div>
      {expanded ? <RunHistory scheduleId={schedule.id} /> : null}
    </li>
  );
}

function RunHistory({ scheduleId }: { scheduleId: string }) {
  const detail = useSchedule(scheduleId);
  const occurrences = useScheduleOccurrences(scheduleId, { per_page: 50 });
  const rows: ScheduleOccurrence[] = occurrences.data?.data ?? [];
  const upcoming = detail.data?.upcoming_runs ?? [];
  const counts = detail.data?.occurrence_counts;

  return (
    <section className={styles.history} aria-label="Run history">
      {upcoming.length > 0 ? (
        <div>
          <p className={styles.hint}>Upcoming runs</p>
          <ul className={styles.upcoming} aria-label="Upcoming runs">
            {upcoming.map((time) => (
              <li key={time}>{formatDateTime(time)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {counts ? (
        <p className={styles.hint}>
          {counts.succeeded} succeeded · {counts.failed} failed · {counts.skipped} skipped · {counts.pending} pending ·{' '}
          {counts.claimed} running · {counts.cancelled} cancelled
        </p>
      ) : null}

      {occurrences.isPending ? (
        <LoadingState label="Loading run history" rows={3} />
      ) : occurrences.isError ? (
        <ErrorState error={occurrences.error} resource="Run history" compact onRetry={() => void occurrences.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState compact title="No occurrences yet" description="Nothing has fired for this schedule so far." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
            <thead>
              <tr>
                <th scope="col">Scheduled for</th>
                <th scope="col">Trigger</th>
                <th scope="col">Status</th>
                <th scope="col" className={tableStyles.numeric}>
                  Attempts
                </th>
                <th scope="col">Result</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((occurrence) => (
                <tr key={occurrence.id}>
                  <td data-label="Scheduled for" className={tableStyles.nowrap}>
                    {formatDateTime(occurrence.scheduled_for)}
                  </td>
                  <td data-label="Trigger">{occurrenceTriggerLabel[occurrence.trigger]}</td>
                  <td data-label="Status">
                    <Badge tone={occurrenceStatusTone(occurrence.status)}>{occurrenceStatusLabel[occurrence.status]}</Badge>
                  </td>
                  <td data-label="Attempts" className={tableStyles.numeric}>
                    {occurrence.attempts}/{occurrence.max_attempts}
                  </td>
                  <td data-label="Result">
                    {occurrence.work_order_key ? (
                      <Link to={paths.workOrder(occurrence.work_order_key)}>
                        <KeyText>{occurrence.work_order_key}</KeyText>
                      </Link>
                    ) : occurrence.radar_scan_id ? (
                      <Link to={paths.technologyRadar()}>Radar scan {shortHash(occurrence.radar_scan_id, 8)}</Link>
                    ) : (
                      <span className={tableStyles.muted}>—</span>
                    )}
                  </td>
                  <td data-label="Notes">
                    {occurrence.last_error ? <span className={styles.problemText}>{occurrence.last_error}</span> : null}
                    {occurrence.skip_reason ? <span className={styles.mutedText}>{occurrence.skip_reason}</span> : null}
                    {occurrence.status === 'pending' && occurrence.next_attempt_at ? (
                      <span className={tableStyles.secondary}>Next attempt {formatDateTime(occurrence.next_attempt_at)}</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
