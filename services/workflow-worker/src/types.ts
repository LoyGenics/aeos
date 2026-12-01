import type { ContextSupply } from '@aeos/context-intelligence';
import type {
  AgentRunRequest,
  AgentRunResult,
  BillingMode,
  DataSensitivity,
  ExecutionMetadata,
  ExperienceEpisode,
  RequirementsAnalysis,
  RunFailure,
  RunStatus,
  SkillEvaluationRecord,
  SuppliedModelContext,
  UsageItem,
  WorkflowBudgetState,
} from '@aeos/execution';
import type { SuppliedContextBudget } from './workflowBudget.ts';
import type { OrchestrationDecision, OrchestrationStrategy } from './orchestration.ts';
import type { CandidateRecordResult, LessonOutcomeReport } from './lessonRecorder.ts';
import type { ExperienceArm } from './memoryPolicy.ts';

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
  /** Container policy for this repository (operator registry, ADR-0021); defaults come from the worker config. */
  sandbox?: RepositorySandboxPolicy;
  engineerRunId: string;
  qaRunId: string;
  /** Run ids for the read-only planning calls, recorded as agent runs (token usage in FinOps). */
  businessAnalystRunId: string;
  architectRunId: string;
  /** Run without prior experience (memory "none", ADR-0019). */
  skipExperience?: boolean;
  /** Controlled research arm; research runs receive experience only with "with_experience". */
  experienceArm?: ExperienceArm | null;
  /** Orchestration strategy (ADR-0030); `full` unless a starter explicitly asks for `compact`. */
  orchestrationStrategy?: OrchestrationStrategy | null;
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
  /** Billing of the routed connection (`unknown` without one); decides how the ledger learns each call's cost (ADR-0030). */
  billing?: BillingMode;
  /** Configured metered prices of the routed connection (USD per million tokens). */
  price?: { inputPerMTokUsd: number | null; outputPerMTokUsd: number | null } | null;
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
    requiredCapabilities: string[];
    /** The requester's answers to earlier Business Analyst questions (ADR-0032), quoted requester data. */
    clarifications?: Array<{ id: string; question: string; answer: string }>;
  };
  governingRisk: 'low' | 'medium' | 'high' | 'critical';
  /**
   * The Work Order's data classification (ADR-0040): every model call of the run was routed with it
   * and the episode records it. Absent only in workflows prepared before ADR-0040, which routed as internal.
   */
  dataClassification?: DataSensitivity;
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
  /** The registered context packet with the verified content of the items supplied to models. */
  contextSupply: ContextSupply;
  /** Memory policy decision (why memory is on or off). */
  memory: { mode: ExecutionMetadata['harness']['memory_mode']; reason: string };
  /** Optional only for workflows prepared before ADR-0021; resolved again when missing. */
  commandIsolation?: ResolvedCommandIsolation;
  /** Engineer run budgets from the Work Order budget. */
  budgets?: Partial<AgentRunRequest['budgets']>;
  /** Opening state of the workflow budget ledger (ADR-0030); absent in workflows prepared before it. */
  workflowBudget?: WorkflowBudgetState;
  /** Wall clock of the whole workflow in minutes (Work Order budget; ADR-0030). */
  wallClockMinutes?: number;
  /** Context budgets derived from the routed backends and models (ADR-0030). */
  contextLimits?: SuppliedContextBudget;
  /** Which orchestration strategy runs and why (ADR-0030); absent means `full`. */
  orchestration?: OrchestrationDecision;
}

/** Deadline the workflow passes to the vertical slice (ADR-0030). */
export interface SliceControl {
  /** Epoch milliseconds by which the whole workflow must end. */
  deadlineAt: number;
}

/**
 * What a slice that did not finish had already spent (ADR-0030), carried in failure
 * details, cancellation details and heartbeat details so the workflow can record it.
 */
export interface SlicePartial {
  kind: 'aeos.slice-partial/v1';
  planningCalls: PlanningCallRecord[];
  budgetLedger: WorkflowBudgetState | null;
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
  /** USD cap the call ran under (the workflow budget that remained), when it had one. */
  costCap?: string | null;
  /** Skill evaluations of the call's structured output (ADR-0030); advisory. */
  skillEvaluations?: SkillEvaluationRecord[];
}

export interface EngineerOutcome {
  status: RunStatus;
  metadata: ExecutionMetadata;
  result: AgentRunResult;
}

