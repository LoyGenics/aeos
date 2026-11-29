import type { AgentRunRequest, AgentRunResult, ExecutionMetadata, ExperienceEpisode, RunFailure, RunStatus, UsageItem } from '@aeos/execution';

/** Workflow input. Run ids are allocated by the starter so retries and replays stay idempotent. */
export interface SoftwareWorkOrderInput {
  workOrderKey: string;
  businessAnalystHandle: string;
  architectHandle: string;
  engineerHandle: string;
  qaHandle: string;
  /** Absolute path of the local git repository the agents work on. */
  repoDir: string;
  /** Repository reference recorded in run metadata (e.g. github.com/org/repo). */
  repositoryRef: string;
  baseRevision?: string | null;
  problemStatement?: string | null;
  constraints?: string[];
  /** Operator-approved verification commands (argv, no shell). The architect may only select from these. */
  verificationCommands: string[][];
  dataOrigin: 'production' | 'research';
  /**
   * True when a human started the run and is watching it. Required while the
   * engineer backend's availability or unattended-use terms are unverified.
   */
  supervised: boolean;
  claude?: { model?: string | null; maxTurns?: number | null };
  /** Container policy for this repository (operator registry, ADR-0021); defaults come from the worker config. */
  sandbox?: RepositorySandboxPolicy;
  engineerRunId: string;
  qaRunId: string;
  /** Run ids for the read-only planning calls, recorded as agent runs (token usage in FinOps). */
  businessAnalystRunId: string;
  architectRunId: string;
}

/** Per-repository container policy from the operator registry (never from the web request). */
export interface RepositorySandboxPolicy {
  /** Image for verification commands, e.g. `node:22-bookworm-slim`. */
  image?: string;
  /** Give commands a network (bridge). Off unless the operator allows it explicitly. */
  allowNetworkEgress?: boolean;
  memory?: string;
  cpus?: string;
  pidsLimit?: number;
  commandTimeoutMinutes?: number;
}

/** Where agent-written commands run, decided before any run is registered (ADR-0021). */
export interface ResolvedCommandIsolation {
  mode: 'container' | 'host';
  image: string | null;
  imageDigest: string | null;
  network: 'none' | 'egress' | 'host';
  reason: string;
}

export interface AgentIdentityRef {
  agentId: string;
  handle: string;
  roleKey: string;
}

export interface PreparedWorkOrder {
  enterpriseId: string;
  company: { id: string; key: string };
  workOrder: {
    id: string;
    key: string;
    title: string;
    description: string | null;
    requirements: Array<{ id: string; statement: string }>;
    acceptanceCriteria: Array<{ id: string; statement: string }>;
  };
  governingRisk: 'low' | 'medium' | 'high' | 'critical';
  standardsLockDigest: string;
  baseRevision: string;
  contextPacketRef: { id: string; digest: string };
  agents: {
    businessAnalyst: AgentIdentityRef;
    architect: AgentIdentityRef;
    engineer: AgentIdentityRef;
    qa: AgentIdentityRef;
  };
  engineerBackend: { key: string; availabilityStatus: string; unattendedUse: string };
  engineerRunId: string;
  qaRunId: string;
  businessAnalystRunId: string;
  architectRunId: string;
  repositoryRef: string;
  dataOrigin: 'production' | 'research';
  /** Optional only for workflows prepared before ADR-0021; resolved again when missing. */
  commandIsolation?: ResolvedCommandIsolation;
  /** Engineer run budgets from the Work Order budget. */
  budgets?: Partial<AgentRunRequest['budgets']>;
}

export interface PlanningCallRecord {
  stage: 'business_analyst' | 'solution_architect';
  handle: string;
  resolvedModel: string | null;
  requestedModel: string;
  usage: UsageItem[];
  startedAt: string;
  endedAt: string;
  durationMs: number;
}

export interface EngineerOutcome {
  status: RunStatus;
  metadata: ExecutionMetadata;
  result: AgentRunResult;
}

export type SliceOutcome =
  | {
      kind: 'completed';
      engineer: EngineerOutcome;
      qaMetadata: ExecutionMetadata;
      verdict: 'accepted' | 'rework_required' | 'rejected';
      regressionsDetected: number;
      episode: ExperienceEpisode;
      planningCalls: PlanningCallRecord[];
    }
  | {
      kind: 'engineer_unsuccessful';
      engineer: EngineerOutcome;
      message: string;
      planningCalls: PlanningCallRecord[];
    };

export interface SoftwareWorkOrderResult {
  workOrderKey: string;
  engineerRunId: string;
  engineerStatus: RunStatus;
  qaRunId: string;
  qaStatus: 'completed' | 'cancelled';
  verdict: string | null;
  regressionsDetected: number | null;
  episode: { episodeId: string; version: number; digest: string } | null;
  failure: RunFailure | null;
  planningCalls: PlanningCallRecord[];
}
