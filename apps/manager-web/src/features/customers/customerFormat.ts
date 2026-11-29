import type {
  CustomerRequestBlocker,
  CustomerRequestPlan,
  CustomerRequestPlanItem,
  CustomerRequestPriority,
  CustomerRequestRollup,
  CustomerRequestState,
  CustomerRequestWorkItem,
  RiskLevel,
  WorkOrderState,
} from '../../api/types';
import type { BadgeTone } from '../../components/Badge';

export const CUSTOMER_REQUEST_STATES: readonly CustomerRequestState[] = [
  'received',
  'analyzing',
  'planned',
  'in_delivery',
  'delivered',
  'declined',
] as const;

export const PRIORITIES: readonly CustomerRequestPriority[] = ['low', 'normal', 'high', 'urgent'] as const;

export const customerRequestStateLabel: Record<CustomerRequestState, string> = {
  received: 'Received',
  analyzing: 'Analyzing',
  planned: 'Planned',
  in_delivery: 'In delivery',
  delivered: 'Delivered',
  declined: 'Declined',
};

export function customerRequestStateTone(state: CustomerRequestState): BadgeTone {
  switch (state) {
    case 'received':
      return 'neutral';
    case 'analyzing':
    case 'planned':
    case 'in_delivery':
      return 'accent';
    case 'delivered':
      return 'success';
    case 'declined':
      return 'danger';
  }
}

export const priorityLabel: Record<CustomerRequestPriority, string> = {
  low: 'Low priority',
  normal: 'Normal priority',
  high: 'High priority',
  urgent: 'Urgent',
};

export function priorityTone(priority: CustomerRequestPriority): BadgeTone {
  switch (priority) {
    case 'low':
    case 'normal':
      return 'neutral';
    case 'high':
      return 'warning';
    case 'urgent':
      return 'danger';
  }
}

export const planStatusLabel: Record<CustomerRequestPlan['status'], string> = {
  draft: 'Awaiting decision',
  approved: 'Current plan',
  rejected: 'Rejected',
  superseded: 'Superseded',
};

export function planStatusTone(status: CustomerRequestPlan['status']): BadgeTone {
  switch (status) {
    case 'draft':
      return 'warning';
    case 'approved':
      return 'success';
    case 'rejected':
      return 'danger';
    case 'superseded':
      return 'neutral';
  }
}

export const derivedStatusLabel: Record<CustomerRequestRollup['derived_status'], string> = {
  no_plan: 'No approved plan',
  not_started: 'Not started',
  in_progress: 'In progress',
  attention_needed: 'Needs attention',
  ready_for_delivery: 'Ready for delivery',
  delivered: 'Delivered',
};

export function derivedStatusTone(status: CustomerRequestRollup['derived_status']): BadgeTone {
  switch (status) {
    case 'no_plan':
    case 'not_started':
      return 'neutral';
    case 'in_progress':
      return 'accent';
    case 'attention_needed':
      return 'danger';
    case 'ready_for_delivery':
    case 'delivered':
      return 'success';
  }
}

export const blockerKindLabel: Record<CustomerRequestBlocker['kind'], string> = {
  dependency_not_delivered: 'Waiting on a dependency',
  work_order_blocked: 'Work Order blocked',
  work_order_failed: 'Work Order failed',
  work_order_rejected: 'Work Order rejected',
  work_order_cancelled: 'Required Work Order cancelled',
  run_stale: 'Run without recent evidence',
  approval_pending_too_long: 'Approval waiting',
  plan_decision_pending: 'Plan decision waiting',
};

export const eventLabel: Record<string, string> = {
  received: 'Request received',
  start_analysis: 'Analysis started',
  decline: 'Declined',
  plan_submitted: 'Plan submitted',
  plan_rejected: 'Plan rejected',
  approve_plan: 'Plan approved',
  plan_approved: 'Revised plan approved',
  start_delivery: 'Delivery started',
  deliver: 'Delivered',
  request_revision: 'Customer requested a revision',
  customer_accepted: 'Customer accepted',
};

/** Work Order states in which a child can still be reassigned (mirrors WorkManagement::Assignments). */
export const ASSIGNABLE_STATES: readonly WorkOrderState[] = [
  'draft',
  'clarifying',
  'ready',
  'approved',
  'blocked',
  'failed',
  'rework_required',
];

/** Children in these states are replaced, not carried, when a revision is drafted. */
export const REPLACE_ON_REVISION_STATES: readonly WorkOrderState[] = ['failed', 'rejected', 'cancelled'];

export const VERIFICATION_METHODS = [
  'manual_review',
  'automated_test',
  'build',
  'static_analysis',
  'measurement',
  'demo',
] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

export const verificationMethodLabel: Record<VerificationMethod, string> = {
  manual_review: 'Manual review',
  automated_test: 'Automated test',
  build: 'Build',
  static_analysis: 'Static analysis',
  measurement: 'Measurement',
  demo: 'Demo',
};

/** Only http(s) references are rendered as links; anything else is shown as text. */
export function isHttpUrl(reference: string): boolean {
  return /^https?:\/\/\S+$/i.test(reference);
}

