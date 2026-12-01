import { randomUUID } from 'node:crypto';
import {
  checkEpisode,
  checkExecutionMetadata,
  digestOf,
  type EpisodeContext,
} from '@aeos/contracts';
import { detectRepository } from '@aeos/standards';
import {
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  type AgentSessionAdapter,
  type AgentSessionEvent,
} from './adapters.ts';
import { buildCodeContext, codeContextTargets, type CodeContextBudget } from './codeContext.ts';
import { distillCandidateLessons, distillUnsuccessfulRunLessons, type DistillComparison } from './distill.ts';
import { harnessContextFields, type SuppliedModelContext } from './modelContext.ts';
import {
  analyzeStaticDependencies,
  buildConsequenceChain,
  checkFiles,
  consequenceClaims,
  dependencyPath,
  runPatchReversals,
  type ConsequenceComparison,
  type DependencyAnalysis,
  type PatchReversalRun,
  type RecordedReversal,
} from './consequence.ts';
import { REDACTOR_VERSION, redactSecrets, redactSecretsWithReport } from './redactor.ts';
import {
  InMemoryPredictionReceiptStore,
  LocalRunner,
  runCommandInWorkspace,
  type ImpactPredictionReceipt,
  type ImpactPredictionReceiptStore,
  type LocalRunOutput,
  type LocalRunResearchConfig,
  type WorkspaceCommandResult,
} from './runner.ts';
import {
  advisoryLimit,
  commandTimeoutLimit,
  mergeLimits,
  NO_COMMANDS_ENFORCEMENT,
  runtimeLimit,
  type CommandSandbox,
} from './sandbox.ts';
import {
  assertExecutionMetadata,
  assertExperienceEpisode,
  assertRequirementsAnalysis,
  assertVerificationReport,
} from './schemas.ts';
import {
  formatNormalizedDecimal,
  isUuid,
  toUtcDate,
  toUtcSecondTimestamp,
  type AgentRunRequest,
  type DataOrigin,
  type EpisodeEvidenceItem,
  type ConsequenceChainRecord,
  type EpisodePairedRun,
  type EpisodePredictionAssessment,
  type EpisodeRegression,
  type EpisodeRelation,
  type EpisodeTimelineStep,
  type ExecutionMetadata,
  type ExperienceEpisode,
  type ImpactPrediction,
  type LimitEnforcement,
  type PredictionTarget,
  type RequirementsAnalysis,
  type RiskLevel,
  type VerificationReport,
  type WorkflowBudgetRecord,
} from './types.ts';
import { createIsolatedWorktree, type CreateWorktreeOptions } from './workspace.ts';
import type { SkillOutputEvaluator } from './skillEvidence.ts';

// ------------------------------------------------------------------ Errors

export class IndependentVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndependentVerificationError';
  }
}

export class SyntheticFixtureCaptureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyntheticFixtureCaptureError';
  }
}

/**
 * The `abandoned` experience episode of an engineer run that ended without a
 * verifiable change (ADR-0019 integration amendment), or why none could be
 * sealed under the episode contract.
 */
export interface UnsuccessfulEngineerEpisode {
  episode: ExperienceEpisode | null;
  episodeContext: EpisodeContext | null;
  /** Schema or invariant problems that prevented sealing an episode; empty when one was sealed. */
  problems: string[];
}

export class PipelineStageError extends Error {
  readonly stage: 'business_analyst' | 'solution_architect' | 'engineer' | 'regression_detector' | 'qa' | 'episode_builder';
  /** The engineer run's real outcome when the engineer stage itself ended unsuccessfully. */
  readonly engineerRun: LocalRunOutput | null;
  /** The episode recorded from that unsuccessful engineer run (engineer stage only). */
  readonly unsuccessfulEpisode: UnsuccessfulEngineerEpisode | null;

  constructor(
    stage: 'business_analyst' | 'solution_architect' | 'engineer' | 'regression_detector' | 'qa' | 'episode_builder',
    message: string,
    engineerRun: LocalRunOutput | null = null,
    unsuccessfulEpisode: UnsuccessfulEngineerEpisode | null = null,
  ) {
    super(`Pipeline failed at stage "${stage}": ${message}`);
    this.name = 'PipelineStageError';
    this.stage = stage;
    this.engineerRun = engineerRun;
    this.unsuccessfulEpisode = unsuccessfulEpisode;
  }
}

/** An open question of a requirements analysis the requester has not answered (ADR-0032). */
export interface UnansweredQuestion {
  question: string;
  blocking: boolean;
}

/**
 * A character that makes an answer count: anything but whitespace, separators, controls and
 * format characters. core-api uses the same class (WorkManagement::Clarifications::VISIBLE_ANSWER),
 * so the worker never stops for a question core-api would not record, or the reverse (QA4-RT-2).
 */
export const VISIBLE_ANSWER = /[^\p{Z}\p{Cc}\p{Cf}\s]/u;

/** Open questions without an answer (a question the analyst answered itself is part of the analysis). */
export function unansweredQuestions(analysis: RequirementsAnalysis): UnansweredQuestion[] {
  return analysis.open_questions
    .filter((q) => !VISIBLE_ANSWER.test(q.answer ?? ''))
    .map((q) => ({ question: q.question, blocking: q.blocking }));
}

/**
 * The Business Analyst asked at least one blocking question nobody has answered
 * (ADR-0032). Thrown right after the analyst's output is validated, so no later
 * stage runs: no Architect, prediction, engineer or QA call is made and no
 * engineer worktree exists. Carries the redacted analysis and its digest so the
 * caller can record the questions bound to the analyst run.
 */
export class ClarificationRequiredError extends Error {
  readonly stage = 'business_analyst' as const;
  readonly requirementsAnalysis: RequirementsAnalysis;
  readonly requirementsDigest: string;
  readonly questions: UnansweredQuestion[];

  constructor(requirementsAnalysis: RequirementsAnalysis, requirementsDigest: string) {
    const questions = unansweredQuestions(requirementsAnalysis);
    const blocking = questions.filter((q) => q.blocking).length;
    super(`The business analyst asked ${blocking} blocking question(s) the requester has not answered; the slice stops before the solution architect.`);
    this.name = 'ClarificationRequiredError';
    this.requirementsAnalysis = requirementsAnalysis;
    this.requirementsDigest = requirementsDigest;
    this.questions = questions;
  }
}

// ------------------------------------------------------------------ Role & Handoff Contracts (no raw chat transcripts)

export interface AgentIdentity {
  handle: string;
  agentId: string;
  roleKey: string;
}

export interface BusinessAnalystInput {
  workOrderId: string;
  problemStatement: string;
  repositoryRef: string;
  constraints: ReadonlyArray<string>;
  workspaceDir?: string;
}

export interface BusinessAnalystAgent {
  readonly identity: AgentIdentity;
  analyze(input: BusinessAnalystInput): Promise<RequirementsAnalysis> | RequirementsAnalysis;
}

export interface PlannedVerificationCommand {
  acIds: string[];
  command: ReadonlyArray<string>;
  description: string;
}

export interface ArchitecturalPlan {
  summary: string;
  targets: PredictionTarget[];
  constraints: string[];
  invariantsAtRisk: Array<{
    id: string;
    statement: string;
    source: 'business_rule' | 'db_constraint' | 'api_contract' | 'security_policy' | 'test' | 'documentation';
  }>;
  engineerVerificationCommands?: ReadonlyArray<ReadonlyArray<string>>;
  qaVerificationCommands: PlannedVerificationCommand[];
  regressionSuiteCommands?: ReadonlyArray<ReadonlyArray<string>>;
}

export interface SolutionArchitectInput {
  workOrderId: string;
  requirements: RequirementsAnalysis;
  requirementsDigest: string;
  repositoryRef: string;
  baseRevision: string;
  workspaceDir?: string;
}

export interface SolutionArchitectAgent {
  readonly identity: AgentIdentity;
  design(input: SolutionArchitectInput): Promise<ArchitecturalPlan> | ArchitecturalPlan;
}

export interface EngineerStageParticipant {
  readonly identity: AgentIdentity;
  readonly adapter: AgentSessionAdapter;
  readonly prediction?: ImpactPrediction;
}

export interface QaStageParticipant {
  readonly identity: AgentIdentity;
}

export interface BeforeAfterComparison {
  command: string;
  baseRun: WorkspaceCommandResult;
  headRun: WorkspaceCommandResult;
  pairedRuns: EpisodePairedRun[];
  regressionDetected: boolean;
  evidenceDigest: string;
  capturedAt: string;
}

export interface BeforeAfterRegressionReport {
  baseRevision: string;
  headRevision: string;
  comparisons: BeforeAfterComparison[];
  regressionsDetected: number;
}

export interface VerticalSliceScope {
  enterpriseId: string;
  companyId: string;
  companyKey: string;
  projectKey: string;
  workOrderId: string;
  repositoryRef: string;
  repoDir: string;
  baseRevision?: string;
}

