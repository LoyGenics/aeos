import type { ActionItem, ActionItemEvidence, ActionItemKind } from '../../api/types';
import { paths } from '../../lib/routes';

export interface ActionKindMeta {
  label: string;
  description: string;
}

/**
 * Labels for each kind of pending human action. Extension point: a kind added
 * to `ActionItemKind` in the OpenAPI contract fails type-checking here until
 * it has a label; a kind this client does not know yet still renders through
 * `kindMeta`'s fallback.
 */
export const ACTION_ITEM_KINDS: Record<ActionItemKind, ActionKindMeta> = {
  clarification_answer: {
    label: 'Questions from the Business Analyst',
    description: 'Open questions about a Work Order. A person with transition rights answers; blocking ones keep the order from becoming ready.',
  },
  work_order_approval: {
    label: 'Work Order approvals',
    description: 'Before-execution approvals. A person with manage rights decides; never the requester when independent review applies.',
  },
  work_order_acceptance: {
    label: 'Work awaiting acceptance',
    description: 'Finished work in review. A person who is not one of its authors accepts it, sends it back or rejects it.',
  },
  lesson_verification: {
    label: 'Lessons to evaluate and verify',
    description: 'Candidate lessons need a held-out evaluation and a person who did not author them to verify.',
  },
  lesson_review: {
    label: 'Lessons past their review date',
    description: 'Withheld from agents until a person re-evaluates and re-verifies them, or retires them.',
  },
  skill_assessment: {
    label: 'Skills to assess',
    description: 'Candidate skills stay unassessed until an independent person assesses them on held-out work the agent authored.',
  },
  transfer_assessment: {
    label: 'Transfers to assess',
    description: 'Imported skills are recognized only after an independent person assesses the recipient on work it authored after the import.',
  },
  practice_decision: {
    label: 'Academy practice decisions',
    description: 'Practice drafts to mark ready, and accepted practice from which a person may open a candidate skill.',
  },
  backend_unblock: {
    label: 'Blocked execution backends',
    description: 'Only the owner installs a client, signs in or supplies a key; then an enterprise administrator re-registers the probe.',
  },
};

export function kindMeta(kind: string): ActionKindMeta {
  return ACTION_ITEM_KINDS[kind as ActionItemKind] ?? { label: kind.replace(/_/g, ' '), description: '' };
}

/** The page that performs an item's next step, or null when the client cannot tell. */
export function stepLink(item: ActionItem): { to: string; label: string } | null {
  const skillRef = item.evidence.find((evidence) => evidence.kind === 'agent_skill')?.ref;
  switch (item.step) {
    case 'answer_clarification':
      return item.subject.key ? { to: paths.workOrder(item.subject.key), label: 'Answer on the Work Order page' } : null;
    case 'decide_approval':
      return { to: paths.approvals(), label: 'Decide on the Approvals page' };
    case 'accept_work':
      return { to: paths.approvals(), label: 'Review on the Approvals page' };
    case 'evaluate_lesson':
      return { to: paths.lesson(item.subject.id), label: 'Evaluate on the lesson page' };
    case 'verify_lesson':
      return { to: paths.lesson(item.subject.id), label: 'Verify on the lesson page' };
    case 'review_lesson':
      return { to: paths.lesson(item.subject.id), label: 'Re-evaluate on the lesson page' };
    case 'assess_skill':
      return item.agent ? { to: paths.agentCapability(item.agent.handle, { skill: item.subject.id }), label: 'Assess on the agent page' } : null;
    case 'assess_transfer':
      return item.agent ? { to: paths.agentCapability(item.agent.handle, { skill: skillRef }), label: 'Assess on the agent page' } : null;
    case 'mark_practice_ready':
      return item.subject.key ? { to: paths.workOrder(item.subject.key), label: 'Open the practice draft' } : null;
    case 'open_skill':
      return item.agent && item.subject.key
        ? { to: paths.agentCapability(item.agent.handle, { practice: item.subject.key }), label: 'Open a skill on the agent page' }
        : null;
    case 'unblock_backend':
      return { to: paths.connections(), label: 'Open AI connections & runners' };
    default:
      return null;
  }
}

/** In-app page showing an evidence record, or null (shown as text: episodes, documents, operator-recorded references). */
export function evidenceHref(evidence: ActionItemEvidence, item: ActionItem): string | null {
  switch (evidence.kind) {
    case 'work_order':
    case 'agent_runs':
      return paths.workOrder(evidence.ref);
    case 'approval':
      return paths.approvals();
    case 'work_order_trace':
      return `${paths.world('network')}&work_order=${encodeURIComponent(evidence.ref)}`;
    case 'lesson':
      return paths.lesson(evidence.ref);
    case 'lesson_evaluation':
      return paths.lesson(item.subject.id);
    case 'agent':
      return paths.agent(evidence.ref);
    case 'agent_skill':
    case 'capability_transfer':
    case 'capability_package':
      return item.agent ? paths.agentCapability(item.agent.handle, { skill: item.evidence.find((e) => e.kind === 'agent_skill')?.ref }) : null;
    case 'academy_brief':
      return paths.academy();
    case 'execution_backend':
      return paths.connections();
    default:
      return null;
  }
}
