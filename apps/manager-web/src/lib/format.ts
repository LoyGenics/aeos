import type { ActivitySnapshot, AgentSummary, LifecycleState, OrgUnitKind } from '../api/types';

const dateTimeFormat = new Intl.DateTimeFormat('en', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const dateFormat = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric' });
const numberFormat = new Intl.NumberFormat('en');

function parse(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = parse(value);
  return date ? dateTimeFormat.format(date) : value;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = parse(value);
  return date ? dateFormat.format(date) : value;
}

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${formatNumber(count)} ${count === 1 ? singular : plural}`;
}

export function shortHash(sha: string, length = 12): string {
  return sha.length > length ? sha.slice(0, length) : sha;
}

export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const letters = words.length >= 2 ? [words[0]?.[0], words[1]?.[0]] : [words[0]?.[0], words[0]?.[1]];
  return letters.filter(Boolean).join('').toUpperCase() || '·';
}

export const unitKindLabel: Record<OrgUnitKind, string> = {
  company_root: 'Company',
  executive_domain: 'Executive domain',
  office: 'Office',
  department: 'Department',
  team: 'Team',
  temporary_team: 'Temporary team',
};

export const lifecycleLabel: Record<LifecycleState, string> = {
  proposed: 'Proposed',
  review: 'In review',
  pilot: 'Pilot',
  active: 'Active',
  reassessment: 'Reassessment',
  merged: 'Merged',
  retired: 'Retired',
};

export const agentStatusLabel: Record<AgentSummary['status'], string> = {
  active: 'Active',
  suspended: 'Suspended',
  retired: 'Retired',
};

export const agentOriginLabel: Record<AgentSummary['origin'], string> = {
  initial_staffing: 'Initial staffing',
  org_change: 'Organization change',
  manual: 'Manually created',
};

/**
 * Activity labels. Milestone 1 has no execution backend, so the API always
 * reports `no_activity_recorded`; other states are rendered as plain text and
 * never animated.
 */
export const activityStateLabel: Record<ActivitySnapshot['state'], string> = {
  no_activity_recorded: 'No execution recorded',
  idle: 'Idle',
  running: 'Running',
  review: 'In review',
  blocked: 'Blocked',
  stale: 'Stale',
};