export interface VerticalSliceInput {
  scope: VerticalSliceScope;
  dataOrigin: DataOrigin;
  governingRisk: RiskLevel;
  problemStatement: string;
  constraints?: ReadonlyArray<string>;
  standardsLockDigest: string;
  contextPacketRef?: { id: string; digest: string };
  businessAnalyst: BusinessAnalystAgent;
  solutionArchitect: SolutionArchitectAgent;
  engineer: EngineerStageParticipant;
  qa: QaStageParticipant;
  /**
   * Boundary for every verification, regression and QA command (ADR-0021):
   * engineer checks get the worktree read-write, regression and QA read-only.
   * Prepared before any agent work, so an unavailable runtime fails the slice first.
   */
  commandSandbox: CommandSandbox;
  /** Engineer run budgets (e.g. from the Work Order); unset fields keep the defaults. */
  budgets?: Partial<AgentRunRequest['budgets']>;
  receiptStore?: ImpactPredictionReceiptStore;
  worktreeOptions?: CreateWorktreeOptions;
  clock?: () => Date;
  signal?: AbortSignal;
  onEvent?: (event: AgentSessionEvent) => void;
  access?: ExperienceEpisode['access'];
  research?: LocalRunResearchConfig;
  /** Pre-allocated engineer execution id (lets a control plane register the run first). */
  engineerExecutionId?: string;
  /** Pre-allocated independent QA execution id. */
  qaExecutionId?: string;
  /**
   * Context supplied to the engineer's model input (session and impact prediction).
   * Recorded in the engineer metadata and as the episode's `applied_experience`.
   */
  suppliedContext?: SuppliedModelContext | null;
  /** Wall-clock deadline of the whole workflow (epoch ms, ADR-0030): bounds the engineer session and QA. */
  deadlineAt?: number;
  /** Deterministic skill evaluators run on the prediction and the QA report (ADR-0030); advisory. */
  skillEvaluator?: SkillOutputEvaluator;
  /** Workflow budget ledger, recorded in the engineer and QA metadata (ADR-0030). */
  workflowBudget?: () => WorkflowBudgetRecord | null;
  /** Limits the caller enforces around the engineer run, merged into its enforcement record. */
  engineerLimitOverrides?: LimitEnforcement[];
  /**
   * Code context for the engineer session (ADR-0033): the files the architect plan and the
   * sealed impact prediction name, read at the base revision within these caps (derived by
   * the caller from the routed model's window). Omitted: no code is placed in the prompt.
   */
  codeContext?: { budget: CodeContextBudget } | null;
}

export interface VerticalSliceResult {
  requirementsAnalysis: RequirementsAnalysis;
  requirementsDigest: string;
  architecturalPlan: ArchitecturalPlan;
  planDigest: string;
  engineerRun: LocalRunOutput;
  regressionReport: BeforeAfterRegressionReport;
  verificationReport: VerificationReport;
  qaExecutionId: string;
  qaMetadata: ExecutionMetadata;
  qaMetadataDigest: string;
  episode: ExperienceEpisode;
  episodeContext: EpisodeContext;
}

// ------------------------------------------------------------------ Before/After Regression Detector

/**
 * Executes each regression command inside two separate isolated read-only git
 * worktrees — one at `baseRevision` and one at `headRevision` — producing real
 * `paired_runs` evidence at distinct revisions. Commands run in the command
 * sandbox with the worktree mounted read-only (ADR-0021).
 */
export async function detectBeforeAfterRegressions(params: {
  repoDir: string;
  baseRevision: string;
  headRevision: string;
  commands: ReadonlyArray<ReadonlyArray<string>>;
  sandbox: CommandSandbox;
  signal?: AbortSignal;
  clock?: () => Date;
  worktreeParentDir?: string;
}): Promise<BeforeAfterRegressionReport> {
  const clock = params.clock ?? (() => new Date());
  const comparisons: BeforeAfterComparison[] = [];

  if (params.baseRevision === params.headRevision || params.commands.length === 0) {
    return {
      baseRevision: params.baseRevision,
      headRevision: params.headRevision,
      comparisons,
      regressionsDetected: 0,
    };
  }

  for (const argv of params.commands) {
    const baseLease = createIsolatedWorktree(
      params.repoDir,
      `reg-base-${randomUUID()}`,
      params.baseRevision,
      { readOnly: true, worktreeParentDir: params.worktreeParentDir },
    );
    let baseRun: WorkspaceCommandResult;
    try {
      baseRun = await runCommandInWorkspace(baseLease.worktreeDir, argv, {
        signal: params.signal,
        clock,
        sandbox: params.sandbox,
        access: 'read_only',
      });
    } finally {
      baseLease.release();
    }

    const headLease = createIsolatedWorktree(
      params.repoDir,
      `reg-head-${randomUUID()}`,
      params.headRevision,
      { readOnly: true, worktreeParentDir: params.worktreeParentDir },
    );
    let headRun: WorkspaceCommandResult;
    try {
      headRun = await runCommandInWorkspace(headLease.worktreeDir, argv, {
        signal: params.signal,
        clock,
        sandbox: params.sandbox,
        access: 'read_only',
      });
    } finally {
      headLease.release();
    }

    const pairedRuns: EpisodePairedRun[] = [
      {
        revision: params.baseRevision,
        command: baseRun.command,
        exit_code: baseRun.exitCode,
        output_digest: baseRun.outputDigest,
      },
      {
        revision: params.headRevision,
        command: headRun.command,
        exit_code: headRun.exitCode,
        output_digest: headRun.outputDigest,
      },
    ];

    const regressionDetected = baseRun.passed && !headRun.passed;
    const capturedAt =
      Date.parse(headRun.capturedAt) >= Date.parse(baseRun.capturedAt)
        ? headRun.capturedAt
        : baseRun.capturedAt;

    comparisons.push({
      command: headRun.command,
      baseRun,
      headRun,
      pairedRuns,
      regressionDetected,
      evidenceDigest: digestOf({
        kind: 'before_after_test',
        paired_runs: pairedRuns,
      }),
      capturedAt,
    });
  }

  return {
    baseRevision: params.baseRevision,
    headRevision: params.headRevision,
    comparisons,
    regressionsDetected: comparisons.filter((c) => c.regressionDetected).length,
  };
}

// ------------------------------------------------------------------ Helpers

/** Engineer run budgets when the caller supplies none. */
export const DEFAULT_ENGINEER_BUDGETS: Readonly<AgentRunRequest['budgets']> = Object.freeze({
  cost_limit: '5',
  currency: 'USD',
  token_limit: null,
  max_wall_clock_minutes: 30,
  max_retries: 1,
  max_tool_calls: 100,
});

function stripSha256Prefix(digest: string): string {
  return digest.startsWith('sha256:') ? digest.slice('sha256:'.length) : digest;
}

function maxTimestamp(timestamps: ReadonlyArray<string>): string {
  let latest = timestamps[0] ?? toUtcSecondTimestamp();
  let latestMs = Date.parse(latest);
  for (const ts of timestamps) {
    const ms = Date.parse(ts);
    if (ms > latestMs) {
      latest = ts;
      latestMs = ms;
    }
  }
  return latest;
}

function addYearsUtcDate(isoTimestamp: string, years: number): string {
  const date = new Date(Date.parse(isoTimestamp));
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return toUtcDate(date);
}

function environmentEntriesOf(technologies: ReadonlyArray<{ name: string; version: string | null }>): Array<{ name: string; version: string | null }> {
  const entries = technologies.map((tech) => ({ name: tech.name, version: tech.version }));
  if (!entries.some((entry) => entry.name === 'node')) entries.push({ name: 'node', version: process.versions.node });
  return entries;
}

const clipText = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/**
 * Seals the `abandoned` episode of an engineer run that ended without a
 * verifiable change: the git diff when the engineer changed files, the
 * engineer's own checks, the runner's recorded result, the sealed prediction
 * when one was receipted, and one candidate lesson. No independent QA ran, so
 * every criterion is `not_verified` and there is no verifier. Problems are
 * returned instead of thrown so the engineer's own failure is never masked.
 */
