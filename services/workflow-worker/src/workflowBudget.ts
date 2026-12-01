import { ApplicationFailure } from '@temporalio/common';
import {
  advisoryLimit,
  CLAUDE_CODE_BACKEND_KEY,
  DEFAULT_ENGINEER_BUDGETS,
  modelContextLimits,
  NO_COMMANDS_ENFORCEMENT,
  runtimeLimit,
  WorkflowBudgetLedger,
  type AgentRunRequest,
  type BudgetCostSource,
  type ExecutionMetadata,
  type LimitEnforcement,
  type ModelContextLimits,
  type WorkflowBudgetState,
} from '@aeos/execution';
import { HTTP_PLANNING_MAX_OUTPUT_TOKENS, isHttpPlanningBackend } from './httpPlanning.ts';
import type { RoutedBackend } from './types.ts';

/**
 * Workflow-wide economics (ADR-0030): which budget the ledger enforces, how each
 * routed backend's cost becomes known, the whole-workflow wall clock, and the
 * per-role context budgets derived from the routed backend and model.
 */

/** Wall clock of the whole workflow when the Work Order states none (the previous agent-activity bound). */
export const DEFAULT_WORKFLOW_WALL_CLOCK_MINUTES = 240;
/** After the deadline, the activity's own abort fires this much later so the engineer run records `timed_out` first. */
export const DEADLINE_ABORT_GRACE_MS = 30_000;
/** Planning calls' own timeout (also their recorded wall-clock limit). */
export const PLANNING_TIMEOUT_MINUTES = 15;
/** Output cap of an HTTP planning call (defined in httpPlanning.ts). */
export { HTTP_PLANNING_MAX_OUTPUT_TOKENS };

export type ModelRole = 'business_analyst' | 'solution_architect' | 'impact_prediction' | 'engineer_session';

/**
 * Role budgets for the supplied context block (ADR-0013 §4, ADR-0030). One verified
 * block reaches every model input of a run (ADR-0019), so the packet must fit the
 * tightest role. `outputReserveTokens` is what the role's answer may need;
 * `suppliedContextShare` caps the block at a share of the role's window so the rest
 * stays free for the role's own work (repository reading, tool output, the session).
 * Independent QA is deterministic (no model input) and has no context budget.
 */
export const ROLE_CONTEXT_BUDGETS: Readonly<Record<ModelRole, { outputReserveTokens: number; suppliedContextShare: number }>> = {
  business_analyst: { outputReserveTokens: 8_000, suppliedContextShare: 0.5 },
  solution_architect: { outputReserveTokens: 8_000, suppliedContextShare: 0.5 },
  impact_prediction: { outputReserveTokens: 8_000, suppliedContextShare: 0.5 },
  engineer_session: { outputReserveTokens: 32_000, suppliedContextShare: 0.25 },
};

/**
 * The HTTP planning call refuses more than 64 KiB of prompt and schema
 * (httpPlanning.ts); the block gets at most this many estimated tokens of it.
 */
export const HTTP_PLANNING_CONTEXT_TOKENS = 12_000;

export interface RoleContextBudget {
  role: ModelRole;
  limits: ModelContextLimits;
  outputReserveTokens: number;
  suppliedContextTokens: number;
}

export interface SuppliedContextBudget {
  roles: RoleContextBudget[];
  /** Budget the context packet is assembled with (the tightest role). */
  packet: { modelContextWindow: number; outputReserveTokens: number; maxInputTokens: number };
  /** Independent QA runs deterministic commands only. */
  qa: 'not_applicable';
}

/** Model a call on `backend` uses: an explicit Claude model request applies to Claude Code only (ADR-0022). */
export function modelForBackend(backend: Pick<RoutedBackend, 'key' | 'model'> | undefined, claudeModel: string | null | undefined): string | null {
  if (!backend) return claudeModel ?? null;
  if (backend.key === CLAUDE_CODE_BACKEND_KEY) return claudeModel ?? backend.model ?? null;
  return backend.model ?? null;
}

/** Context budget per role from the routed backends and models, and the packet budget that fits all of them. */
export function suppliedContextBudget(
  routing: { engineer: Pick<RoutedBackend, 'key' | 'model'>; planning: Pick<RoutedBackend, 'key' | 'model'> },
  claudeModel?: string | null,
): SuppliedContextBudget {
  const backendFor = (role: ModelRole) => (role === 'business_analyst' || role === 'solution_architect' ? routing.planning : routing.engineer);
  const roles = (Object.keys(ROLE_CONTEXT_BUDGETS) as ModelRole[]).map((role): RoleContextBudget => {
    const backend = backendFor(role);
    const limits = modelContextLimits(backend.key, modelForBackend(backend, claudeModel));
    const policy = ROLE_CONTEXT_BUDGETS[role];
    const outputReserveTokens = Math.min(policy.outputReserveTokens, Math.floor(limits.contextWindow / 4));
    let suppliedContextTokens = Math.min(Math.floor(limits.contextWindow * policy.suppliedContextShare), limits.contextWindow - outputReserveTokens);
    if (isHttpPlanningBackend(backend.key)) suppliedContextTokens = Math.min(suppliedContextTokens, HTTP_PLANNING_CONTEXT_TOKENS);
    return { role, limits, outputReserveTokens, suppliedContextTokens };
  });
  const modelContextWindow = Math.min(...roles.map((r) => r.limits.contextWindow));
  return {
    roles,
    packet: {
      modelContextWindow,
      outputReserveTokens: Math.min(Math.max(...roles.map((r) => r.outputReserveTokens)), Math.floor(modelContextWindow / 4)),
      maxInputTokens: Math.min(...roles.map((r) => r.suppliedContextTokens)),
    },
    qa: 'not_applicable',
  };
}