/** The analyst's redacted output, posted so its unanswered questions are recorded (ADR-0032). */
export interface AnalystOutput {
  requirementsAnalysis: RequirementsAnalysis;
  /** Canonical digest of `requirementsAnalysis` (the BA run's skill-evaluation subject digest). */
  digest: string;
}

export type SliceOutcome =
  | {
      /**
       * The Business Analyst asked a blocking question nobody has answered (ADR-0032): the
       * slice stopped before the Architect; only the BA call was made and charged.
       */
      kind: 'clarification_required';
      planningCalls: PlanningCallRecord[];
      suppliedContext: SuppliedModelContext;
      budgetLedger?: WorkflowBudgetState;
      analyst: AnalystOutput;
      questions: Array<{ question: string; blocking: boolean }>;
    }
  | {
      kind: 'completed';
      /** The analyst's output, when it asked non-blocking questions to record (ADR-0032). */
      analyst?: AnalystOutput;
      engineer: EngineerOutcome;
      qaMetadata: ExecutionMetadata;
      verdict: 'accepted' | 'rework_required' | 'rejected';
      regressionsDetected: number;
      episode: ExperienceEpisode;
      planningCalls: PlanningCallRecord[];
      /** Context block placed in every model input of this run (BA, architect, predictor, engineer). */
      suppliedContext: SuppliedModelContext;
      /** Workflow budget ledger after the last model call (ADR-0030). */
      budgetLedger?: WorkflowBudgetState;
    }
  | {
      kind: 'engineer_unsuccessful';
      /** The analyst's output, when it asked non-blocking questions to record (ADR-0032). */
      analyst?: AnalystOutput;
      engineer: EngineerOutcome;
      message: string;
      planningCalls: PlanningCallRecord[];
      suppliedContext: SuppliedModelContext;
      /** The sealed `abandoned` episode of the unsuccessful run, when the contract allowed one. */
      episode: ExperienceEpisode | null;
      /** Why no episode could be sealed (schema or invariant problems); empty when one was. */
      episodeProblems: string[];
      /** Workflow budget ledger after the last model call (ADR-0030). */
      budgetLedger?: WorkflowBudgetState;
    };

/** What happened to the analyst's open questions (ADR-0032). */
export interface ClarificationReport {
  /** `blocked`: the Work Order waits for answers; `recorded`: non-blocking questions only; `refused`: core-api refused them. */
  status: 'blocked' | 'recorded' | 'refused' | 'failed_work_order';
  questions: number;
  blocking: number;
  /** Ids of the recorded current revisions. */
  recorded: string[];
  refusal: string | null;
}

export interface SoftwareWorkOrderResult {
  workOrderKey: string;
  /** Present when the analyst asked questions (ADR-0032). */
  clarification?: ClarificationReport;
  engineerRunId: string;
  engineerStatus: RunStatus;
  qaRunId: string;
  qaStatus: 'completed' | 'cancelled';
  verdict: string | null;
  regressionsDetected: number | null;
  episode: { episodeId: string; version: number; digest: string } | null;
  failure: RunFailure | null;
  planningCalls: PlanningCallRecord[];
  /** sha256 of the context block supplied to the models, and the experience it contained. */
  suppliedContextDigest: string;
  appliedExperience: ExecutionMetadata['harness']['experience_refs'];
  /** Candidate lessons recorded in core-api for this episode (never verified by the worker). */
  candidateLessons: Array<{ id: string; key: string; status: string }>;
  /** Candidates core-api refused, kept as evidence (the workflow continues). */
  refusedCandidateLessons: CandidateRecordResult['refused'];
  /** One report per lesson pinned in the engineer run: recorded, already recorded, refused (with problem codes) or error. */
  lessonOutcomes: LessonOutcomeReport[];
  /** Why no episode was recorded for an unsuccessful engineer run (contract problems or a core-api refusal); null otherwise. */
  episodeNotRecordedReason: string | null;
  /** Workflow budget at the end (ADR-0030). */
  budget?: { state: 'open' | 'exhausted'; refusal: string | null; totals: WorkflowBudgetState['totals'] } | null;
  /** Orchestration strategy that ran (ADR-0030). */
  orchestration?: OrchestrationDecision;
  /** Advisory skill evaluations of the run's structured outputs (ADR-0030). */
  skillEvaluations?: Array<{ runId: string; skillKey: string; subject: SkillEvaluationRecord['subject']; verdict: 'pass' | 'fail' }>;
}
