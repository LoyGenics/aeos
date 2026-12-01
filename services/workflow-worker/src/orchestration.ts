import type { AgentIdentity, ArchitecturalPlan, SolutionArchitectAgent, SolutionArchitectInput } from '@aeos/execution';
import type { PreparedWorkOrder } from './types.ts';

/**
 * Orchestration strategy (ADR-0030). `full` is the default and the only strategy
 * the worker uses unless a starter asks for another: Business Analyst → Solution
 * Architect → impact prediction → engineer → before/after regression check →
 * independent QA.
 *
 * `compact` skips the separate Solution Architect model call for low-risk, small
 * Work Orders: the plan is derived deterministically from the operator-approved
 * verification commands, every one of which must pass for every acceptance
 * criterion (stricter coverage than an architect's selection). Nothing else
 * changes: the impact prediction, the engineer's own checks, the before/after
 * regression check and independent QA run exactly as in `full`. A `compact`
 * request that is not eligible runs `full`, and the decision is recorded.
 */

export type OrchestrationStrategy = 'full' | 'compact';
export const ORCHESTRATION_STRATEGIES: ReadonlyArray<OrchestrationStrategy> = ['full', 'compact'];

/** Largest number of requester acceptance criteria a Work Order may have for `compact`. */
export const COMPACT_MAX_ACCEPTANCE_CRITERIA = 3;

export interface OrchestrationDecision {
  requested: OrchestrationStrategy;
  ran: OrchestrationStrategy;
  reason: string;
}

export function selectOrchestrationStrategy(input: {
  requested?: OrchestrationStrategy | null;
  risk: PreparedWorkOrder['governingRisk'];
  acceptanceCriteria: number;
}): OrchestrationDecision {
  const requested = input.requested ?? 'full';
  if (requested === 'full') return { requested, ran: 'full', reason: 'Default strategy.' };
  if (input.risk !== 'low') {
    return { requested, ran: 'full', reason: `compact needs low risk; this Work Order is ${input.risk} risk, so the architect stage runs.` };
  }
  if (input.acceptanceCriteria < 1 || input.acceptanceCriteria > COMPACT_MAX_ACCEPTANCE_CRITERIA) {
    return {
      requested,
      ran: 'full',
      reason: `compact needs 1 to ${COMPACT_MAX_ACCEPTANCE_CRITERIA} requester acceptance criteria; this Work Order has ${input.acceptanceCriteria}.`,
    };
  }
  return {
    requested,
    ran: 'compact',
    reason: `Low risk with ${input.acceptanceCriteria} acceptance criteria: the architect call is skipped; every approved verification command checks every criterion; prediction, regression check and independent QA unchanged.`,
  };
}

/**
 * The plan `compact` uses instead of an architect call: no model input, only the
 * operator-approved commands, each mapped to every acceptance criterion.
 */
export class DeterministicPlanArchitect implements SolutionArchitectAgent {
  readonly identity: AgentIdentity;
  private readonly approvedCommands: ReadonlyArray<ReadonlyArray<string>>;

  constructor(identity: AgentIdentity, approvedCommands: ReadonlyArray<ReadonlyArray<string>>) {
    if (approvedCommands.length === 0) throw new Error('DeterministicPlanArchitect requires at least one approved verification command');
    this.identity = identity;
    this.approvedCommands = approvedCommands;
  }

  design(input: SolutionArchitectInput): ArchitecturalPlan {
    const acIds = input.requirements.acceptance_criteria.map((ac) => ac.id);
    return {
      summary: input.requirements.request_summary,
      targets: [],
      constraints: [...input.requirements.constraints],
      invariantsAtRisk: [],
      engineerVerificationCommands: this.approvedCommands.map((command) => [...command]),
      qaVerificationCommands: this.approvedCommands.map((command, index) => ({
        acIds,
        command: [...command],
        description: `Approved verification command ${index + 1} (compact strategy: checks every acceptance criterion).`,
      })),
    };
  }
}