/** Budgets the workflow enforces: the Work Order budget over the runner defaults (as the engineer run always had). */
export function workflowLimits(budgets: Partial<AgentRunRequest['budgets']> | undefined): AgentRunRequest['budgets'] {
  return { ...DEFAULT_ENGINEER_BUDGETS, ...(budgets ?? {}) };
}

/** How the cost of calls on `backend` becomes known (ADR-0030). */
export function costSourceFor(backend: Pick<RoutedBackend, 'key' | 'connectionKey'> & Partial<Pick<RoutedBackend, 'billing' | 'price'>>): BudgetCostSource {
  // Claude Code reports a client-side cost estimate (`total_cost_usd`) for every call and enforces `--max-budget-usd`.
  if (backend.key === CLAUDE_CODE_BACKEND_KEY) return { kind: 'reported', ref: 'claude-code-cli:total_cost_usd' };
  const ref = backend.connectionKey ? `ai_connection:${backend.connectionKey}` : null;
  if (backend.billing === 'subscription' || backend.billing === 'local_compute' || backend.billing === 'free_tier') {
    return { kind: 'subscription', ref };
  }
  const input = backend.price?.inputPerMTokUsd;
  const output = backend.price?.outputPerMTokUsd;
  if (backend.billing === 'metered_api' && typeof input === 'number' && typeof output === 'number') {
    return { kind: 'rate_card', inputPerMTokUsd: input, outputPerMTokUsd: output, ref };
  }
  return { kind: 'none', ref };
}

/**
 * Refuses, before any run is registered, a Work Order whose budget the ledger could
 * not enforce: a zero limit, a non-USD cost limit, or a routed backend whose cost can
 * never be known under a USD limit (no reported cost, no configured rate, no subscription).
 */
export function assertBudgetEnforceable(limits: AgentRunRequest['budgets'], routing: { engineer: RoutedBackend; planning: RoutedBackend }): void {
  if (limits.cost_limit === '0' || limits.token_limit === 0) {
    throw ApplicationFailure.nonRetryable('The Work Order budget is zero: no model call can run within it.', 'BudgetExhausted');
  }
  if (limits.cost_limit === null) return;
  if (limits.currency !== 'USD') {
    throw ApplicationFailure.nonRetryable(
      `The Work Order budget is in ${limits.currency}; backends report and price cost in USD only, so the limit cannot be enforced.`,
      'BudgetUnenforceable',
    );
  }
  for (const [role, backend] of [['engineer', routing.engineer], ['planning', routing.planning]] as const) {
    if (costSourceFor(backend).kind === 'none') {
      throw ApplicationFailure.nonRetryable(
        `The ${role} backend "${backend.key}" reports no cost and has no AI connection with metered pricing or subscription billing, so the Work Order's USD limit cannot be enforced for it. Configure the connection's billing and pricing, or route to a backend that reports cost.`,
        'BudgetUnenforceable',
      );
    }
  }
}

export function openWorkflowLedger(workflowRef: string, limits: AgentRunRequest['budgets']): WorkflowBudgetState {
  return WorkflowBudgetLedger.open({ workflowRef, tokenLimit: limits.token_limit, costLimit: limits.cost_limit, currency: limits.currency }).snapshot();
}

/** Enforcement record of one planning call (no session, no commands; limits and the ledger). */
export function planningCallEnforcement(params: {
  backendKey: string;
  maxTurns: number | null;
  costCap: string | null;
  ledger: WorkflowBudgetState | null;
}): NonNullable<ExecutionMetadata['enforcement']> {
  const { ledger } = params;
  const limits: LimitEnforcement[] = [
    params.costCap !== null && params.backendKey === CLAUDE_CODE_BACKEND_KEY
      ? runtimeLimit('cost_limit', params.costCap, 'claude-code-cli --max-budget-usd with the workflow budget that remained (client-side estimate; may overshoot by one turn)')
      : advisoryLimit('cost_limit', ledger?.limits.cost_limit ?? null),
    // The ledger refuses a call before it starts; nothing stops a CLI call mid-way at a token count (see workflow_budget).
    advisoryLimit('token_limit', ledger?.limits.token_limit ?? null),
    params.maxTurns !== null ? runtimeLimit('max_turns', String(params.maxTurns), `${params.backendKey} --max-turns`) : advisoryLimit('max_turns', null),
    runtimeLimit('max_wall_clock_minutes', String(PLANNING_TIMEOUT_MINUTES), 'aeos planning call timeout: the call is aborted'),
    runtimeLimit('max_retries', '0', 'aeos workflow worker: planning calls are never retried'),
  ];
  const record = ledger ? WorkflowBudgetLedger.restore(ledger).record() : null;
  return { agent_session: null, commands: { ...NO_COMMANDS_ENFORCEMENT }, limits, ...(record ? { workflow_budget: record } : {}) };
}
