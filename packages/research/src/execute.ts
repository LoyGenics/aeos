import { randomUUID } from 'node:crypto';
import {
  assembleContextPacket,
  buildContextSupply,
  renderContextSupply,
  verifyContextSupply,
  type WorkOrderContextInput,
} from '@aeos/context-intelligence';
import { digestOf } from '@aeos/contracts';
import {
  ClaudeBusinessAnalyst,
  ClaudeSolutionArchitect,
  PipelineStageError,
  runSoftwareCompanyVerticalSlice,
  type AgentIdentity,
  type AgentRunRequest,
  type AgentSessionAdapter,
  type ArchitecturalPlan,
  type BusinessAnalystAgent,
  type ClaudeStructuredCallOptions,
  type CommandSandbox,
  type LocalRunOutput,
  type RequirementsAnalysis,
  type SolutionArchitectAgent,
  type SuppliedModelContext,
  type UsageItem,
  type VerticalSliceResult,
} from '@aeos/execution';
import type { ArmContext } from './arms.ts';
import type { Dataset, DatasetTask } from './dataset.ts';
import type { Arm, ResearchTenant } from './manifest.ts';

/**
 * One task × arm through the software Work Order pipeline: the context packet
 * is assembled by `@aeos/context-intelligence` with the arm's memory decision,
 * paired with its content and verified (ADR-0019), then
 * `runSoftwareCompanyVerticalSlice` runs Business Analyst → Solution Architect →
 * Engineer (sealed impact prediction before any change) → paired before/after
 * regression check → independent QA → sealed episode, with every agent-written
 * command in the command sandbox (ADR-0021).
 */

export const RESEARCH_AGENTS: Readonly<Record<'businessAnalyst' | 'architect' | 'engineer' | 'qa', Omit<AgentIdentity, 'agentId'>>> = {
  businessAnalyst: { handle: 'research.ceb.business-analyst', roleKey: 'business-analyst' },
  architect: { handle: 'research.ceb.solution-architect', roleKey: 'solution-architect' },
  engineer: { handle: 'research.ceb.backend-engineer', roleKey: 'backend-engineer' },
  qa: { handle: 'research.ceb.qa-engineer', roleKey: 'qa-engineer' },
};

export interface EngineerFactoryInput {
  dataset: Dataset;
  task: DatasetTask;
  arm: Arm;
  condition: string;
  suppliedContext: SuppliedModelContext;
}

/** Builds the engineer session adapter for one run (Claude Code, or a test double). */
export type EngineerFactory = (input: EngineerFactoryInput) => AgentSessionAdapter;

export interface PreparedContext {
  workOrder: WorkOrderContextInput;
  supplied: SuppliedModelContext;
  packetRef: { id: string; digest: string };
  experienceTokensEstimated: number | null;
}

/** Assembles, supplies and renders the context of one run for the research tenant. */
export function prepareRunContext(params: {
  dataset: Dataset;
  task: DatasetTask;
  tenant: ResearchTenant;
  armContext: ArmContext;
  repoDir: string;
  workOrderId: string;
  executionId: string;
  registryRoot: string;
  registryDigest: string;
}): PreparedContext {
  const { task, tenant } = params;
  const workOrder: WorkOrderContextInput = {
    id: params.workOrderId,
    title: task.visible.title,
    objective: task.visible.description,
    requirements: task.visible.requirements.map((r) => ({ id: r.id, text: r.statement })),
    acceptanceCriteria: task.visible.acceptance_criteria.map((a) => ({ id: a.id, text: a.statement })),
    constraints: [...task.visible.constraints, ...params.armContext.extraConstraints],
    sourceRef: `aeos-research:${params.dataset.name}@${params.dataset.version}/tasks/${task.id}`,
  };
  const packet = assembleContextPacket({
    dataOrigin: 'research',
    scope: {
      enterprise_id: tenant.enterprise_id,
      company_id: tenant.company_id,
      company_key: tenant.company_key,
      work_order_id: params.workOrderId,
      execution_id: params.executionId,
    },
    taskProfile: { task_type: 'implementation', risk_level: task.visible.risk, complexity: 'standard', role: RESEARCH_AGENTS.engineer.roleKey },
    standards: { registryRoot: params.registryRoot, lockDigest: params.registryDigest },
    workOrder,
    repoDir: params.repoDir,
    memoryMode: params.armContext.memoryMode,
    ...(params.armContext.memoryMode === 'none' && params.armContext.skipReason ? { memorySkipReason: params.armContext.skipReason } : {}),
    experienceCandidates: params.armContext.candidates,
    budget: { modelContextWindow: 200_000, outputReserveTokens: 16_000 },
  });
  const supply = buildContextSupply({ packet, registryRoot: params.registryRoot, workOrder, experience: params.armContext.contents });
  verifyContextSupply(supply, {
    enterprise_id: tenant.enterprise_id,
    company_id: tenant.company_id,
    work_order_id: params.workOrderId,
    execution_id: params.executionId,
    packet_digest: digestOf(packet),
  });
  const experienceItems = packet.items.filter((item) => item.layer === 'experience');
  const tokens = experienceItems.map((item) => item.token_count);
  return {
    workOrder,
    supplied: renderContextSupply(supply),
    packetRef: { id: packet.id, digest: supply.packet_digest },
    experienceTokensEstimated: tokens.every((t): t is number => typeof t === 'number') ? tokens.reduce((s, t) => s + t, 0) : null,
  };
}

