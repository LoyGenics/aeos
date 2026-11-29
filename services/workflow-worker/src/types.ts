import type { AgentRunResult, ExecutionMetadata, ExperienceEpisode, RunFailure, RunStatus, UsageItem } from '@aeos/execution';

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
  /** Backend the router should prefer when it qualifies (ADR-0022); never forces an unqualified one. */
  preferredBackendKey?: string | null;
  engineerRunId: string;
  qaRunId: string;
  /** Run ids for the read-only planning calls, recorded as agent runs (token usage in FinOps). */
  businessAnalystRunId: string;
  architectRunId: string;
}

/** A router decision for one capability (ADR-0022). */
export interface RoutedBackend {
  key: string;
  connectionKey: string | null;
  model: string | null;
  availabilityStatus: string;
  unattendedUse: string;
  /** Ranking facts, in ranking order. */
  rationale: string[];
  /** Ranked alternatives that also qualified (not used within a run: each run is registered against one backend). */
  fallbacks: string[];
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
  engineerBackend: { key: string; availabilityStatus: string; unattendedUse: string } & Partial<RoutedBackend>;
  /** Backend of the read-only planning calls (absent in workflows prepared before ADR-0022: Claude Code). */
  planningBackend?: RoutedBackend;
  engineerRunId: string;
  qaRunId: string;
  businessAnalystRunId: string;
  architectRunId: string;
  repositoryRef: string;
  dataOrigin: 'production' | 'research';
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