function buildUnsuccessfulEngineerEpisode(params: {
  input: VerticalSliceInput;
  engineerRun: LocalRunOutput;
  requirementsAnalysis: RequirementsAnalysis;
  baseRevision: string;
  technologies: ReadonlyArray<{ name: string; version: string | null }>;
  engineerExecutionId: string;
  clock: () => Date;
  pipelineStartMs: number;
}): UnsuccessfulEngineerEpisode {
  const { input, engineerRun, requirementsAnalysis, baseRevision, engineerExecutionId } = params;
  try {
    const result = engineerRun.result;
    const worktree = engineerRun.worktreeOutcome;
    const changedFiles = worktree?.changedFiles ?? [];
    const handle = input.engineer.identity.handle;
    const evidence: EpisodeEvidenceItem[] = [];
    const timeline: EpisodeTimelineStep[] = [];
    let nextEvidence = 1;
    let nextStep = 1;
    const endedAt = maxTimestamp([engineerRun.metadata.ended_at ?? result.completed_at, result.completed_at]);

    let diffEvidenceId: string | null = null;
    if (engineerRun.actionStartedAt && worktree && changedFiles.length > 0) {
      diffEvidenceId = `EV-${nextEvidence++}`;
      const patchRef = `artifact://${input.scope.workOrderId}/${engineerExecutionId}.patch`;
      evidence.push({
        id: diffEvidenceId,
        kind: 'diff',
        ref: patchRef,
        digest: worktree.patchDigest,
        command: null,
        exit_code: null,
        summary: `Git diff for ${changedFiles.join(', ')} when the engineer run ended ${result.status}.`,
        captured_at: endedAt,
        produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: 'git diff' },
      });
      timeline.push({
        id: `S-${nextStep++}`,
        kind: 'action',
        at: engineerRun.actionStartedAt,
        actor: handle,
        execution_id: engineerExecutionId,
        summary: clipText(`Engineer changed ${changedFiles.join(', ')} before the run ended ${result.status}.`, 2000),
        targets: changedFiles,
        patch_ref: worktree.patchDigest ? patchRef : null,
        evidence_refs: [diffEvidenceId],
      });
    }

    const commands = engineerRun.commandResults.map((cmd) => {
      const id = `EV-${nextEvidence++}`;
      evidence.push({
        id,
        kind: 'test_run',
        ref: `artifact://${input.scope.workOrderId}/engineer-${id.toLowerCase()}.log`,
        digest: cmd.outputDigest,
        command: cmd.command,
        exit_code: cmd.exitCode,
        summary: `Engineer ran "${cmd.command}" (exit ${cmd.exitCode}).`,
        captured_at: maxTimestamp([engineerRun.actionStartedAt ?? cmd.capturedAt, cmd.capturedAt]),
        produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: cmd.binary },
      });
      return { command: cmd.command, exitCode: cmd.exitCode, evidenceId: id };
    });

    const failure = result.failure ? { code: result.failure.code, message: result.failure.message } : null;
    const runEvidenceId = `EV-${nextEvidence++}`;
    const ended = failure ? `${result.status} (${failure.code}): ${clipText(failure.message, 300)}` : result.status;
    evidence.push({
      id: runEvidenceId,
      kind: 'log_excerpt',
      ref: `artifact://${input.scope.workOrderId}/${engineerExecutionId}-result.json`,
      digest: digestOf(result),
      command: null,
      exit_code: null,
      summary: `Runner recorded the engineer run as ${ended}.`,
      captured_at: endedAt,
      produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: '@aeos/execution local-runner' },
    });
    timeline.push({
      id: `S-${nextStep++}`,
      kind: 'observation',
      at: maxTimestamp([engineerRun.actionStartedAt ?? endedAt, endedAt]),
      actor: handle,
      execution_id: engineerExecutionId,
      summary: clipText(`Engineer run ended ${ended}; no change reached independent QA.`, 2000),
      targets: changedFiles,
      patch_ref: null,
      evidence_refs: [runEvidenceId, ...commands.map((c) => c.evidenceId)],
    });

    const agents: ExperienceEpisode['agents'] = [
      { handle, agent_id: input.engineer.identity.agentId, role_key: input.engineer.identity.roleKey, participation: 'author' },
    ];
    for (const advisor of [input.businessAnalyst.identity, input.solutionArchitect.identity]) {
      if (!agents.some((agent) => agent.handle === advisor.handle)) {
        agents.push({ handle: advisor.handle, agent_id: advisor.agentId, role_key: advisor.roleKey, participation: 'advisor' });
      }
    }

    const receipt = engineerRun.predictionReceipt;
    const recordedAt = maxTimestamp([toUtcSecondTimestamp(params.clock()), ...timeline.map((s) => s.at), ...evidence.map((e) => e.captured_at)]);
    const supplied = input.suppliedContext ? harnessContextFields(input.suppliedContext) : null;
    const unsigned: Omit<ExperienceEpisode, 'seal'> = {
      schema: 'aeos.experience-episode/v1',
      id: randomUUID(),
      recorded_at: recordedAt,
      data_origin: input.dataOrigin,
      governing_risk: input.governingRisk,
      scope: {
        enterprise_id: input.scope.enterpriseId,
        company_id: input.scope.companyId,
        company_key: input.scope.companyKey,
        project_key: input.scope.projectKey,
        work_order_id: isUuid(input.scope.workOrderId) ? input.scope.workOrderId : null,
        repository: { ref: redactSecrets(input.scope.repositoryRef), base_revision: baseRevision, final_revision: null },
      },
      agents,
      executions: [
        {
          execution_id: engineerExecutionId,
          agent_handle: handle,
          backend_key: engineerRun.metadata.backend.key,
          model_resolved: engineerRun.metadata.model.resolved,
          harness_version: engineerRun.metadata.harness.version,
          metadata_digest: engineerRun.metadataDigest,
        },
      ],
      problem: {
        statement: requirementsAnalysis.request_summary,
        requirement_refs: [...requirementsAnalysis.requirements.map((r) => r.id), ...requirementsAnalysis.acceptance_criteria.map((a) => a.id)],
        constraints: [...requirementsAnalysis.constraints],
        environment: [...params.technologies],
      },
      predictions: receipt
        ? [{ prediction_id: receipt.predictionId, digest: receipt.digest, recorded_at: receipt.recordedAt, received_at: receipt.receivedAt }]
        : [],
      // Whether predicted effects materialized is unknown: the change was never verified.
      prediction_assessments: [],
      timeline,
      evidence,
      relations: [],
      regressions: [],
      outcome: {
        status: 'abandoned',
        verification: requirementsAnalysis.acceptance_criteria.map((ac) => ({ criterion_ref: ac.id, result: 'not_verified' as const, evidence_refs: [] })),
        verified_by: null,
      },
      candidate_lessons: distillUnsuccessfulRunLessons({
        repositoryRef: redactSecrets(input.scope.repositoryRef),
        baseRevision,
        problemStatement: requirementsAnalysis.request_summary,
        technologies: params.technologies,
        governingRisk: input.governingRisk,
        status: result.status,
        failure,
        changedFiles,
        commands,
        runEvidenceId,
        diffEvidenceId,
      }),
      ...(supplied && supplied.context_supply
        ? {
            applied_experience: [
              {
                execution_id: engineerExecutionId,
                context_packet: supplied.context_supply.context_packet,
                supplied_digest: supplied.context_supply.supplied_digest,
                memory_mode: supplied.memory_mode,
                skip_experience: supplied.skip_experience,
                refs: supplied.experience_refs,
              },
            ],
          }
        : {}),
      known_limitations: [
        `No independent QA ran: the engineer run ended ${result.status} before a change could be verified, so every acceptance criterion is not_verified.`,
        "The failure classification is the runner's record of how the session ended; it does not establish why.",
      ],
      usage: [
        {
          execution_id: null,
          kind: 'wall_clock_seconds',
          amount: formatNormalizedDecimal(Math.max(0, (Date.now() - params.pipelineStartMs) / 1000), 3),
          unit: 's',
          measurement: 'actual',
          source: 'runner_measurement',
          phase: 'storage',
        },
      ],
      access: input.access ?? { classification: 'internal', visibility: 'company', shareable_across_companies: false },
      retention: { policy: 'experience-default-3y', retain_until: addYearsUtcDate(recordedAt, 3), legal_hold: false },
      redaction: { applied: true, redactor: REDACTOR_VERSION, redacted_kinds: [] },
      provenance: {
        version: 1,
        recorded_by: { type: 'system', id: '@aeos/execution-vertical-slice' },
        source: 'software-company-vertical-slice',
        supersedes: null,
      },
    };

    const report = redactSecretsWithReport(unsigned);
    const redacted: Omit<ExperienceEpisode, 'seal'> = {
      ...report.value,
      redaction: { applied: true, redactor: REDACTOR_VERSION, redacted_kinds: report.redactedKinds },
    };
    const episode: ExperienceEpisode = { ...redacted, seal: { algorithm: 'sha256-canonical-json', digest: digestOf(redacted) } };
    assertExperienceEpisode(episode);
    const episodeContext: EpisodeContext = { predictions: receipt ? [receipt.prediction] : [], metadata: [engineerRun.metadata] };
    const problems = checkEpisode(episode, episodeContext);
    if (problems.length > 0) {
      return { episode: null, episodeContext: null, problems: problems.map((p) => `${p.code}: ${p.message}`) };
    }
    return { episode, episodeContext, problems: [] };
  } catch (error) {
    return { episode: null, episodeContext: null, problems: [error instanceof Error ? error.message : String(error)] };
  }
}

// ------------------------------------------------------------------ Software Company Vertical Slice Coordinator

/**
 * Orchestrates the end-to-end Software Company vertical slice (Milestone 5)
 * using structured portable handoffs (zero raw chat transcripts):
 *
 * 1. Business Analyst -> validated `requirements-analysis.v1` (an unanswered blocking
 *    question stops here with `ClarificationRequiredError`, ADR-0032)
 * 2. Solution Architect -> structured `ArchitecturalPlan`
 * 3. Engineer -> `LocalRunner` in isolated git worktree with pre-action `impact-prediction.v1` gate
 * 4. Before/After Regression Detector -> paired runs on `baseRevision` & `headRevision`
 * 5. Independent QA -> separate agent in read-only worktree -> validated `verification-report.v1`
 * 6. Episode Builder -> redacted, sealed `experience-episode.v1` passing JSON Schema & `checkEpisode`
 */