/** Requirements analysis taken verbatim from the dataset's work order (held constant across arms). */
export function datasetRequirements(task: DatasetTask, dataset: Dataset): RequirementsAnalysis {
  const checks = dataset.visibleChecks.map((check) => check.command.join(' ')).join('; ');
  return {
    schema: 'aeos.requirements-analysis/v1',
    request_summary: `${task.visible.title}. ${task.visible.description}`,
    scope: `Change the repository so that the requirements of work order "${task.visible.title}" hold.`,
    requirements: task.visible.requirements.map((r) => ({ id: r.id, statement: r.statement, priority: 'must', source: 'requester' })),
    acceptance_criteria: task.visible.acceptance_criteria.map((a) => ({
      id: a.id,
      statement: a.statement,
      requirement_ids: a.requirement_ids,
      verification: { method: 'automated_test', evidence: `Independent QA runs the repository suite (${checks}) and it exits 0.` },
    })),
    assumptions: [],
    constraints: [...task.visible.constraints],
    out_of_scope: [],
    open_questions: [],
  };
}

/** Plan with the operator-approved visible checks only; it names no files (no hint beyond the work order). */
export function datasetPlan(task: DatasetTask, dataset: Dataset): ArchitecturalPlan {
  const commands = dataset.visibleChecks.map((check) => check.command);
  return {
    summary: `${task.visible.title}: ${task.visible.description}`,
    targets: [],
    constraints: [],
    invariantsAtRisk: [],
    engineerVerificationCommands: commands,
    qaVerificationCommands: dataset.visibleChecks.map((check) => ({
      acIds: task.visible.acceptance_criteria.map((a) => a.id),
      command: check.command,
      description: check.description,
    })),
    regressionSuiteCommands: commands,
  };
}

export interface TaskExecution {
  status: 'completed' | 'engineer_unsuccessful';
  failure: string | null;
  engineerRun: LocalRunOutput;
  slice: VerticalSliceResult | null;
  /** Head revision after the run (the start revision when nothing was committed). */
  headRevision: string;
  planningUsage: UsageItem[];
  planningModels: string[];
}

