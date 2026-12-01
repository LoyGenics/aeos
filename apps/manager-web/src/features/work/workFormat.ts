import { isApiError, isUnavailableError } from '../../api/client';
import type { AgentRunStatus, DataClassification, RiskLevel, WorkOrderState } from '../../api/types';
import type { BadgeTone } from '../../components/Badge';

export const WORK_ORDER_STATES: readonly WorkOrderState[] = [
  'draft',
  'clarifying',
  'ready',
  'approved',
  'queued',
  'running',
  'review',
  'rework_required',
  'accepted',
  'delivered',
  'blocked',
  'failed',
  'rejected',
  'cancelled',
] as const;

export const RISK_LEVELS: readonly RiskLevel[] = ['low', 'medium', 'high', 'critical'] as const;

export const workOrderStateLabel: Record<WorkOrderState, string> = {
  draft: 'Draft',
  clarifying: 'Clarifying',
  ready: 'Ready',
  approved: 'Approved',
  queued: 'Queued',
  running: 'Running',
  review: 'In review',
  rework_required: 'Rework required',
  accepted: 'Accepted',
  delivered: 'Delivered',
  blocked: 'Blocked',
  failed: 'Failed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export function workOrderStateTone(state: WorkOrderState): BadgeTone {
  switch (state) {
    case 'running':
    case 'queued':
    case 'approved':
    case 'clarifying':
      return 'accent';
    case 'accepted':
    case 'delivered':
      return 'success';
    case 'ready':
    case 'review':
    case 'rework_required':
    case 'blocked':
      return 'warning';
    case 'failed':
    case 'rejected':
      return 'danger';
    case 'draft':
    case 'cancelled':
      return 'neutral';
  }
}

export const riskLevelLabel: Record<RiskLevel, string> = {
  low: 'Low risk',
  medium: 'Medium risk',
  high: 'High risk',
  critical: 'Critical risk',
};

export function riskLevelTone(risk: RiskLevel): BadgeTone {
  switch (risk) {
    case 'low':
      return 'neutral';
    case 'medium':
      return 'accent';
    case 'high':
      return 'warning';
    case 'critical':
      return 'danger';
  }
}

/** Data classifications, lowest first (ADR-0040): every routing decision of the run uses it. */
export const DATA_CLASSIFICATIONS: readonly DataClassification[] = ['internal', 'confidential', 'restricted'] as const;

export const dataClassificationLabel: Record<DataClassification, string> = {
  internal: 'Internal',
  confidential: 'Confidential',
  restricted: 'Restricted',
};

export function dataClassificationTone(classification: DataClassification): BadgeTone {
  switch (classification) {
    case 'internal':
      return 'neutral';
    case 'confidential':
      return 'warning';
    case 'restricted':
      return 'danger';
  }
}

export const agentRunStatusLabel: Record<AgentRunStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  timed_out: 'Timed out',
  blocked: 'Blocked',
};

export function agentRunStatusTone(status: AgentRunStatus): BadgeTone {
  switch (status) {
    case 'queued':
    case 'running':
      return 'accent';
    case 'completed':
      return 'success';
    case 'blocked':
    case 'timed_out':
      return 'warning';
    case 'failed':
      return 'danger';
    case 'cancelled':
      return 'neutral';
  }
}

export function isWorkOrderState(value: string): value is WorkOrderState {
  return (WORK_ORDER_STATES as readonly string[]).includes(value);
}

export function isTerminalWorkOrderState(state: WorkOrderState): boolean {
  return state === 'delivered' || state === 'rejected' || state === 'cancelled';
}

export interface TransitionActionSpec {
  label: string;
  event: string;
  toState?: WorkOrderState;
  variant: 'primary' | 'secondary' | 'ghost';
  requiresApproval?: boolean;
  requiresIndependentReviewer?: boolean;
}

/**
 * Contextual transitions matching `packages/contracts/schemas/work/work-order-lifecycle.v1.json`.
 */
