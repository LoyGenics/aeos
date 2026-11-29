import type {
  Schedule,
  ScheduleBudgetPeriod,
  ScheduleOccurrence,
  ScheduleOccurrenceStatus,
  ScheduleOverlapPolicy,
  ScheduleStatus,
} from '../../api/types';
import type { BadgeTone } from '../../components/Badge';

export const SCHEDULE_STATUSES: readonly ScheduleStatus[] = ['active', 'paused', 'cancelled', 'completed'] as const;

export const scheduleStatusLabel: Record<ScheduleStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  cancelled: 'Cancelled',
  completed: 'Completed',
};

export function scheduleStatusTone(status: ScheduleStatus): BadgeTone {
  switch (status) {
    case 'active':
      return 'success';
    case 'paused':
      return 'warning';
    case 'cancelled':
      return 'neutral';
    case 'completed':
      return 'outline';
  }
}

export const occurrenceStatusLabel: Record<ScheduleOccurrenceStatus, string> = {
  pending: 'Pending',
  claimed: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
};

export function occurrenceStatusTone(status: ScheduleOccurrenceStatus): BadgeTone {
  switch (status) {
    case 'pending':
      return 'neutral';
    case 'claimed':
      return 'accent';
    case 'succeeded':
      return 'success';
    case 'failed':
      return 'danger';
    case 'skipped':
      return 'warning';
    case 'cancelled':
      return 'outline';
  }
}

export const occurrenceTriggerLabel: Record<ScheduleOccurrence['trigger'], string> = {
  schedule: 'Scheduled',
  event: 'Event',
  manual: 'Run now',
};

export const overlapPolicyLabel: Record<ScheduleOverlapPolicy, string> = {
  skip: 'Skip if the previous run is still going',
  queue: 'Queue behind the previous run',
  allow: 'Allow concurrent runs',
};

export const budgetPeriodLabel: Record<ScheduleBudgetPeriod, string> = {
  day: 'per day',
  week: 'per week',
  month: 'per month',
};

/** Domain events a schedule may react to (the server enforces the same allow-list). */
export const EVENT_TYPES = [
  'work_order.state_changed',
  'approval.resolved',
  'agent_run.completed',
  'agent_run.failed',
  'experience.episode_recorded',
  'technology_radar.scan_recorded',
] as const;

/** Human summary of when a schedule fires. */
export function describeTrigger(schedule: Schedule): string {
  switch (schedule.trigger_kind) {
    case 'once':
      return 'One time';
    case 'cron':
      return `Cron ${schedule.cron_expression ?? ''} (${schedule.timezone})`;
    case 'event': {
      const filter = Object.entries(schedule.event_filter)
        .map(([key, value]) => `${key} = ${String(value)}`)
        .join(', ');
      return `On ${schedule.event_type ?? 'event'}${filter ? ` where ${filter}` : ''}`;
    }
  }
}

export function describeTarget(schedule: Pick<Schedule, 'target_kind' | 'target'>): string {
  if (schedule.target_kind === 'technology_radar_scan') {
    const repository = typeof schedule.target.repository_key === 'string' ? schedule.target.repository_key : '—';
    return `Technology Radar scan of ${repository}`;
  }
  if (schedule.target_kind === 'evolution_expire_temporary') return 'Expiry of temporary organizational structure';
  const title = typeof schedule.target.title === 'string' ? schedule.target.title : 'untitled';
  return `Work Order “${title}”`;
}

export function formatUsd(value: string): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? `$${amount.toFixed(2)}` : value;
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