export async function executeTask(params: {
  dataset: Dataset;
  task: DatasetTask;
  tenant: ResearchTenant;
  repoDir: string;
  baseRevision: string;
  workOrderId: string;
  engineerExecutionId: string;
  context: PreparedContext;
  engineerAdapter: AgentSessionAdapter;
  planning: 'dataset_fixed' | 'claude';
  planningCallOptions?: ClaudeStructuredCallOptions;
  commandSandbox: CommandSandbox;
  budgets: Partial<AgentRunRequest['budgets']>;
  research: { experimentId: string; condition: string; track: 'model_capability' | 'adaptive_agent'; seed: number };
  registryDigest: string;
  worktreeParentDir?: string;
  signal?: AbortSignal;
}): Promise<TaskExecution> {
  const identity = (key: keyof typeof RESEARCH_AGENTS): AgentIdentity => ({ ...RESEARCH_AGENTS[key], agentId: randomUUID() });
  const baIdentity = identity('businessAnalyst');
  const architectIdentity = identity('architect');
  let businessAnalyst: BusinessAnalystAgent;
  let solutionArchitect: SolutionArchitectAgent;
  let planningCalls: () => Array<{ usage: UsageItem[]; resolvedModel: string | null }> = () => [];
  if (params.planning === 'claude') {
    if (!params.planningCallOptions) throw new Error('Claude planning needs planningCallOptions');
    const brief = {
      key: `CEB-${params.task.id}`,
      title: params.task.visible.title,
      description: params.task.visible.description,
      requirements: params.task.visible.requirements.map((r) => ({ id: r.id, statement: r.statement })),
      acceptanceCriteria: params.task.visible.acceptance_criteria.map((a) => ({ id: a.id, statement: a.statement })),
    };
    const ba = new ClaudeBusinessAnalyst(baIdentity, brief, params.planningCallOptions, { modelContext: params.context.supplied });
    const architect = new ClaudeSolutionArchitect(architectIdentity, params.dataset.visibleChecks.map((c) => c.command), params.planningCallOptions, {
      modelContext: params.context.supplied,
    });
    businessAnalyst = ba;
    solutionArchitect = architect;
    planningCalls = () => [...ba.calls, ...architect.calls];
  } else {
    businessAnalyst = { identity: baIdentity, analyze: () => datasetRequirements(params.task, params.dataset) };
    solutionArchitect = { identity: architectIdentity, design: () => datasetPlan(params.task, params.dataset) };
  }
  const planningUsage = () => planningCalls().flatMap((call) => call.usage);
  const planningModels = () => [...new Set(planningCalls().map((call) => call.resolvedModel).filter((m): m is string => typeof m === 'string'))];

  try {
    const slice = await runSoftwareCompanyVerticalSlice({
      scope: {
        enterpriseId: params.tenant.enterprise_id,
        companyId: params.tenant.company_id,
        companyKey: params.tenant.company_key,
        projectKey: `${params.dataset.name}-${params.task.id}`.toLowerCase(),
        workOrderId: params.workOrderId,
        repositoryRef: params.dataset.repository.ref,
        repoDir: params.repoDir,
        baseRevision: params.baseRevision,
      },
      dataOrigin: 'research',
      governingRisk: params.task.visible.risk,
      problemStatement: `${params.task.visible.title}. ${params.task.visible.description}`,
      constraints: params.context.workOrder.constraints ?? [],
      standardsLockDigest: params.registryDigest,
      contextPacketRef: params.context.packetRef,
      businessAnalyst,
      solutionArchitect,
      engineer: { identity: identity('engineer'), adapter: params.engineerAdapter },
      qa: { identity: identity('qa') },
      commandSandbox: params.commandSandbox,
      budgets: params.budgets,
      ...(params.worktreeParentDir ? { worktreeOptions: { worktreeParentDir: params.worktreeParentDir } } : {}),
      ...(params.signal ? { signal: params.signal } : {}),
      research: { experimentId: params.research.experimentId, condition: params.research.condition, track: params.research.track, seed: params.research.seed },
      engineerExecutionId: params.engineerExecutionId,
      suppliedContext: params.context.supplied,
    });
    return {
      status: 'completed',
      failure: null,
      engineerRun: slice.engineerRun,
      slice,
      headRevision: slice.engineerRun.worktreeOutcome?.headRevision ?? params.baseRevision,
      planningUsage: planningUsage(),
      planningModels: planningModels(),
    };
  } catch (error) {
    if (error instanceof PipelineStageError && error.engineerRun) {
      return {
        status: 'engineer_unsuccessful',
        failure: error.message.slice(0, 1000),
        engineerRun: error.engineerRun,
        slice: null,
        headRevision: params.baseRevision,
        planningUsage: planningUsage(),
        planningModels: planningModels(),
      };
    }
    throw error;
  }
}