export function transitionsForState(state: WorkOrderState): TransitionActionSpec[] {
  switch (state) {
    case 'draft':
      return [
        { label: 'Start clarification', event: 'start_clarification', variant: 'secondary' },
        { label: 'Mark ready', event: 'mark_ready', variant: 'primary' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'clarifying':
      return [
        { label: 'Mark ready', event: 'mark_ready', variant: 'primary' },
        { label: 'Block', event: 'block', variant: 'secondary' },
        { label: 'Reject', event: 'reject', variant: 'ghost' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'ready':
      return [
        { label: 'Approve', event: 'approve', variant: 'primary', requiresApproval: true },
        { label: 'Reopen clarification', event: 'reopen_clarification', variant: 'secondary' },
        { label: 'Reject', event: 'reject', variant: 'ghost' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'approved':
      return [
        { label: 'Queue', event: 'enqueue', variant: 'primary' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'queued':
      return [
        { label: 'Start execution', event: 'start', variant: 'primary' },
        { label: 'Block', event: 'block', variant: 'secondary' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'running':
      return [
        { label: 'Submit for review', event: 'submit_for_review', variant: 'primary' },
        { label: 'Block', event: 'block', variant: 'secondary' },
        { label: 'Mark failed', event: 'fail', variant: 'ghost' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'review':
      return [
        { label: 'Accept', event: 'accept', variant: 'primary', requiresIndependentReviewer: true },
        { label: 'Request rework', event: 'request_rework', variant: 'secondary' },
        { label: 'Reject', event: 'reject', variant: 'ghost' },
      ];
    case 'rework_required':
      return [
        { label: 'Queue for rework', event: 'enqueue', variant: 'primary' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'blocked':
      return [
        { label: 'Unblock to queued', event: 'unblock', toState: 'queued', variant: 'primary' },
        { label: 'Unblock to ready', event: 'unblock', toState: 'ready', variant: 'secondary' },
        { label: 'Unblock to clarifying', event: 'unblock', toState: 'clarifying', variant: 'secondary' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'failed':
      return [
        { label: 'Retry', event: 'retry', variant: 'primary' },
        { label: 'Cancel', event: 'cancel', variant: 'ghost' },
      ];
    case 'accepted':
      return [{ label: 'Deliver', event: 'deliver', variant: 'primary' }];
    case 'delivered':
    case 'rejected':
    case 'cancelled':
      return [];
  }
}

export interface FormattedProblem {
  title: string;
  detail: string | null;
  fieldErrors: string[];
}

export function formatProblemError(error: unknown, fallback = 'The request could not be completed.'): FormattedProblem {
  if (isUnavailableError(error)) {
    return {
      title: 'Core API unavailable',
      detail: 'The AEOS Core API could not be reached. Retry shortly.',
      fieldErrors: [],
    };
  }
  if (isApiError(error)) {
    const fieldErrors: string[] = [];
    if (error.problem.errors) {
      for (const [field, messages] of Object.entries(error.problem.errors)) {
        for (const msg of messages) {
          fieldErrors.push(`${field}: ${msg}`);
        }
      }
    }
    return {
      title: error.problem.title,
      detail: error.problem.detail ?? null,
      fieldErrors,
    };
  }
  return {
    title: 'Request failed',
    detail: error instanceof Error ? error.message : fallback,
    fieldErrors: [],
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function readNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function readBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key];
  return typeof value === 'boolean' ? value : null;
}

export function readStringArray(record: Record<string, unknown>, key: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export interface ParsedRequirement {
  id: string;
  statement: string;
  priority: string | null;
  source: string | null;
}

export function parseRequirement(raw: Record<string, unknown>, index: number): ParsedRequirement {
  return {
    id: readString(raw, 'id') ?? `REQ-${index + 1}`,
    statement: readString(raw, 'statement') ?? readString(raw, 'description') ?? '—',
    priority: readString(raw, 'priority'),
    source: readString(raw, 'source'),
  };
}

export interface ParsedAcceptanceCriterion {
  id: string;
  statement: string;
  requirementIds: string[];
  verificationMethod: string | null;
  verificationEvidence: string | null;
}

export function parseAcceptanceCriterion(raw: Record<string, unknown>, index: number): ParsedAcceptanceCriterion {
  const verification = isRecord(raw.verification) ? raw.verification : null;
  return {
    id: readString(raw, 'id') ?? `AC-${index + 1}`,
    statement: readString(raw, 'statement') ?? readString(raw, 'description') ?? '—',
    requirementIds: readStringArray(raw, 'requirement_ids'),
    verificationMethod: verification ? readString(verification, 'method') : null,
    verificationEvidence: verification ? readString(verification, 'evidence') : null,
  };
}

export interface ParsedBudget {
  currency: string;
  limit: string;
  tokenLimit: number | null;
  maxRetries: number | null;
  maxReworkCycles: number | null;
  maxDelegationDepth: number | null;
  maxWallClockMinutes: number | null;
}

export function parseBudget(raw: Record<string, unknown>): ParsedBudget {
  const limitRaw = raw.limit;
  const limit =
    typeof limitRaw === 'string' && limitRaw.length > 0
      ? limitRaw
      : typeof limitRaw === 'number'
        ? String(limitRaw)
        : '—';
  return {
    currency: readString(raw, 'currency') ?? 'USD',
    limit,
    tokenLimit: readNumber(raw, 'token_limit'),
    maxRetries: readNumber(raw, 'max_retries'),
    maxReworkCycles: readNumber(raw, 'max_rework_cycles'),
    maxDelegationDepth: readNumber(raw, 'max_delegation_depth'),
    maxWallClockMinutes: readNumber(raw, 'max_wall_clock_minutes'),
  };
}