export async function runSoftwareCompanyVerticalSlice(
  input: VerticalSliceInput,
): Promise<VerticalSliceResult> {
  // Guard 1: Reject synthetic_fixture on production/research episode capture (ADR-0012).
  if (input.dataOrigin === 'synthetic_fixture') {
    throw new SyntheticFixtureCaptureError(
      'Cannot capture experience episode with data_origin "synthetic_fixture"; only "production" or "research" origins are allowed.',
    );
  }

  // Guard 2: Enforce Independent QA before running any work (ADR-0012).
  if (input.qa.identity.handle === input.engineer.identity.handle) {
    throw new IndependentVerificationError(
      `Independent QA violation: qa.handle ("${input.qa.identity.handle}") must differ from engineer.handle ("${input.engineer.identity.handle}").`,
    );
  }
  if (input.qa.identity.agentId === input.engineer.identity.agentId) {
    throw new IndependentVerificationError(
      `Independent QA violation: qa.agentId ("${input.qa.identity.agentId}") must differ from engineer.agentId ("${input.engineer.identity.agentId}").`,
    );
  }

  // Guard 3: the command boundary must be usable before any agent spends budget (ADR-0021).
  await input.commandSandbox.prepare();

  const clock = input.clock ?? (() => new Date());
  const receiptStore = input.receiptStore ?? new InMemoryPredictionReceiptStore({ clock });
  // Pass the clock only when the caller supplied one: with a real clock the runner
  // waits for the next UTC second after the prediction receipt (ADR-0012).
  const runner = new LocalRunner({ receiptStore, ...(input.clock ? { clock: input.clock } : {}) });
  const pipelineStartMs = Date.now();

  // Planning sees the same committed base as repository detection and engineering.
  const planningWorkspace = createIsolatedWorktree(
    input.scope.repoDir,
    `probe-base-${randomUUID()}`,
    input.scope.baseRevision,
    { readOnly: true, worktreeParentDir: input.worktreeOptions?.worktreeParentDir },
  );
  const { baseRevision, worktreeDir: workspaceDir } = planningWorkspace;
  let detectedFacts: ReturnType<typeof detectRepository>;
  let requirementsAnalysis: RequirementsAnalysis;
  let requirementsDigest: string;
  let architecturalPlan: ArchitecturalPlan;
  try {
    detectedFacts = detectRepository(workspaceDir);

    // ---------------------------------------------------------------- Stage 1: Business Analyst
    const rawRequirements = await input.businessAnalyst.analyze({
      workOrderId: input.scope.workOrderId,
      problemStatement: input.problemStatement,
      repositoryRef: input.scope.repositoryRef,
      constraints: input.constraints ?? [],
      workspaceDir,
    });
    requirementsAnalysis = redactSecrets(rawRequirements);
    assertRequirementsAnalysis(requirementsAnalysis);
    requirementsDigest = digestOf(requirementsAnalysis);
    // ADR-0032: an unanswered blocking question stops the slice before any later model call.
    if (unansweredQuestions(requirementsAnalysis).some((q) => q.blocking)) {
      throw new ClarificationRequiredError(requirementsAnalysis, requirementsDigest);
    }

    // ---------------------------------------------------------------- Stage 2: Solution Architect
    const rawPlan = await input.solutionArchitect.design({
      workOrderId: input.scope.workOrderId,
      requirements: requirementsAnalysis,
      requirementsDigest,
      repositoryRef: input.scope.repositoryRef,
      baseRevision,
      workspaceDir,
    });
    architecturalPlan = redactSecrets(rawPlan);
  } finally {
    planningWorkspace.release();
  }
  const planDigest = digestOf(architecturalPlan);

  // ---------------------------------------------------------------- Stage 3: Engineer (LocalRunner)
  const engineerBudgets: AgentRunRequest['budgets'] = { ...DEFAULT_ENGINEER_BUDGETS, ...(input.budgets ?? {}) };
  const engineerExecutionId = input.engineerExecutionId ?? randomUUID();
  const requestId = randomUUID();
  const contextPacketRef = input.contextPacketRef ?? {
    id: randomUUID(),
    digest: digestOf({
      requirements_digest: requirementsDigest,
      plan_digest: planDigest,
    }),
  };

  const engineerRequest: AgentRunRequest = {
    schema: 'aeos.agent-run-request/v1',
    id: requestId,
    execution_id: engineerExecutionId,
    created_at: toUtcSecondTimestamp(clock()),
    data_origin: input.dataOrigin,
    scope: {
      enterprise_id: input.scope.enterpriseId,
      company_id: input.scope.companyId,
      company_key: input.scope.companyKey,
      work_order_id: input.scope.workOrderId,
      agent_id: input.engineer.identity.agentId,
      agent_handle: input.engineer.identity.handle,
    },
    backend_key: input.engineer.adapter.descriptor.key,
    contract: 'agent_session',
    governing_risk: input.governingRisk,
    standards_lock_digest: input.standardsLockDigest,
    context_packet_ref: contextPacketRef,
    workspace: {
      repository_ref: redactSecrets(input.scope.repositoryRef),
      base_revision: baseRevision,
      isolation_mode: 'git_worktree',
      concurrent_writers: false,
    },
    objective: architecturalPlan.summary,
    requirements_refs: requirementsAnalysis.requirements.map((r) => r.id),
    acceptance_criteria_refs: requirementsAnalysis.acceptance_criteria.map((a) => a.id),
    constraints: [
      ...new Set([
        ...(input.constraints ?? []),
        ...requirementsAnalysis.constraints,
        ...architecturalPlan.constraints,
      ]),
    ],
    tool_policy: {
      allowed_tools: ['file_read', 'file_edit', 'shell', 'git'],
      network_egress: 'denied',
      approval_required_tools: ['git_push'],
    },
    budgets: engineerBudgets,
    pre_action_prediction_required: input.governingRisk !== 'low',
    handoff_from: null,
  };

  const engineerRun = await runner.run(engineerRequest, input.engineer.adapter, {
    repoDir: input.scope.repoDir,
    prediction: input.engineer.prediction,
    receiptStore,
    verificationCommands: architecturalPlan.engineerVerificationCommands,
    commandSandbox: input.commandSandbox,
    commitChangesOnComplete: true,
    gitAuthor: {
      name: input.engineer.identity.handle,
      email: `${input.engineer.identity.roleKey}@aeos.local`,
    },
    worktreeOptions: input.worktreeOptions,
    signal: input.signal,
    onEvent: input.onEvent,
    research: input.research,
    suppliedContext: input.suppliedContext ?? null,
    // The workflow wall clock bounds the session too (ADR-0030): whichever ends first.
    ...(input.deadlineAt !== undefined
      ? { timeoutMs: Math.max(1, Math.min(engineerBudgets.max_wall_clock_minutes * 60_000, input.deadlineAt - Date.now())) }
      : {}),
    ...(input.skillEvaluator ? { evaluatePrediction: (prediction: ImpactPrediction) => input.skillEvaluator?.('impact_prediction', prediction) ?? [] } : {}),
    ...(input.workflowBudget ? { workflowBudget: input.workflowBudget } : {}),
    ...(input.engineerLimitOverrides ? { limitOverrides: input.engineerLimitOverrides } : {}),
    ...(input.codeContext
      ? {
          codeContext: ({ worktreeDir, gitDir, baseRevision: base, prediction }: { worktreeDir: string; gitDir: string; baseRevision: string; prediction: ImpactPrediction | null }) =>
            buildCodeContext({ worktreeDir, gitDir, baseRevision: base, targets: codeContextTargets(architecturalPlan, prediction), budget: (input.codeContext as { budget: CodeContextBudget }).budget }),
        }
      : {}),
  });

  if (engineerRun.result.status !== 'completed' || !engineerRun.worktreeOutcome || !engineerRun.actionStartedAt) {
    throw new PipelineStageError(
      'engineer',
      `Engineer run finished with status "${engineerRun.result.status}": ${engineerRun.result.failure?.message ?? engineerRun.result.verified_summary}`,
      engineerRun,
      buildUnsuccessfulEngineerEpisode({
        input,
        engineerRun,
        requirementsAnalysis,
        baseRevision,
        technologies: environmentEntriesOf(detectedFacts.technologies),
        engineerExecutionId,
        clock,
        pipelineStartMs,
      }),
    );
  }

  const headRevision = engineerRun.worktreeOutcome.headRevision;
  const engineerActionStartedAt = engineerRun.actionStartedAt;

  // ---------------------------------------------------------------- Stage 4: Before/After Regression Detector
  const regressionCommands =
    architecturalPlan.regressionSuiteCommands ??
    architecturalPlan.qaVerificationCommands.map((item) => item.command);

  const regressionReport = await detectBeforeAfterRegressions({
    repoDir: input.scope.repoDir,
    baseRevision,
    headRevision,
    commands: regressionCommands,
    sandbox: input.commandSandbox,
    signal: input.signal,
    clock,
    worktreeParentDir: input.worktreeOptions?.worktreeParentDir,
  });

  // ---------------------------------------------------------------- Stage 5: Independent QA (read-only worktree)
  const qaExecutionId = input.qaExecutionId ?? randomUUID();
  const qaStartedAt = toUtcSecondTimestamp(clock());
  const qaStartWallMs = Date.now();
  const qaCommandResults = new Map<string, WorkspaceCommandResult[]>();
  const allQaCommandRuns: Array<{ acIds: string[]; description: string; result: WorkspaceCommandResult }> = [];

  const qaLease = createIsolatedWorktree(input.scope.repoDir, qaExecutionId, headRevision, {
    readOnly: true,
    worktreeParentDir: input.worktreeOptions?.worktreeParentDir,
  });

  // QA wall clock: each command's timeout is capped by what remains of the QA budget.
  const qaWallClockMinutes = engineerBudgets.max_wall_clock_minutes;
  const qaDeadlineMs = Math.min(qaStartWallMs + qaWallClockMinutes * 60_000, input.deadlineAt ?? Number.POSITIVE_INFINITY);
  const sandboxTimeoutMs = input.commandSandbox.commandTimeoutMs;
  let qaDeadlineReached = false;

  try {
    for (const checkSpec of architecturalPlan.qaVerificationCommands) {
      const remainingMs = qaDeadlineMs - Date.now();
      if (remainingMs <= 0) {
        // Remaining criteria stay not_verified (no executed evidence).
        qaDeadlineReached = true;
        break;
      }
      const cmdRes = await runCommandInWorkspace(qaLease.worktreeDir, checkSpec.command, {
        signal: input.signal,
        clock,
        sandbox: input.commandSandbox,
        access: 'read_only',
        timeoutMs: sandboxTimeoutMs ? Math.min(sandboxTimeoutMs, remainingMs) : remainingMs,
      });
      allQaCommandRuns.push({
        acIds: checkSpec.acIds,
        description: checkSpec.description,
        result: cmdRes,
      });
      for (const acId of checkSpec.acIds) {
        const list = qaCommandResults.get(acId) ?? [];
        list.push(cmdRes);
        qaCommandResults.set(acId, list);
      }
    }

    if (qaLease.isDirty()) {
      throw new PipelineStageError('qa', 'Read-only QA worktree became dirty during independent verification.');
    }
  } finally {
    qaLease.release();
  }

  const qaCommandsEnforcement =
    allQaCommandRuns.length > 0 ? input.commandSandbox.describe('read_only') : { ...NO_COMMANDS_ENFORCEMENT };
  const qaEndedAtRaw = toUtcSecondTimestamp(clock());
  const qaEndedAt = Date.parse(qaEndedAtRaw) < Date.parse(qaStartedAt) ? qaStartedAt : qaEndedAtRaw;
  const qaDurationSeconds = Math.max(0, (Date.now() - qaStartWallMs) / 1000);

  const qaResearch: LocalRunResearchConfig =
    input.research ??
    (input.dataOrigin === 'research'
      ? {
          experimentId: 'exp-unlabelled',
          condition: 'default',
          track: 'adaptive_agent',
          seed: null,
        }
      : {
          experimentId: null,
          condition: null,
          track: null,
          seed: null,
        });

  const findings: VerificationReport['findings'] = [];
  const reportCriteria: VerificationReport['criteria'] = requirementsAnalysis.acceptance_criteria.map((ac) => {
    const runs = qaCommandResults.get(ac.id) ?? [];
    if (runs.length === 0) {
      findings.push({
        ac_id: ac.id,
        severity: 'blocker',
        description: `Acceptance criterion ${ac.id} had no executed QA verification command.`,
        suggested_fix: `Add an automated verification command covering ${ac.id}.`,
      });
      return {
        ac_id: ac.id,
        status: 'not_verified',
        evidence: [],
      };
    }

    const allPassed = runs.every((run) => run.passed);
    if (!allPassed) {
      const failingRun = runs.find((run) => !run.passed);
      findings.push({
        ac_id: ac.id,
        severity: 'blocker',
        description: `QA verification command failed for ${ac.id} with exit code ${String(failingRun?.exitCode ?? 1)}.`,
        suggested_fix: `Fix the failure reported by "${failingRun?.command ?? 'verification command'}" and re-run QA.`,
      });
    }

    return {
      ac_id: ac.id,
      status: allPassed ? 'pass' : 'fail',
      evidence: runs.map((run) => ({
        kind: 'command' as const,
        description: `Independent QA executed "${run.command}" (exit ${run.exitCode}).`,
        command: run.command,
        exit_code: run.exitCode,
        output_sha256: stripSha256Prefix(run.outputDigest),
      })),
    };
  });

  const firstAcId = requirementsAnalysis.acceptance_criteria[0]?.id ?? 'AC-1';
  for (const comparison of regressionReport.comparisons) {
    if (comparison.regressionDetected) {
      findings.push({
        ac_id: firstAcId,
        severity: 'blocker',
        description: `Before/after regression detected for "${comparison.command}": passed on base (${baseRevision.slice(0, 7)}) and failed on head (${headRevision.slice(0, 7)}).`,
        suggested_fix: 'Investigate the regression introduced between base and head revisions before acceptance.',
      });
    }
  }

  const allCriteriaPassed = reportCriteria.every((c) => c.status === 'pass');
  const verdict: VerificationReport['verdict'] =
    allCriteriaPassed && regressionReport.regressionsDetected === 0 ? 'accepted' : 'rejected';

  const rawVerificationReport: VerificationReport = {
    schema: 'aeos.verification-report/v1',
    work_order_ref: input.scope.workOrderId,
    author: input.engineer.identity.handle,
    reviewer: input.qa.identity.handle,
    verdict,
    criteria: reportCriteria,
    findings,
  };
  const verificationReport = redactSecrets(rawVerificationReport);
  assertVerificationReport(verificationReport);

  // Skill evaluators on the real report (ADR-0030): evidence only, never a change to the verdict.
  const qaSkillEvaluations = input.skillEvaluator?.('verification_report', verificationReport) ?? [];
  const workflowBudgetRecord = input.workflowBudget?.() ?? null;

  const rawQaMetadata: ExecutionMetadata = {
    schema: 'aeos.execution-metadata/v1',
    execution_id: qaExecutionId,
    started_at: qaStartedAt,
    ended_at: qaEndedAt,
    scope: {
      enterprise_id: input.scope.enterpriseId,
      company_id: input.scope.companyId,
      company_key: input.scope.companyKey,
      agent_handle: input.qa.identity.handle,
      agent_id: input.qa.identity.agentId,
      work_order_id: isUuid(input.scope.workOrderId) ? input.scope.workOrderId : null,
    },
    backend: {
      key: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key,
      contract: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.contract,
      client_version: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.integration.client_version_verified ?? null,
    },
    model: {
      provider: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.provider,
      requested: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key,
      resolved: `${DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key}@0.1.0`,
      pinned: true,
    },
    harness: {
      name: '@aeos/execution-independent-qa',
      version: '0.1.0',
      prompt_template_digest: null,
      tools: ['file_read', 'shell'],
      memory_mode: 'none',
      experience_refs: [],
      skip_experience: true,
      standards_lock_digest: input.standardsLockDigest,
    },
    repository: {
      ref: redactSecrets(input.scope.repositoryRef),
      revision: headRevision,
      dirty: false,
    },
    environment: {
      os: process.platform,
      arch: process.arch,
      runtimes: [{ name: 'node', version: process.versions.node }],
      container_image_digest: qaCommandsEnforcement.image_digest,
    },
    budgets: {
      token_limit: null,
      cost_limit: engineerBudgets.cost_limit,
      currency: engineerBudgets.currency,
      max_wall_clock_minutes: qaWallClockMinutes,
      max_retries: 0,
    },
    usage: [
      {
        kind: 'wall_clock_seconds',
        amount: formatNormalizedDecimal(qaDurationSeconds, 3),
        unit: 's',
        measurement: 'actual',
        source: 'runner_measurement',
        phase: 'validation',
      },
      ...(allQaCommandRuns.length > 0
        ? [
            {
              kind: 'tool_calls' as const,
              amount: String(allQaCommandRuns.length),
              unit: 'calls',
              measurement: 'actual' as const,
              source: 'runner_measurement' as const,
              phase: 'tool_calls' as const,
            },
          ]
        : []),
      {
        kind: 'input_tokens',
        amount: null,
        unit: 'tokens',
        measurement: 'unknown',
        source: 'runner_measurement',
        phase: 'validation',
      },
    ],
    research: {
      data_origin: input.dataOrigin,
      experiment_id: qaResearch.experimentId,
      condition: qaResearch.condition,
      track: qaResearch.track,
      seed: qaResearch.seed,
    },
    enforcement: {
      // Deterministic QA has no model-driven session.
      agent_session: null,
      commands: qaCommandsEnforcement,
      limits: mergeLimits(
        [
          advisoryLimit('cost_limit', engineerBudgets.cost_limit),
          runtimeLimit(
            'max_wall_clock_minutes',
            // The QA budget, or less when the workflow deadline came first (ADR-0030).
            formatNormalizedDecimal(Math.max(1, qaDeadlineMs - qaStartWallMs) / 60_000, 4),
            'aeos independent QA: each command timeout is capped by the remaining QA wall clock',
          ),
          advisoryLimit('max_retries', 0),
        ],
        allQaCommandRuns.length > 0 ? [commandTimeoutLimit(input.commandSandbox)] : [],
      ),
      ...(workflowBudgetRecord ? { workflow_budget: workflowBudgetRecord } : {}),
    },
    ...(qaSkillEvaluations.length > 0 ? { skill_evaluations: qaSkillEvaluations } : {}),
  };

  const qaMetadata = redactSecrets(rawQaMetadata);
  assertExecutionMetadata(qaMetadata);
  const qaMetadataProblems = checkExecutionMetadata(qaMetadata);
  if (qaMetadataProblems.length > 0) {
    throw new PipelineStageError(
      'qa',
      `QA execution metadata failed invariants: ${qaMetadataProblems.map((p) => `${p.code}: ${p.message}`).join('; ')}`,
    );
  }
  const qaMetadataDigest = digestOf(qaMetadata);

  // ---------------------------------------------------------------- Stage 4b: consequence tracing (ADR-0031)
  // Static import scan of the changed revision and, for regressed checks, controlled patch
  // reversal of one changed file at a time. Tool steps only; the chain is built with the episode.
  const changedForTrace = engineerRun.worktreeOutcome.changedFiles;
  let dependencyAnalysis: DependencyAnalysis | null = null;
  let dependencyAnalysisAt: string | null = null;
  let dependencyAnalysisProblem: string | null = null;
  let patchReversals: PatchReversalRun[] = [];
  const regressionArgv = new Map<string, ReadonlyArray<string>>(
    regressionReport.comparisons.map((comparison, index) => [comparison.command, regressionCommands[index] ?? []]),
  );
  if (changedForTrace.length > 0 && regressionReport.comparisons.length > 0) {
    const scanLease = createIsolatedWorktree(input.scope.repoDir, `consequence-scan-${randomUUID()}`, headRevision, {
      readOnly: true,
      worktreeParentDir: input.worktreeOptions?.worktreeParentDir,
    });
    try {
      dependencyAnalysis = analyzeStaticDependencies(scanLease.worktreeDir, headRevision);
      dependencyAnalysisAt = toUtcSecondTimestamp(clock());
    } catch (error) {
      dependencyAnalysisProblem = error instanceof Error ? error.message : String(error);
    } finally {
      scanLease.release();
    }
    const regressed = regressionReport.comparisons.filter((comparison) => comparison.regressionDetected);
    if (regressed.length > 0 && !input.signal?.aborted) {
      // Files on an import path from a regressed check first: those are the reversals that can isolate the effect.
      const known = new Set(dependencyAnalysis ? [...dependencyAnalysis.edges.flatMap((e) => [e.dependent, e.dependency]), ...Object.keys(dependencyAnalysis.exports)] : []);
      const onPath = new Set(
        dependencyAnalysis
          ? regressed.flatMap((comparison) =>
              checkFiles(regressionArgv.get(comparison.command) ?? [], known).flatMap((file) => dependencyPath(dependencyAnalysis?.edges ?? [], file, changedForTrace)?.slice(-1) ?? []),
            )
          : [],
      );
      const files = [...changedForTrace.filter((file) => onPath.has(file)), ...changedForTrace.filter((file) => !onPath.has(file))];
      patchReversals = await runPatchReversals({
        repoDir: input.scope.repoDir,
        baseRevision,
        headRevision,
        files,
        checks: regressed.map((comparison) => ({ argv: regressionArgv.get(comparison.command) ?? [] })),
        sandbox: input.commandSandbox,
        ...(input.signal ? { signal: input.signal } : {}),
        clock,
        ...(input.worktreeOptions?.worktreeParentDir ? { worktreeParentDir: input.worktreeOptions.worktreeParentDir } : {}),
      });
    }
  }

  // ---------------------------------------------------------------- Stage 6: Episode Builder
  const evidence: EpisodeEvidenceItem[] = [];
  const timeline: EpisodeTimelineStep[] = [];
  const relations: EpisodeRelation[] = [];
  const regressions: EpisodeRegression[] = [];
  const predictionAssessments: EpisodePredictionAssessment[] = [];

  let nextEvidenceNumber = 1;
  let nextStepNumber = 1;
  let nextRelationNumber = 1;
  let nextRegressionNumber = 1;
  let nextAssessmentNumber = 1;

  const allocEvidenceId = () => `EV-${nextEvidenceNumber++}`;
  const allocStepId = () => `S-${nextStepNumber++}`;
  const allocRelationId = () => `R-${nextRelationNumber++}`;
  const allocRegressionId = () => `RG-${nextRegressionNumber++}`;
  const allocAssessmentId = () => `PA-${nextAssessmentNumber++}`;

  // Evidence: Engineer git diff
  const diffEvidenceId = allocEvidenceId();
  const patchRef = `artifact://${input.scope.workOrderId}/${engineerExecutionId}.patch`;
  evidence.push({
    id: diffEvidenceId,
    kind: 'diff',
    ref: patchRef,
    digest: engineerRun.worktreeOutcome.patchDigest,
    command: null,
    exit_code: null,
    summary:
      engineerRun.worktreeOutcome.changedFiles.length > 0
        ? `Git diff for ${engineerRun.worktreeOutcome.changedFiles.join(', ')}`
        : 'Empty git diff captured from engineer worktree.',
    captured_at: engineerActionStartedAt,
    produced_by: {
      type: 'tool',
      execution_id: engineerExecutionId,
      tool: 'git diff',
    },
  });

  // Evidence: Engineer's own test runs (if any)
  const engineerTestEvidenceIds: string[] = [];
  for (const cmd of engineerRun.commandResults) {
    const evId = allocEvidenceId();
    engineerTestEvidenceIds.push(evId);
    evidence.push({
      id: evId,
      kind: 'test_run',
      ref: `artifact://${input.scope.workOrderId}/engineer-${evId.toLowerCase()}.log`,
      digest: cmd.outputDigest,
      command: cmd.command,
      exit_code: cmd.exitCode,
      summary: `Engineer ran "${cmd.command}" (exit ${cmd.exitCode}).`,
      captured_at: maxTimestamp([engineerActionStartedAt, cmd.capturedAt]),
      produced_by: {
        type: 'tool',
        execution_id: engineerExecutionId,
        tool: cmd.binary,
      },
    });
  }

  // Timeline S-1: Engineer action step
  const engineerActionStepId = allocStepId();
  timeline.push({
    id: engineerActionStepId,
    kind: 'action',
    at: engineerActionStartedAt,
    actor: input.engineer.identity.handle,
    execution_id: engineerExecutionId,
    summary: engineerRun.result.verified_summary,
    targets: engineerRun.worktreeOutcome.changedFiles,
    patch_ref: engineerRun.worktreeOutcome.patchDigest ? patchRef : null,
    evidence_refs: [diffEvidenceId, ...engineerTestEvidenceIds],
  });

  let latestStepAt = engineerActionStartedAt;
  const distillComparisons: DistillComparison[] = [];

  // Stage 4 regression detector evidence + observation step + observed_after relation (NEVER auto-asserting supported_cause_of!)
  for (const comparison of regressionReport.comparisons) {
    if (!comparison.regressionDetected) continue;

    const regressionCapturedAt = maxTimestamp([latestStepAt, comparison.capturedAt]);
    const beforeAfterEvidenceId = allocEvidenceId();
    evidence.push({
      id: beforeAfterEvidenceId,
      kind: 'before_after_test',
      ref: `artifact://${input.scope.workOrderId}/before-after-${beforeAfterEvidenceId.toLowerCase()}.json`,
      digest: comparison.evidenceDigest,
      command: null,
      exit_code: null,
      summary: `Paired before/after test "${comparison.command}" passed on base (${baseRevision.slice(0, 7)}) and failed on head (${headRevision.slice(0, 7)}).`,
      captured_at: regressionCapturedAt,
      produced_by: {
        type: 'tool',
        execution_id: engineerExecutionId,
        tool: 'aeos-regression-detector',
      },
      paired_runs: comparison.pairedRuns,
    });

    const obsStepId = allocStepId();
    timeline.push({
      id: obsStepId,
      kind: 'observation',
      at: regressionCapturedAt,
      actor: input.engineer.identity.handle,
      execution_id: engineerExecutionId,
      summary: `Regression detected after change: "${comparison.command}" passed on ${baseRevision.slice(0, 7)} and failed on ${headRevision.slice(0, 7)}.`,
      targets: engineerRun.worktreeOutcome.changedFiles,
      patch_ref: null,
      evidence_refs: [beforeAfterEvidenceId],
    });
    latestStepAt = regressionCapturedAt;

    const observedAfterRelationId = allocRelationId();
    relations.push({
      id: observedAfterRelationId,
      type: 'observed_after',
      from: { kind: 'step', ref: obsStepId },
      to: { kind: 'step', ref: engineerActionStepId },
      evidence_level: 'observation',
      evidence_refs: [beforeAfterEvidenceId],
      rationale:
        'Test failure was observed after the engineer change in paired before/after runs; causal attribution is not auto-asserted.',
      asserted_by: {
        type: 'tool',
        id: 'aeos-regression-detector',
      },
    });

    const regressionId = allocRegressionId();
    regressions.push({
      id: regressionId,
      description: `Previously passing test "${comparison.command}" failed on head revision ${headRevision.slice(0, 7)}.`,
      detected_by: obsStepId,
      status: 'open',
      related_relations: [observedAfterRelationId],
    });

    predictionAssessments.push({
      id: allocAssessmentId(),
      ref: regressionId,
      result: 'unpredicted',
      regression_refs: [],
      evidence_refs: [beforeAfterEvidenceId],
    });
    distillComparisons.push({
      command: comparison.command,
      outcome: 'regressed',
      baseExitCode: comparison.baseRun.exitCode,
      headExitCode: comparison.headRun.exitCode,
      evidenceIds: [beforeAfterEvidenceId],
      relationIds: [observedAfterRelationId],
    });
  }

  // Recoveries (failing before, passing after) and persistent failures (failing on both
  // revisions) are recorded as tool evidence too: they are the outcomes lessons are distilled from.
  for (const comparison of regressionReport.comparisons) {
    if (comparison.regressionDetected) continue;
    if (comparison.baseRun.passed || !comparison.headRun.passed) {
      // Passing on both revisions (the check does not discriminate the change) or failing on both.
      const persistent = !comparison.baseRun.passed;
      const evidenceId = allocEvidenceId();
      evidence.push({
        id: evidenceId,
        kind: 'test_run',
        ref: `artifact://${input.scope.workOrderId}/baseline-${evidenceId.toLowerCase()}.log`,
        digest: comparison.baseRun.outputDigest,
        command: comparison.baseRun.command,
        exit_code: comparison.baseRun.exitCode,
        summary: `Baseline run of "${comparison.command}" on ${baseRevision.slice(0, 7)} ${persistent ? 'failed' : 'passed'} (exit ${comparison.baseRun.exitCode}) before any change.`,
        captured_at: maxTimestamp([latestStepAt, comparison.baseRun.capturedAt]),
        produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: comparison.baseRun.binary },
      });
      distillComparisons.push({
        command: comparison.command,
        outcome: persistent ? 'persistent_failure' : 'stable_pass',
        baseExitCode: comparison.baseRun.exitCode,
        headExitCode: comparison.headRun.exitCode,
        evidenceIds: [evidenceId],
        relationIds: [],
      });
    } else {
      const capturedAt = maxTimestamp([latestStepAt, comparison.capturedAt]);
      const evidenceId = allocEvidenceId();
      evidence.push({
        id: evidenceId,
        kind: 'before_after_test',
        ref: `artifact://${input.scope.workOrderId}/before-after-${evidenceId.toLowerCase()}.json`,
        digest: comparison.evidenceDigest,
        command: null,
        exit_code: null,
        summary: `Paired before/after test "${comparison.command}" failed on base (${baseRevision.slice(0, 7)}) and passed on head (${headRevision.slice(0, 7)}).`,
        captured_at: capturedAt,
        produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: 'aeos-regression-detector' },
        paired_runs: comparison.pairedRuns,
      });
      const stepId = allocStepId();
      timeline.push({
        id: stepId,
        kind: 'observation',
        at: capturedAt,
        actor: input.engineer.identity.handle,
        execution_id: engineerExecutionId,
        summary: `Previously failing "${comparison.command}" passed after the change (failed on ${baseRevision.slice(0, 7)}, passed on ${headRevision.slice(0, 7)}).`,
        targets: engineerRun.worktreeOutcome.changedFiles,
        patch_ref: null,
        evidence_refs: [evidenceId],
      });
      latestStepAt = capturedAt;
      const relationId = allocRelationId();
      relations.push({
        id: relationId,
        type: 'observed_after',
        from: { kind: 'step', ref: stepId },
        to: { kind: 'step', ref: engineerActionStepId },
        evidence_level: 'observation',
        evidence_refs: [evidenceId],
        rationale: 'The command was observed passing after the engineer change in paired before/after runs; causal attribution is left to lesson evaluation.',
        asserted_by: { type: 'tool', id: 'aeos-regression-detector' },
      });
      distillComparisons.push({
        command: comparison.command,
        outcome: 'recovered',
        baseExitCode: comparison.baseRun.exitCode,
        headExitCode: comparison.headRun.exitCode,
        evidenceIds: [evidenceId],
        relationIds: [relationId],
      });
    }
  }

  // Evidence: Independent QA runs (owned by qaExecutionId!)
  const qaEvIdsByAc = new Map<string, string[]>();
  const allQaEvidenceIds: string[] = [];
  for (const qaRun of allQaCommandRuns) {
    const evId = allocEvidenceId();
    const capturedAt = maxTimestamp([latestStepAt, qaRun.result.capturedAt]);
    evidence.push({
      id: evId,
      kind: 'test_run',
      ref: `artifact://${input.scope.workOrderId}/qa-${evId.toLowerCase()}.log`,
      digest: qaRun.result.outputDigest,
      command: qaRun.result.command,
      exit_code: qaRun.result.exitCode,
      summary: `Independent QA ran "${qaRun.result.command}" (exit ${qaRun.result.exitCode}).`,
      captured_at: capturedAt,
      produced_by: {
        type: 'tool',
        execution_id: qaExecutionId,
        tool: qaRun.result.binary,
      },
    });
    allQaEvidenceIds.push(evId);
    for (const acId of qaRun.acIds) {
      const list = qaEvIdsByAc.get(acId) ?? [];
      list.push(evId);
      qaEvIdsByAc.set(acId, list);
    }
    latestStepAt = capturedAt;
  }

  // Timeline final step: Independent QA verification
  const qaStepId = allocStepId();
  timeline.push({
    id: qaStepId,
    kind: 'verification',
    at: latestStepAt,
    actor: input.qa.identity.handle,
    execution_id: qaExecutionId,
    summary:
      verdict === 'accepted'
        ? `Independent QA verified all acceptance criteria on revision ${headRevision.slice(0, 7)}.`
        : `Independent QA rejected revision ${headRevision.slice(0, 7)} due to failing criteria or open regressions.`,
    targets: [],
    patch_ref: null,
    evidence_refs: allQaEvidenceIds,
  });

  // Assess predicted effects from pre-action prediction (if present)
  const predictionReceipt: ImpactPredictionReceipt | null = engineerRun.predictionReceipt;
  if (predictionReceipt) {
    const assessmentEvidence = allQaEvidenceIds[0] ? [allQaEvidenceIds[0]] : [diffEvidenceId];
    for (const effect of predictionReceipt.prediction.predicted_effects) {
      predictionAssessments.push({
        id: allocAssessmentId(),
        ref: `${predictionReceipt.predictionId}#${effect.id}`,
        result: verdict === 'accepted' ? 'materialized' : 'not_materialized',
        regression_refs: [],
        evidence_refs: assessmentEvidence,
      });
    }
  }

  // Consequence chain (ADR-0031): dependency analysis and patch reversal evidence, then the chain.
  let consequenceChain: ConsequenceChainRecord | null = null;
  const recordedReversals: RecordedReversal[] = [];
  if (changedForTrace.length > 0 && distillComparisons.length > 0) {
    let analysisEvidenceId: string | null = null;
    if (dependencyAnalysis && dependencyAnalysisAt) {
      analysisEvidenceId = allocEvidenceId();
      evidence.push({
        id: analysisEvidenceId,
        kind: 'dependency_analysis',
        ref: `artifact://${input.scope.workOrderId}/dependency-analysis-${analysisEvidenceId.toLowerCase()}.json`,
        digest: dependencyAnalysis.digest,
        command: null,
        exit_code: null,
        summary: `Static import scan of ${dependencyAnalysis.files} source file(s) at ${headRevision.slice(0, 7)}: ${dependencyAnalysis.edges.length} import edge(s)${dependencyAnalysis.truncated ? '; file limit reached, the graph is incomplete' : ''}.`,
        captured_at: maxTimestamp([latestStepAt, dependencyAnalysisAt]),
        produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: 'aeos-dependency-scanner' },
      });
    }
    const headRuns = new Map(regressionReport.comparisons.map((comparison) => [comparison.command, comparison.headRun]));
    for (const reversal of patchReversals) {
      const headRun = headRuns.get(reversal.result.command);
      const evidenceId = allocEvidenceId();
      const restored = headRun !== undefined && !headRun.passed && reversal.result.passed;
      const capturedAt = maxTimestamp([latestStepAt, reversal.result.capturedAt]);
      if (restored && headRun) {
        const pairedRuns: EpisodePairedRun[] = [
          { revision: headRevision, command: headRun.command, exit_code: headRun.exitCode, output_digest: headRun.outputDigest },
          { revision: reversal.revertedRevision, command: reversal.result.command, exit_code: reversal.result.exitCode, output_digest: reversal.result.outputDigest },
        ];
        evidence.push({
          id: evidenceId,
          kind: 'patch_reversal',
          ref: `artifact://${input.scope.workOrderId}/patch-reversal-${evidenceId.toLowerCase()}.json`,
          digest: digestOf({ kind: 'patch_reversal', reverted_file: reversal.file, paired_runs: pairedRuns }),
          command: null,
          exit_code: null,
          summary: `With only ${reversal.file} reverted on ${headRevision.slice(0, 7)} (revision ${reversal.revertedRevision.slice(0, 7)}), "${reversal.result.command}" passed again (exit ${headRun.exitCode} with the change, ${reversal.result.exitCode} without it).`,
          captured_at: capturedAt,
          produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: 'aeos-patch-reversal' },
          paired_runs: pairedRuns,
        });
      } else {
        evidence.push({
          id: evidenceId,
          kind: 'test_run',
          ref: `artifact://${input.scope.workOrderId}/patch-reversal-${evidenceId.toLowerCase()}.log`,
          digest: reversal.result.outputDigest,
          command: reversal.result.command,
          exit_code: reversal.result.exitCode,
          summary: `With only ${reversal.file} reverted on ${headRevision.slice(0, 7)}, "${reversal.result.command}" still exited ${reversal.result.exitCode}: reverting this file alone did not restore the check.`,
          captured_at: capturedAt,
          produced_by: { type: 'tool', execution_id: engineerExecutionId, tool: reversal.result.binary },
        });
      }
      recordedReversals.push({ file: reversal.file, command: reversal.result.command, restored, evidenceId });
    }
    const consequenceComparisons: ConsequenceComparison[] = distillComparisons.map((comparison) => ({
      command: comparison.command,
      argv: regressionArgv.get(comparison.command) ?? [],
      outcome: comparison.outcome,
      basePassed: comparison.baseExitCode === 0,
      headPassed: comparison.headExitCode === 0,
      evidenceIds: [...comparison.evidenceIds],
    }));
    const assessments = new Map(predictionAssessments.map((assessment) => [assessment.ref, assessment.result]));
    const commandIsolation = input.commandSandbox.describe('read_only').isolation;
    consequenceChain = buildConsequenceChain({
      chainId: 'CC-1',
      repositoryRef: redactSecrets(input.scope.repositoryRef),
      baseRevision,
      headRevision,
      actionStepId: engineerActionStepId,
      diffEvidenceId,
      changedFiles: changedForTrace,
      comparisons: consequenceComparisons,
      analysis: analysisEvidenceId ? dependencyAnalysis : null,
      analysisEvidenceId,
      reversals: recordedReversals,
      predictedEffects: (predictionReceipt?.prediction.predicted_effects ?? []).map((effect) => {
        const ref = `${predictionReceipt?.predictionId}#${effect.id}`;
        const result = assessments.get(ref);
        return { ref, target: effect.target.ref, assessment: result === 'materialized' || result === 'partially_materialized' || result === 'not_materialized' ? result : 'not_assessed' };
      }),
      environmentalAssumptions: [
        `Checks ran through the run's command sandbox (${commandIsolation}, read-only workspace), once per revision.`,
        dependencyAnalysis
          ? 'Dependencies come from static relative imports (JavaScript/TypeScript import, export-from, import(), require; Ruby require_relative); dynamic module names and runtime data flow are not seen.'
          : `No dependency analysis is available${dependencyAnalysisProblem ? ` (${clipText(dependencyAnalysisProblem, 200)})` : ''}; affected components are unknown.`,
        ...environmentEntriesOf(detectedFacts.technologies).map((entry) => `Detected ${entry.name}${entry.version ? ` ${entry.version}` : ''}.`),
      ],
    });
  }

  // Agents list (deduplicated by handle; engineer = author, qa = reviewer)
  const agentsMap = new Map<string, ExperienceEpisode['agents'][number]>();
  agentsMap.set(input.engineer.identity.handle, {
    handle: input.engineer.identity.handle,
    agent_id: input.engineer.identity.agentId,
    role_key: input.engineer.identity.roleKey,
    participation: 'author',
  });
  agentsMap.set(input.qa.identity.handle, {
    handle: input.qa.identity.handle,
    agent_id: input.qa.identity.agentId,
    role_key: input.qa.identity.roleKey,
    participation: 'reviewer',
  });
  for (const advisor of [input.businessAnalyst.identity, input.solutionArchitect.identity]) {
    if (!agentsMap.has(advisor.handle)) {
      agentsMap.set(advisor.handle, {
        handle: advisor.handle,
        agent_id: advisor.agentId,
        role_key: advisor.roleKey,
        participation: 'advisor',
      });
    }
  }

  const environmentEntries = environmentEntriesOf(detectedFacts.technologies);

  const recordedAt = maxTimestamp([
    toUtcSecondTimestamp(clock()),
    latestStepAt,
    ...evidence.map((item) => item.captured_at),
  ]);
  const assemblySeconds = Math.max(0, (Date.now() - pipelineStartMs) / 1000);

  // ---------------------------------------------------------------- Distillation (candidates only, ADR-0019)
  const candidateLessons = distillCandidateLessons({
    repositoryRef: redactSecrets(input.scope.repositoryRef),
    baseRevision,
    headRevision,
    problemStatement: requirementsAnalysis.request_summary,
    technologies: environmentEntries,
    governingRisk: input.governingRisk,
    verdict,
    changedFiles: engineerRun.worktreeOutcome.changedFiles,
    criteria: reportCriteria.map((criterion) => ({ acId: criterion.ac_id, status: criterion.status })),
    comparisons: distillComparisons,
    qaEvidence: allQaCommandRuns.map((run, index) => ({ id: allQaEvidenceIds[index] as string, command: run.result.command, exitCode: run.result.exitCode })),
    diffEvidenceId,
    prediction: predictionReceipt
      ? { targets: predictionReceipt.prediction.targets, unpredictedRegressions: regressions.length }
      : null,
    consequence: consequenceChain ? { chain: consequenceChain, claims: consequenceClaims(consequenceChain, redactSecrets(input.scope.repositoryRef)) } : null,
  });
  const supplied = input.suppliedContext ? harnessContextFields(input.suppliedContext) : null;

  const unsignedEpisode: Omit<ExperienceEpisode, 'seal'> = {
    schema: 'aeos.experience-episode/v1',
    id: randomUUID(),
    recorded_at: recordedAt,
    data_origin: input.dataOrigin,
    governing_risk: input.governingRisk,
    scope: {
      enterprise_id: input.scope.enterpriseId,
      company_id: input.scope.companyId,
      company_key: input.scope.companyKey,
      project_key: input.scope.projectKey,
      work_order_id: isUuid(input.scope.workOrderId) ? input.scope.workOrderId : null,
      repository: {
        ref: redactSecrets(input.scope.repositoryRef),
        base_revision: baseRevision,
        final_revision: headRevision,
      },
    },
    agents: [...agentsMap.values()],
    executions: [
      {
        execution_id: engineerExecutionId,
        agent_handle: input.engineer.identity.handle,
        backend_key: engineerRun.metadata.backend.key,
        model_resolved: engineerRun.metadata.model.resolved,
        harness_version: engineerRun.metadata.harness.version,
        metadata_digest: engineerRun.metadataDigest,
      },
      {
        execution_id: qaExecutionId,
        agent_handle: input.qa.identity.handle,
        backend_key: qaMetadata.backend.key,
        model_resolved: qaMetadata.model.resolved,
        harness_version: qaMetadata.harness.version,
        metadata_digest: qaMetadataDigest,
      },
    ],
    problem: {
      statement: requirementsAnalysis.request_summary,
      requirement_refs: [
        ...requirementsAnalysis.requirements.map((r) => r.id),
        ...requirementsAnalysis.acceptance_criteria.map((a) => a.id),
      ],
      constraints: [...requirementsAnalysis.constraints],
      environment: environmentEntries,
    },
    predictions: predictionReceipt
      ? [
          {
            prediction_id: predictionReceipt.predictionId,
            digest: predictionReceipt.digest,
            recorded_at: predictionReceipt.recordedAt,
            received_at: predictionReceipt.receivedAt,
          },
        ]
      : [],
    prediction_assessments: predictionAssessments,
    timeline,
    evidence,
    relations,
    regressions,
    outcome: {
      status: verdict === 'accepted' ? 'accepted' : 'rejected',
      verification: reportCriteria.map((criterion) => ({
        criterion_ref: criterion.ac_id,
        result: criterion.status,
        evidence_refs: qaEvIdsByAc.get(criterion.ac_id) ?? [],
      })),
      verified_by: input.qa.identity.handle,
    },
    candidate_lessons: candidateLessons,
    ...(consequenceChain ? { consequence_chains: [consequenceChain] } : {}),
    ...(supplied && supplied.context_supply
      ? {
          applied_experience: [
            {
              execution_id: engineerExecutionId,
              context_packet: supplied.context_supply.context_packet,
              supplied_digest: supplied.context_supply.supplied_digest,
              memory_mode: supplied.memory_mode,
              skip_experience: supplied.skip_experience,
              refs: supplied.experience_refs,
            },
          ],
        }
      : {}),
    known_limitations: [
      ...(regressionReport.regressionsDetected > 0
        ? [
            recordedReversals.some((reversal) => reversal.restored)
              ? `Detected regressions are recorded as observed_after observations. Reverting single changed files restored ${new Set(recordedReversals.filter((r) => r.restored).map((r) => r.command)).size} of ${regressionReport.regressionsDetected} regressed check(s) on this revision (consequence chain, experimentally_supported); propagation through imports remains an inferred mechanism.`
              : recordedReversals.length > 0
                ? 'Detected regressions are recorded as observed_after observations; reverting single changed files did not restore the regressed checks, so causes remain correlated.'
                : 'Detected regressions are recorded as observed_after observations; causal isolation via patch reversal has not yet been performed.',
          ]
        : []),
      ...(qaDeadlineReached
        ? [`Independent QA stopped at its ${qaWallClockMinutes}-minute wall clock; criteria without executed evidence are not_verified.`]
        : []),
    ],
    usage: [
      {
        execution_id: null,
        kind: 'wall_clock_seconds',
        amount: formatNormalizedDecimal(assemblySeconds, 3),
        unit: 's',
        measurement: 'actual',
        source: 'runner_measurement',
        phase: 'storage',
      },
    ],
    access: input.access ?? {
      classification: 'internal',
      visibility: 'company',
      shareable_across_companies: false,
    },
    retention: {
      policy: 'experience-default-3y',
      retain_until: addYearsUtcDate(recordedAt, 3),
      legal_hold: false,
    },
    redaction: {
      applied: true,
      redactor: REDACTOR_VERSION,
      redacted_kinds: [],
    },
    provenance: {
      version: 1,
      recorded_by: {
        type: 'system',
        id: '@aeos/execution-vertical-slice',
      },
      source: 'software-company-vertical-slice',
      supersedes: null,
    },
  };

  const redactionReport = redactSecretsWithReport(unsignedEpisode);
  const redactedUnsigned: Omit<ExperienceEpisode, 'seal'> = {
    ...redactionReport.value,
    redaction: {
      applied: true,
      redactor: REDACTOR_VERSION,
      redacted_kinds: redactionReport.redactedKinds,
    },
  };

  const sealedEpisode: ExperienceEpisode = {
    ...redactedUnsigned,
    seal: {
      algorithm: 'sha256-canonical-json',
      digest: digestOf(redactedUnsigned),
    },
  };

  // Validate against BOTH JSON Schema Draft 2020-12 AND @aeos/contracts checkEpisode!
  assertExperienceEpisode(sealedEpisode);

  const episodeContext: EpisodeContext = {
    predictions: predictionReceipt ? [predictionReceipt.prediction] : [],
    metadata: [engineerRun.metadata, qaMetadata],
  };

  const episodeProblems = checkEpisode(sealedEpisode, episodeContext);
  if (episodeProblems.length > 0) {
    throw new PipelineStageError(
      'episode_builder',
      `Sealed episode failed checkEpisode invariants: ${episodeProblems.map((p) => `${p.code}: ${p.message}`).join('; ')}`,
    );
  }

  return {
    requirementsAnalysis,
    requirementsDigest,
    architecturalPlan,
    planDigest,
    engineerRun,
    regressionReport,
    verificationReport,
    qaExecutionId,
    qaMetadata,
    qaMetadataDigest,
    episode: sealedEpisode,
    episodeContext,
  };
}