export function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function splitList(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

/** "Label | reference" per line; a line without a separator uses the reference as its label. */
export function parseAttachments(text: string): { label: string; reference: string }[] {
  return splitLines(text).map((line) => {
    const index = line.indexOf('|');
    if (index < 0) return { label: line.slice(0, 200), reference: line };
    const label = line.slice(0, index).trim();
    const reference = line.slice(index + 1).trim();
    return { label: (label || reference).slice(0, 200), reference };
  });
}

/** Editable form of one plan item. */
export interface PlanItemDraft {
  ref: string;
  title: string;
  description: string;
  companyKey: string;
  capabilities: string;
  criteria: string;
  method: VerificationMethod;
  evidence: string;
  dependsOn: string;
  required: boolean;
  risk: RiskLevel;
  orgUnitKey: string;
  agentHandle: string;
  /** Existing child Work Order carried into the revision ('' creates a new one). */
  workOrderKey: string;
}

export function emptyItemDraft(index: number): PlanItemDraft {
  return {
    ref: `item-${index + 1}`,
    title: '',
    description: '',
    companyKey: '',
    capabilities: '',
    criteria: '',
    method: 'manual_review',
    evidence: '',
    dependsOn: '',
    required: true,
    risk: 'low',
    orgUnitKey: '',
    agentHandle: '',
    workOrderKey: '',
  };
}

function readCriteria(item: CustomerRequestPlanItem): { statements: string[]; method: VerificationMethod; evidence: string } {
  const statements: string[] = [];
  let method: VerificationMethod = 'manual_review';
  let evidence = '';
  for (const raw of item.acceptance_criteria) {
    if (typeof raw.statement === 'string') statements.push(raw.statement);
    const verification = raw.verification;
    if (typeof verification === 'object' && verification !== null && !Array.isArray(verification)) {
      const v = verification as Record<string, unknown>;
      if (typeof v.method === 'string' && (VERIFICATION_METHODS as readonly string[]).includes(v.method)) {
        method = v.method as VerificationMethod;
      }
      if (typeof v.evidence === 'string' && !evidence) evidence = v.evidence;
    }
  }
  return { statements, method, evidence };
}

function readRisk(item: CustomerRequestPlanItem): RiskLevel {
  const classification = item.risk?.classification;
  return classification === 'medium' || classification === 'high' || classification === 'critical' ? classification : 'low';
}

/** Prefills a revision from the current plan: children that failed or closed without acceptance get a fresh Work Order. */
export function draftsFromPlan(plan: CustomerRequestPlan, workItems: CustomerRequestWorkItem[]): PlanItemDraft[] {
  const states = new Map(workItems.map((item) => [item.ref, item.work_order.state]));
  return plan.items.map((item) => {
    const criteria = readCriteria(item);
    const key = plan.work_order_keys[item.ref] ?? '';
    const state = states.get(item.ref);
    return {
      ref: item.ref,
      title: item.title,
      description: item.description ?? '',
      companyKey: item.company_key ?? '',
      capabilities: item.required_capabilities.join(', '),
      criteria: criteria.statements.join('\n'),
      method: criteria.method,
      evidence: criteria.evidence,
      dependsOn: (item.depends_on ?? []).join(', '),
      required: item.required !== false,
      risk: readRisk(item),
      orgUnitKey: item.responsible_org_unit_key ?? '',
      agentHandle: item.responsible_agent_handle ?? '',
      workOrderKey: state && REPLACE_ON_REVISION_STATES.includes(state) ? '' : key,
    };
  });
}

/** Converts editor drafts into customer-request-plan.v1 items. */
export function itemsFromDrafts(drafts: PlanItemDraft[]): CustomerRequestPlanItem[] {
  return drafts.map((draft) => ({
    ref: draft.ref.trim(),
    title: draft.title.trim(),
    description: draft.description.trim() || null,
    company_key: draft.companyKey || null,
    required_capabilities: splitList(draft.capabilities),
    acceptance_criteria: splitLines(draft.criteria).map((statement, index) => ({
      id: `AC-${index + 1}`,
      statement,
      verification: { method: draft.method, evidence: draft.evidence.trim() },
    })),
    depends_on: splitList(draft.dependsOn),
    required: draft.required,
    risk: { classification: draft.risk, domains: [] },
    responsible_org_unit_key: draft.orgUnitKey.trim() || null,
    responsible_agent_handle: draft.agentHandle.trim() || null,
    work_order_key: draft.workOrderKey || null,
  }));
}

const REF_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Client-side checks that mirror the plan schema; the server validates again. */
export function validateDrafts(drafts: PlanItemDraft[]): string | null {
  if (drafts.length === 0) return 'Add at least one item.';
  const refs = new Set<string>();
  for (const draft of drafts) {
    const ref = draft.ref.trim();
    if (!REF_PATTERN.test(ref)) return `Item reference "${ref}" must be lowercase letters, digits and dashes.`;
    if (refs.has(ref)) return `Item reference "${ref}" is used twice.`;
    refs.add(ref);
    if (draft.title.trim().length < 3) return `Item ${ref} needs a title of at least 3 characters.`;
    if (splitList(draft.capabilities).length === 0) return `Item ${ref} needs at least one required capability.`;
    if (splitLines(draft.criteria).length === 0) return `Item ${ref} needs at least one acceptance criterion.`;
    if (draft.evidence.trim().length < 3) return `Item ${ref} needs the evidence a reviewer must inspect.`;
  }
  for (const draft of drafts) {
    const unknown = splitList(draft.dependsOn).filter((ref) => !refs.has(ref));
    if (unknown.length > 0) return `Item ${draft.ref} depends on unknown item(s): ${unknown.join(', ')}.`;
  }
  return null;
}
