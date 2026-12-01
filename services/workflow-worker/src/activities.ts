import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { Context } from '@temporalio/activity';
import { ApplicationFailure, CancelledFailure } from '@temporalio/common';
import {
  assembleContextPacket,
  buildContextSupply,
  compactContextPacket,
  ContextAssemblyError,
  renderContextSupply,
  verifyContextSupply,
  type ContextPacket,
  type WorkOrderContextInput,
} from '@aeos/context-intelligence';
import { digestOf } from '@aeos/contracts';
import {
  BudgetExhaustedError,
  buildStructuredCallMetadata,
  ClarificationRequiredError,
  CLAUDE_CODE_BACKEND_KEY,
  ClaudeBusinessAnalyst,
  codeContextBudget,
  ClaudeSolutionArchitect,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  estimateTokenCount,
  isDataClassification,
  loadSkillOutputEvaluator,
  MeteredSessionAdapter,
  meterStructuredCaller,
  ModelCallError,
  PipelineStageError,
  redactSecrets,
  runClaudeStructured,
  runSoftwareCompanyVerticalSlice,
  runtimeLimit,
  standardsRegistryDigest,
  withDisclosureCheck,
  WorkflowBudgetLedger,
  type ClaudeStructuredCallOptions,
  type CommandSandbox,
  type ExecutionBackend,
  type ExperienceEpisode,
  type FetchLike,
  type SkillEvaluationRecord,
  type SkillOutputEvaluator,
  type StructuredCaller,
  type SuppliedModelContext,
  type WorkflowBudgetState,
} from '@aeos/execution';
import { DEFAULT_COMMAND_ISOLATION, type ClaudeRunnerConfig, type CliRunnerConfig, type CommandIsolationConfig } from './config.ts';
import {
  CommandIsolationUnavailableError,
  createCommandSandbox,
  resolveCommandIsolation,
  runBudgetsFromWorkOrder,
} from './executionPolicy.ts';
import { assertRoutedBackendIsolation, engineerAdapterFor, harnessNameFor, routeWorkOrderBackends, structuredCallerFor } from './routing.ts';
import { assertHttpPlanningBudget, createHttpPlanningCaller, isHttpPlanningBackend, isHttpPlanningPreflightFailure, routeHttpPlanning } from './httpPlanning.ts';
import { reportSliceInteractions } from './interactions.ts';
import { analystOutputWithQuestions, answeredClarifications, postAnalystQuestions } from './clarifications.ts';
import { derivedUuid } from './dispatcher.ts';
import { checkpointContent, checkpointEpisodeId, priorAttemptCheckpoint, priorAttemptEpisode } from './reworkCheckpoint.ts';
import { CoreApiReceiptStore } from './receiptStore.ts';
import {
  CoreApiError,
  type AgentDetail,
  type CoreApiClient,
  type LessonDetailRecord,
  type LessonRecord,
  type LessonVersionDocument,
  type WorkOrderDetail,
} from './coreApi.ts';
import { candidateLessonBodies, recordCandidateLessons, reportLessonOutcomes, type CandidateRecordResult } from './lessonRecorder.ts';
import { createLessonDisclosureCheck } from './lessonDisclosure.ts';
import { decideMemory, screenLessons, type MemoryPolicyInput } from './memoryPolicy.ts';
import { startRunHeartbeat } from './runHeartbeat.ts';
import { recordSliceMetrics, traceSessionAdapter, traceStructuredCaller, type SliceMetricsInput } from './runTelemetry.ts';
import { DeterministicPlanArchitect, ORCHESTRATION_STRATEGIES, selectOrchestrationStrategy, type OrchestrationDecision } from './orchestration.ts';
import type {
  AgentIdentityRef,
  ClarificationReport,
  PlanningCallRecord,
  PreparedWorkOrder,
  SliceControl,
  SliceOutcome,
  SlicePartial,
  SoftwareWorkOrderInput,
  SoftwareWorkOrderResult,
} from './types.ts';
import {
  assertBudgetEnforceable,
  costSourceFor,
  DEADLINE_ABORT_GRACE_MS,
  DEFAULT_WORKFLOW_WALL_CLOCK_MINUTES,
  HTTP_PLANNING_MAX_OUTPUT_TOKENS,
  modelForBackend,
  openWorkflowLedger,
  PLANNING_TIMEOUT_MINUTES,
  planningCallEnforcement,
  ROLE_CONTEXT_BUDGETS,
  suppliedContextBudget,
  workflowLimits,
} from './workflowBudget.ts';

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'blocked']);
const HEARTBEAT_MS = 15_000;
const DEFAULT_MAX_TURNS = 30;
const PLANNING_MAX_TURNS = 12;
const PLANNING_TIMEOUT_MS = PLANNING_TIMEOUT_MINUTES * 60_000;

/** Errors a model call raises before contacting the provider (nothing was spent). */
function isPreflightRefusal(error: unknown): boolean {
  // HTTP planning marks every failure before its provider request is sent, a core-api outage included (QA3-B1).
  if (error instanceof ApplicationFailure || isHttpPlanningPreflightFailure(error)) return true;
  return error instanceof ModelCallError && ['credential.missing', 'input.limit_exceeded'].includes(error.code);
}

/** Packet ids of the policies, rules and skills a registered context packet pinned (what the worktree must compile). */
function packetSelection(packet: ContextPacket): { standards: Array<{ id: string; version: string }>; skills: Array<{ key: string; version: string }> } {
  const standards: Array<{ id: string; version: string }> = [];
  const skills: Array<{ key: string; version: string }> = [];
  for (const item of packet.items) {
    if (item.layer === 'policy' || item.layer === 'rule') {
      const id = /^governance\/standards\/(.+)\.yaml$/.exec(item.source_ref)?.[1];
      if (id && item.version) standards.push({ id, version: item.version });
    } else if (item.layer === 'skill') {
      const key = /^skills\/([^/]+)\//.exec(item.source_ref)?.[1];
      if (key && item.version) skills.push({ key, version: item.version });
    }
  }
  return { standards, skills };
}

/** Runs skill evaluators; an evaluator error is logged and yields no record (evaluations are advisory, ADR-0030). */
function safeEvaluate(evaluate: SkillOutputEvaluator, subject: SkillEvaluationRecord['subject'], output: unknown): SkillEvaluationRecord[] {
  try {
    return evaluate(subject, output);
  } catch (error) {
    warn('Skill evaluation failed to run', { subject, error: error instanceof Error ? error.name : 'unknown' });
    return [];
  }
}

/** A non-retryable failure carrying what the slice had spent, for the workflow to record (ADR-0030). */
function sliceFailure(message: string, type: string, partial: SlicePartial): ApplicationFailure {
  return ApplicationFailure.nonRetryable(redactSecrets(message).slice(0, 2000), type, partial);
}

export interface ActivityDeps {
  coreApi: CoreApiClient;
  claude: ClaudeRunnerConfig;
  codex?: CliRunnerConfig;
  gemini?: CliRunnerConfig;
  /** Dedicated worker-only keys of the HTTP planning backends, by backend key (ADR-0038). */
  httpPlanningKeys?: Readonly<Record<string, string>>;
  /** Test seam for the structured HTTP request; production always uses the fixed provider origin. */
  planningFetchFn?: FetchLike;
  registryRoot: string;
  worktreeParentDir?: string;
  /** Where agent-written commands run (ADR-0021); defaults to Docker required, no host fallback. */
  isolation?: CommandIsolationConfig;
  /** Test seam for Claude CLI process creation. */
  spawnFn?: ClaudeStructuredCallOptions['spawnFn'];
  /** Interval of run heartbeats to core-api while the slice executes (default 30 s; see runHeartbeat.ts). */
  runHeartbeatMs?: number;
  /**
   * Interval of Temporal activity heartbeats during the slice (default 15 s). Cancellation reaches the activity
   * through heartbeat responses, so this (with the worker's heartbeat throttle) bounds cancellation latency.
   */
  activityHeartbeatMs?: number;
}

/** Isolation gate (ADR-0021): resolve where commands run, failing closed with a non-retryable error. */
async function commandIsolationFor(config: CommandIsolationConfig, input: SoftwareWorkOrderInput) {
  try {
    return await resolveCommandIsolation(config, input);
  } catch (error) {
    if (error instanceof CommandIsolationUnavailableError) throw permanent(error.message, 'CommandIsolationUnavailable');
    throw error;
  }
}

/** Errors that will not succeed on retry fail the activity permanently. */
function permanent(message: string, type: string): ApplicationFailure {
  return ApplicationFailure.nonRetryable(message, type);
}

function rethrowCoreApi(error: unknown): never {
  if (error instanceof CoreApiError && error.permanent) throw permanent(error.message, 'CoreApiRejection');
  throw error;
}

function statementOf(item: { id: string; statement?: string; text?: string }): { id: string; statement: string } {
  return { id: item.id, statement: item.statement ?? item.text ?? '' };
}

function identityOf(agent: AgentDetail): AgentIdentityRef {
  return { agentId: agent.id, handle: agent.handle, roleKey: agent.role?.key ?? agent.handle.split('.').pop() ?? 'agent' };
}

function validateInput(input: SoftwareWorkOrderInput): void {
  if (!isAbsolute(input.repoDir) || !existsSync(input.repoDir) || !statSync(input.repoDir).isDirectory()) {
    throw permanent(`repoDir must be an existing absolute directory: ${input.repoDir}`, 'InvalidInput');
  }
  if (input.verificationCommands.length === 0) {
    throw permanent('At least one operator-approved verification command is required', 'InvalidInput');
  }
  for (const command of input.verificationCommands) {
    if (command.length === 0 || command.some((arg) => typeof arg !== 'string' || arg.length === 0)) {
      throw permanent(`Verification commands must be non-empty argv arrays: ${JSON.stringify(command)}`, 'InvalidInput');
    }
  }
  const runIds = [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId];
  if (runIds.some((id) => typeof id !== 'string' || id.length === 0) || new Set(runIds).size !== runIds.length) {
    throw permanent('Four distinct run ids are required (business analyst, architect, engineer, QA)', 'InvalidInput');
  }
  if (input.orchestrationStrategy != null && !ORCHESTRATION_STRATEGIES.includes(input.orchestrationStrategy)) {
    throw permanent(`Unknown orchestration strategy "${String(input.orchestrationStrategy)}" (expected ${ORCHESTRATION_STRATEGIES.join(' or ')})`, 'InvalidInput');
  }
  const handles = [input.businessAnalystHandle, input.architectHandle, input.engineerHandle, input.qaHandle];
  if (input.qaHandle === input.engineerHandle) {
    throw permanent('Independent QA requires a QA agent different from the engineer', 'InvalidInput');
  }
  if (new Set(handles).size !== handles.length) {
    throw permanent('Business analyst, architect, engineer and QA must be four different agents', 'InvalidInput');
  }
}

function headRevision(repoDir: string): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
}

/** Structured warning through the activity logger (ids and problem codes only, never content). */
function warn(message: string, attributes: Record<string, unknown>): void {
  try {
    Context.current().log.warn(message, attributes);
  } catch {
    // Outside an activity context (direct unit calls): nothing to log to.
  }
}

export function createActivities(deps: ActivityDeps) {
  const { coreApi } = deps;

  async function ensureRun(
    id: string,
    body: Parameters<CoreApiClient['createAgentRun']>[0],
  ): Promise<{ standardsLockDigest: string; contextPacket: unknown; contextPacketDigest: string | null }> {
    const existing = await coreApi.findAgentRun(id);
    if (existing) {
      if (existing.work_order_key !== body.work_order_key || existing.backend_key !== body.backend_key) {
        throw permanent(`Agent run ${id} already exists for a different work order or backend`, 'RunConflict');
      }
      return {
        standardsLockDigest: existing.standards_lock_digest,
        contextPacket: (existing as { context_packet?: unknown }).context_packet,
        contextPacketDigest: existing.context_packet_digest ?? null,
      };
    }
    const created = await coreApi.createAgentRun(body).catch(rethrowCoreApi);
    return { standardsLockDigest: created.standards_lock_digest, contextPacket: body.context_packet, contextPacketDigest: created.context_packet_digest ?? null };
  }

  /** Verifies the registered context supply and renders the block every model input of the run receives. */
  function suppliedContextFor(prepared: PreparedWorkOrder): SuppliedModelContext {
    try {
      verifyContextSupply(prepared.contextSupply, {
        enterprise_id: prepared.enterpriseId,
        company_id: prepared.company.id,
        work_order_id: prepared.workOrder.id,
        execution_id: prepared.engineerRunId,
        packet_digest: prepared.contextPacketRef.digest,
      });
    } catch (error) {
      if (error instanceof ContextAssemblyError) {
        throw permanent(error.message, 'ContextSupplyInvalid');
      }
      throw error;
    }
    return renderContextSupply(prepared.contextSupply);
  }

  /**
   * Completes the planning runs whose calls produced a result (real provider usage, the
   * workflow ledger and advisory skill evaluations) and cancels the others. Idempotent:
   * terminal runs are skipped, so a retried activity records nothing twice.
   */
  async function completePlanningRuns(
    prepared: PreparedWorkOrder,
    calls: ReadonlyArray<PlanningCallRecord>,
    suppliedContext: SuppliedModelContext,
    budgetLedger: WorkflowBudgetState | null,
    cancelReason?: string,
  ): Promise<void> {
    const planningKey = prepared.planningBackend?.key ?? CLAUDE_CODE_BACKEND_KEY;
    const descriptor = (await coreApi.listExecutionBackends()).find((b) => b.key === planningKey)?.descriptor;
    const harnessName = harnessNameFor(planningKey);
    const limits = workflowLimits(prepared.budgets);
    for (const [stage, runId, agent] of [
      ['business_analyst', prepared.businessAnalystRunId, prepared.agents.businessAnalyst],
      ['solution_architect', prepared.architectRunId, prepared.agents.architect],
    ] as const) {
      const run = await coreApi.findAgentRun(runId);
      if (!run || TERMINAL.has(run.status)) continue;
      const call = calls.find((c) => c.stage === stage);
      if (!call || !descriptor) {
        await coreApi.cancelAgentRun(runId, (cancelReason ?? `Planning call for ${stage} did not produce a result.`).slice(0, 500));
        continue;
      }
      await coreApi.completeAgentRun(runId, {
        status: 'completed',
        execution_metadata: buildStructuredCallMetadata({
          executionId: runId,
          call,
          descriptor,
          scope: { enterpriseId: prepared.enterpriseId, companyId: prepared.company.id, companyKey: prepared.company.key, workOrderId: prepared.workOrder.id },
          agent: { handle: agent.handle, agentId: agent.agentId },
          standardsLockDigest: prepared.standardsLockDigest,
          repository: { ref: prepared.repositoryRef, revision: prepared.baseRevision },
          dataOrigin: prepared.dataOrigin,
          ...(harnessName ? { harnessName } : {}),
          suppliedContext,
          ...(budgetLedger
            ? {
                budgets: { token_limit: limits.token_limit, cost_limit: limits.cost_limit, currency: limits.currency, max_wall_clock_minutes: PLANNING_TIMEOUT_MINUTES, max_retries: 0 },
                enforcement: planningCallEnforcement({
                  backendKey: planningKey,
                  maxTurns: planningKey === CLAUDE_CODE_BACKEND_KEY ? PLANNING_MAX_TURNS : null,
                  costCap: call.costCap ?? null,
                  ledger: budgetLedger,
                }),
              }
            : {}),
          ...(call.skillEvaluations ? { skillEvaluations: call.skillEvaluations } : {}),
        }),
      });
    }
  }

  /**
   * ADR-0032: the analyst asked a blocking question nobody has answered. Records the BA run
   * with its real usage and the ledger, cancels the runs that never ran, records the
   * questions bound to the BA run and blocks the Work Order for clarification. Every step
   * is idempotent (terminal runs are skipped, core-api replays recorded questions, the
   * transition happens only from `running`), so a retried activity records nothing twice.
   */
  async function recordClarificationStop(
    prepared: PreparedWorkOrder,
    outcome: Extract<SliceOutcome, { kind: 'clarification_required' }>,
  ): Promise<SoftwareWorkOrderResult> {
    const blocking = outcome.questions.filter((q) => q.blocking).length;
    const notExecuted =
      `Not executed: the business analyst asked ${blocking} blocking question(s) the requester has not answered (clarification_required). ` +
      'The Work Order waits for the answers, then passes ready and approval again.';
    await completePlanningRuns(prepared, outcome.planningCalls, outcome.suppliedContext, outcome.budgetLedger ?? null, notExecuted);
    for (const id of [prepared.engineerRunId, prepared.qaRunId]) {
      const run = await coreApi.findAgentRun(id);
      if (run && !TERMINAL.has(run.status)) await coreApi.cancelAgentRun(id, notExecuted.slice(0, 500));
    }

    const posted = await postAnalystQuestions(coreApi, prepared, outcome.analyst);
    let status: ClarificationReport['status'] = posted.refusal ? 'refused' : 'blocked';
    const current = await coreApi.getWorkOrder(prepared.workOrder.key);
    if (current.state === 'running') {
      let blockRefusal: string | null = null;
      if (!posted.refusal) {
        const labels = posted.recorded.filter((r) => r.blocking && r.status === 'open').map((r) => r.label).join(', ');
        try {
          await coreApi.transitionWorkOrder(
            prepared.workOrder.key,
            'block',
            `Business analyst run ${prepared.businessAnalystRunId} asked ${blocking} blocking question(s)${labels ? ` (${labels})` : ''}. ` +
              'Next step: a person answers them on the Work Order, moves it to clarifying, then ready; it needs approval again before another run.',
            'clarification_required',
          );
        } catch (error) {
          // core-api refused the block (for example no open blocking question was recorded): fail closed
          // below instead of leaving the Work Order running with its engineer and QA runs cancelled (QA4-RT-2).
          if (!(error instanceof CoreApiError) || error.status !== 422) throw error;
          blockRefusal = error.message;
        }
      }
      if (blockRefusal) {
        await coreApi.transitionWorkOrder(
          prepared.workOrder.key,
          'fail',
          `The business analyst asked ${blocking} blocking question(s), but core-api refused to block the Work Order for them: ${blockRefusal}`.slice(0, 1000),
        );
        status = 'failed_work_order';
      } else if (posted.refusal) {
        // Fail closed: never block for clarification without recorded questions a person can answer.
        await coreApi.transitionWorkOrder(
          prepared.workOrder.key,
          'fail',
          `The business analyst asked ${blocking} blocking question(s), but core-api refused to record them: ${posted.refusal}`.slice(0, 1000),
        );
        status = 'failed_work_order';
      }
    }
    if (posted.refusal) warn('Analyst questions not recorded', { businessAnalystRunId: prepared.businessAnalystRunId, refusal: posted.refusal });

    const ledger = outcome.budgetLedger ? WorkflowBudgetLedger.restore(outcome.budgetLedger) : null;
    return {
      workOrderKey: prepared.workOrder.key,
      clarification: { status, questions: outcome.questions.length, blocking, recorded: posted.recorded.map((r) => r.id), refusal: posted.refusal },
      engineerRunId: prepared.engineerRunId,
      engineerStatus: 'cancelled',
      qaRunId: prepared.qaRunId,
      qaStatus: 'cancelled',
      verdict: null,
      regressionsDetected: null,
      episode: null,
      failure: null,
      planningCalls: outcome.planningCalls,
      suppliedContextDigest: outcome.suppliedContext.digest,
      appliedExperience: outcome.suppliedContext.experience_refs,
      candidateLessons: [],
      refusedCandidateLessons: [],
      lessonOutcomes: [],
      episodeNotRecordedReason: 'The slice stopped after the business analyst asked a blocking question: no engineer run, so no episode.',
      orchestration: prepared.orchestration ?? { requested: 'full', ran: 'full', reason: 'Default strategy.' },
      budget: ledger ? { state: ledger.exhausted ? 'exhausted' : 'open', refusal: ledger.refusal, totals: ledger.snapshot().totals } : null,
      skillEvaluations: outcome.planningCalls.flatMap((call) =>
        (call.skillEvaluations ?? []).map((e) => ({ runId: prepared.businessAnalystRunId, skillKey: e.skill_key, subject: e.subject, verdict: e.verdict })),
      ),
    };
  }

  return {
    /**
     * Validates the request, resolves the work order, agents and backends from
     * core-api, enforces the supervision gate and registers the engineer and QA
     * runs (idempotent by run id).
     */
    async prepareSoftwareWorkOrder(input: SoftwareWorkOrderInput): Promise<PreparedWorkOrder> {
      validateInput(input);
      if (isHttpPlanningBackend(input.preferredBackendKey) && input.dataOrigin !== 'production') {
        throw permanent('HTTP planning is available for operational Work Orders only. Research runs require a locked experiment manifest.', 'PlanningBackendUnavailable');
      }

      let enterprise: Awaited<ReturnType<CoreApiClient['getEnterprise']>>;
      let workOrder: WorkOrderDetail;
      let registry: Awaited<ReturnType<CoreApiClient['getRegistry']>>;
      let backends: Awaited<ReturnType<CoreApiClient['listExecutionBackends']>>;
      let agents: AgentDetail[];
      try {
        [enterprise, workOrder, registry, backends, agents] = await Promise.all([
          coreApi.getEnterprise(),
          coreApi.getWorkOrder(input.workOrderKey),
          coreApi.getRegistry(),
          coreApi.listExecutionBackends(),
          Promise.all(
            [input.businessAnalystHandle, input.architectHandle, input.engineerHandle, input.qaHandle].map((handle) =>
              coreApi.getAgent(handle),
            ),
          ),
        ]);
      } catch (error) {
        rethrowCoreApi(error);
      }
      const [ba, architect, engineer, qa] = agents as [AgentDetail, AgentDetail, AgentDetail, AgentDetail];
      // company_ref carries no id; the company detail endpoint does.
      const company = await coreApi.getCompany(workOrder.company.key).catch(rethrowCoreApi);

      if (!backends.some((b) => b.key === DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key)) {
        throw permanent(`Execution backend "${DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key}" (independent QA) is not registered`, 'BackendNotRegistered');
      }

      if (!['approved', 'queued', 'running'].includes(workOrder.state)) {
        throw permanent(
          `Work order ${workOrder.key} is "${workOrder.state}"; a person must approve it (state "approved" or "queued") before execution.`,
          'WorkOrderNotApproved',
        );
      }

      const practice = workOrder.academy_practice;
      if (practice && (!practice.learner_eligible || engineer.id !== practice.learner.id || engineer.status !== 'active')) {
        throw permanent(
          `Academy practice Work Order ${workOrder.key} must use its active, same-company learner as engineer.`,
          'AcademyLearnerMismatch',
        );
      }

      const governingRisk = workOrder.risk_classification;
      if (governingRisk === 'critical') {
        throw permanent(
          `Work order ${workOrder.key} is critical risk: this worker runs low, medium and high risk work only; critical work needs a human-led change.`,
          'RiskNotSupported',
        );
      }
      // ADR-0040: every routing decision for this Work Order's model calls uses its data classification.
      const dataClassification = workOrder.data_classification;
      if (!isDataClassification(dataClassification)) {
        throw permanent(
          `Work order ${workOrder.key} has no valid data classification (${JSON.stringify(dataClassification ?? null)}); the worker routes only classified Work Orders.`,
          'DataClassificationInvalid',
        );
      }
      if (!registry.digest) {
        throw permanent('No standards registry snapshot is imported in core-api (run bin/rails aeos:standards:import)', 'StandardsMissing');
      }
      if (isHttpPlanningBackend(input.preferredBackendKey)) assertHttpPlanningBudget(workOrder.budget);
      // Capability routing (ADR-0022) replaces the fixed Claude Code choice; unattended runs
      // still need an available backend with permitted unattended-use terms.
      const connections = await coreApi.listAiConnections().catch(rethrowCoreApi);
      const routing = routeWorkOrderBackends({
        backends, connections, risk: governingRisk, dataClassification, supervised: input.supervised, preferredBackendKey: input.preferredBackendKey ?? null,
        httpPlanningKeysConfigured: Object.entries(deps.httpPlanningKeys ?? {}).filter(([, key]) => Boolean(key?.trim())).map(([backend]) => backend),
      });
      assertRoutedBackendIsolation(routing, deps);
      // Workflow budget (ADR-0030): the ledger must be able to enforce the Work Order budget on every routed backend.
      const runBudgets = runBudgetsFromWorkOrder(workOrder.budget);
      const limits = workflowLimits(runBudgets);
      assertBudgetEnforceable(limits, routing);
      // The worktree compiles instructions from the local registry: it must be the one core-api imported (ADR-0030).
      const localRegistryDigest = standardsRegistryDigest(deps.registryRoot);
      if (localRegistryDigest !== registry.digest) {
        throw permanent(
          `The worker's standards registry (${localRegistryDigest}) is not the snapshot core-api imported (${registry.digest}); run bin/rails aeos:standards:import or update the worker checkout.`,
          'StandardsLockMismatch',
        );
      }
      const contextLimits = suppliedContextBudget(routing, input.claude?.model ?? null);
      const orchestration = selectOrchestrationStrategy({
        requested: input.orchestrationStrategy ?? null,
        risk: governingRisk,
        acceptanceCriteria: workOrder.acceptance_criteria.length,
      });
      // Before any run is registered or the Work Order moves.
      const commandIsolation = await commandIsolationFor(deps.isolation ?? DEFAULT_COMMAND_ISOLATION, input);

      const baseRevision = input.baseRevision ?? headRevision(input.repoDir);
      const requirements = workOrder.requirements.map(statementOf);
      const acceptanceCriteria = workOrder.acceptance_criteria.map(statementOf);
      const requiredCapabilities = workOrder.required_capabilities ?? [];
      // ADR-0032: the requester's answers to earlier analyst questions, supplied as quoted requester data.
      const clarifications = answeredClarifications(await coreApi.listClarifications(workOrder.key).catch(rethrowCoreApi));

      // Memory policy (ADR-0019): lessons are read only when the run may receive experience.
      const experienceArm = input.experienceArm ?? null;
      const mayUseMemory =
        input.skipExperience !== true && experienceArm !== 'baseline' && !(input.dataOrigin === 'research' && experienceArm !== 'with_experience');
      // Lesson details (every immutable version document), fetched once per lesson.
      const details = new Map<string, LessonDetailRecord | null>();
      const versionDocument = async (id: string, version: number): Promise<LessonVersionDocument | undefined> => {
        if (!details.has(id)) details.set(id, await coreApi.findLesson(id).catch(rethrowCoreApi));
        return details.get(id)?.versions.find((v) => v.version === version)?.document;
      };
      const policyInput: MemoryPolicyInput = {
        skipExperience: input.skipExperience === true,
        experienceArm,
        dataOrigin: input.dataOrigin,
        dataClassification,
        enterpriseId: enterprise.id,
        companyId: company.id,
        companyKey: company.key,
        task: {
          title: workOrder.title,
          description: workOrder.description,
          requirements: requirements.map((r) => r.statement),
          acceptanceCriteria: acceptanceCriteria.map((a) => a.statement),
          risk: governingRisk,
          repositoryRef: input.repositoryRef,
          capabilities: requiredCapabilities,
        },
        lessons: null,
      };
      let lessons: LessonRecord[] | null = null;
      let documents: Map<string, LessonVersionDocument> | null = null;
      if (mayUseMemory) {
        // Only lessons this Work Order may receive (ADR-0040); screened again below.
        lessons = await coreApi.listLessons(workOrder.key).catch(rethrowCoreApi);
        // Pins use the served version and digest; the supplied content is that version's verbatim document.
        documents = new Map();
        for (const { lesson } of screenLessons({ ...policyInput, lessons }).eligible) {
          const document = await versionDocument(lesson.id, lesson.version);
          if (document) documents.set(lesson.id, document);
        }
      }
      const memory = decideMemory({ ...policyInput, lessons, documents });

      const workOrderContext: WorkOrderContextInput = {
        id: workOrder.id,
        title: workOrder.title,
        objective: input.problemStatement ?? workOrder.description ?? workOrder.title,
        requirements: requirements.map((r) => ({ id: r.id, text: r.statement })),
        acceptanceCriteria: acceptanceCriteria.map((a) => ({ id: a.id, text: a.statement })),
        constraints: input.constraints ?? [],
        ...(clarifications.length > 0 ? { clarifications } : {}),
        sourceRef: `core-api:work_orders/${workOrder.key}`,
      };

      let packet: ContextPacket;
      try {
        packet = assembleContextPacket({
          dataOrigin: input.dataOrigin,
          scope: {
            enterprise_id: enterprise.id,
            company_id: company.id,
            company_key: company.key,
            work_order_id: workOrder.id,
            execution_id: input.engineerRunId,
          },
          taskProfile: { task_type: 'implementation', risk_level: governingRisk, complexity: 'standard', role: identityOf(engineer).roleKey },
          standards: { registryRoot: deps.registryRoot, lockDigest: registry.digest },
          workOrder: workOrderContext,
          repoDir: input.repoDir,
          memoryMode: memory.memoryMode,
          ...(memory.memoryMode === 'none' ? { memorySkipReason: memory.reason } : {}),
          experienceCandidates: memory.candidates,
          // Sized for the tightest routed role and model (ADR-0030); mandatory layers that do not fit fail closed (ADR-0013 §4).
          budget: { ...contextLimits.packet, onProtectedOverflow: 'fail' },
        });
      } catch (error) {
        if (error instanceof ContextAssemblyError) {
          throw permanent(`The context packet does not fit the routed models' context budget: ${error.message}`, 'ContextBudgetExceeded');
        }
        throw error;
      }

      // Rework and re-runs (ADR-0033, C-9.6-01): the newest episode of an earlier attempt on this Work Order becomes
      // one compact checkpoint (recorded facts and digests, never a transcript) through the existing compaction.
      const priorEpisodes = await coreApi.listWorkOrderEpisodes(workOrder.id).catch(rethrowCoreApi);
      const prior = priorAttemptEpisode(priorEpisodes, { workOrderId: workOrder.id, companyId: company.id, dataOrigin: input.dataOrigin, engineerRunId: input.engineerRunId });
      if (prior) {
        const checkpoint = priorAttemptCheckpoint(prior);
        const compacted = compactContextPacket(packet, {
          checkpointId: derivedUuid(`${input.engineerRunId}:checkpoint:${prior.id}`),
          compactedAt: packet.assembled_at,
          packetId: packet.id,
          summary: checkpoint.summary,
          preservedEvidenceRefs: checkpoint.preservedEvidenceRefs,
        });
        const packetTokens = compacted.items.reduce((sum, item) => sum + (item.token_count ?? 0), 0);
        if (packetTokens <= contextLimits.packet.maxInputTokens) packet = compacted;
        else warn('Prior-attempt checkpoint not supplied: it does not fit the context budget', { workOrderKey: workOrder.key, episodeId: prior.id });
      }

      const engineerRun = await ensureRun(input.engineerRunId, {
        id: input.engineerRunId,
        work_order_key: workOrder.key,
        agent_handle: engineer.handle,
        backend_key: routing.engineer.key,
        governing_risk: governingRisk,
        standards_lock_digest: registry.digest,
        context_packet: packet,
      });
      for (const [runId, agent] of [
        [input.businessAnalystRunId, ba],
        [input.architectRunId, architect],
      ] as const) {
        await ensureRun(runId, {
          id: runId,
          work_order_key: workOrder.key,
          agent_handle: agent.handle,
          backend_key: routing.planning.key,
          governing_risk: governingRisk,
          standards_lock_digest: registry.digest,
          context_packet: packet,
        });
      }
      await ensureRun(input.qaRunId, {
        id: input.qaRunId,
        work_order_key: workOrder.key,
        agent_handle: qa.handle,
        backend_key: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR.key,
        governing_risk: governingRisk,
        standards_lock_digest: registry.digest,
      });

      const workflowRef = `workflow software-work-order-${input.engineerRunId}`;
      if (workOrder.state === 'approved') {
        await coreApi.transitionWorkOrder(workOrder.key, 'enqueue', `Queued for execution by ${workflowRef}.`).catch(rethrowCoreApi);
      }
      if (workOrder.state === 'approved' || workOrder.state === 'queued') {
        await coreApi.transitionWorkOrder(workOrder.key, 'start', `Execution started by ${workflowRef}.`).catch(rethrowCoreApi);
      }

      const storedPacket = (engineerRun.contextPacket ?? packet) as ContextPacket;
      const storedDigest = digestOf(storedPacket);
      if (engineerRun.contextPacketDigest && engineerRun.contextPacketDigest !== storedDigest) {
        throw permanent(`Context packet of run ${input.engineerRunId} does not match the digest core-api recorded`, 'ContextSupplyInvalid');
      }
      // Pair the registered packet with the exact content of its items (verified digest by digest). Experience
      // content is the served version document of each pinned lesson version (append-only, so a retry after a
      // revision still finds the version the stored packet pinned).
      const experience: Array<{ id: string; version: number; content: Record<string, unknown> }> = [];
      for (const ref of storedPacket.experience_decision.selected_refs) {
        if (ref.kind !== 'lesson') continue;
        const document = await versionDocument(ref.id, ref.version);
        if (document) experience.push({ id: ref.id, version: ref.version, content: document });
      }
      // The checkpoint content is rebuilt from the same (append-only) episode and checked against the stored digest.
      const checkpointRecord = storedPacket.compaction ? priorEpisodes.find((record) => record.id === checkpointEpisodeId(storedPacket)) : undefined;
      const checkpoint = checkpointRecord ? checkpointContent(storedPacket, priorAttemptCheckpoint(checkpointRecord).summary) : null;
      let contextSupply;
      try {
        contextSupply = buildContextSupply({
          packet: storedPacket,
          registryRoot: deps.registryRoot,
          workOrder: workOrderContext,
          experience,
          checkpoint,
        });
      } catch (error) {
        if (error instanceof ContextAssemblyError) {
          throw permanent(`The registered context packet cannot be supplied: ${error.message}`, 'ContextSupplyInvalid');
        }
        throw error;
      }
      return {
        enterpriseId: enterprise.id,
        company: { id: company.id, key: company.key },
        workOrder: {
          id: workOrder.id, key: workOrder.key, title: workOrder.title, description: workOrder.description, requirements, acceptanceCriteria, requiredCapabilities,
          ...(clarifications.length > 0 ? { clarifications } : {}),
        },
        governingRisk,
        dataClassification,
        standardsLockDigest: engineerRun.standardsLockDigest,
        baseRevision,
        contextPacketRef: { id: storedPacket.id, digest: storedDigest },
        agents: { businessAnalyst: identityOf(ba), architect: identityOf(architect), engineer: identityOf(engineer), qa: identityOf(qa) },
        engineerBackend: routing.engineer,
        planningBackend: routing.planning,
        engineerRunId: input.engineerRunId,
        qaRunId: input.qaRunId,
        businessAnalystRunId: input.businessAnalystRunId,
        architectRunId: input.architectRunId,
        repositoryRef: input.repositoryRef,
        dataOrigin: input.dataOrigin,
        commandIsolation,
        budgets: runBudgets,
        contextSupply,
        memory: { mode: storedPacket.experience_decision.memory_mode, reason: storedPacket.experience_decision.skip_reason ?? memory.reason },
        workflowBudget: openWorkflowLedger(workflowRef, limits),
        wallClockMinutes: runBudgets.max_wall_clock_minutes ?? DEFAULT_WORKFLOW_WALL_CLOCK_MINUTES,
        contextLimits,
        orchestration,
      };
    },

    /**
     * Runs BA → Architect → Engineer → before/after regression check → Independent
     * QA on the local repository. Not retried: an agent session is not idempotent.
     */
    async executeVerticalSlice(input: SoftwareWorkOrderInput, prepared: PreparedWorkOrder, control?: SliceControl): Promise<SliceOutcome> {
      const context = Context.current();
      const engineerKey = prepared.engineerBackend.key;
      const planningBackend = prepared.planningBackend;
      const planningKey = planningBackend?.key ?? CLAUDE_CODE_BACKEND_KEY;
      // ADR-0040: the classification every model call of this run was routed with (a workflow prepared before ADR-0040 routed as internal).
      const dataClassification = prepared.dataClassification ?? 'internal';
      // Workflow budget (ADR-0030): one ledger for every model call, carried in Temporal history.
      const limits = workflowLimits(prepared.budgets);
      const ledger = prepared.workflowBudget
        ? WorkflowBudgetLedger.restore(prepared.workflowBudget)
        : WorkflowBudgetLedger.open({ workflowRef: `workflow software-work-order-${prepared.engineerRunId}`, tokenLimit: limits.token_limit, costLimit: limits.cost_limit, currency: limits.currency });
      // Planning calls completed so far (set once the planning agents exist).
      let completedCalls: () => PlanningCallRecord[] = () => [];
      const partial = (): SlicePartial => ({ kind: 'aeos.slice-partial/v1', planningCalls: completedCalls(), budgetLedger: ledger.snapshot() });

      // The slice spends model budget and changes a workspace: an attempt after the first never repeats it.
      // It reports what the previous attempt recorded in its heartbeats so the workflow can record that spend.
      if (context.info.attempt > 1) {
        const recovered = (context.info.heartbeatDetails as { partial?: SlicePartial } | undefined)?.partial;
        throw ApplicationFailure.nonRetryable(
          'The vertical slice is never retried: a previous attempt may already have spent budget or changed the workspace.',
          'SliceNotRetryable',
          recovered ?? partial(),
        );
      }

      // Whole-workflow wall clock (ADR-0030): the engineer run and QA end at the deadline; any call still running is aborted shortly after.
      const deadlineAt = control?.deadlineAt ?? Date.now() + (prepared.wallClockMinutes ?? DEFAULT_WORKFLOW_WALL_CLOCK_MINUTES) * 60_000;
      const deadlineController = new AbortController();
      const deadlineTimer = setTimeout(
        () => deadlineController.abort(new Error('Workflow wall clock exceeded')),
        Math.max(0, deadlineAt + DEADLINE_ABORT_GRACE_MS - Date.now()),
      );
      const signal = AbortSignal.any([context.cancellationSignal, deadlineController.signal]);

      let phase = 'starting';
      const beat = () => context.heartbeat({ phase, partial: partial() });
      const heartbeat = setInterval(beat, deps.activityHeartbeatMs ?? HEARTBEAT_MS);
      beat();
      // Liveness for core-api, so the Living World shows these runs live until heartbeats stop.
      const runHeartbeat = startRunHeartbeat({
        coreApi,
        runIds: [prepared.businessAnalystRunId, prepared.architectRunId, prepared.engineerRunId, prepared.qaRunId],
        ...(deps.runHeartbeatMs ? { intervalMs: deps.runHeartbeatMs } : {}),
        log: (message) => context.log.warn(message),
      });
      const stopTimers = () => {
        clearInterval(heartbeat);
        clearTimeout(deadlineTimer);
        runHeartbeat.stop();
      };

      // Validate the packet digest, scope and every supplied content digest before any model sees it.
      let suppliedContext: SuppliedModelContext;
      let descriptor: ExecutionBackend | undefined;
      let registeredLockDigest: string;
      // Lesson eligibility is rechecked at slice start and again before every model call (ADR-0031).
      let disclosureCheck: ReturnType<typeof createLessonDisclosureCheck>;
      try {
        suppliedContext = suppliedContextFor(prepared);
        const backends = await coreApi.listExecutionBackends().catch(rethrowCoreApi);
        descriptor = backends.find((b) => b.key === engineerKey)?.descriptor as ExecutionBackend | undefined;
        if (!descriptor) throw permanent(`Execution backend "${engineerKey}" disappeared`, 'BackendNotRegistered');
        // ADR-0030: the instructions compiled into the worktree come from the registry core-api registered for this run.
        const engineerRecord = await coreApi.findAgentRun(prepared.engineerRunId).catch(rethrowCoreApi);
        if (!engineerRecord) throw permanent(`Engineer run ${prepared.engineerRunId} is not registered in core-api`, 'RunConflict');
        registeredLockDigest = engineerRecord.standards_lock_digest;
        const localDigest = standardsRegistryDigest(deps.registryRoot);
        if (registeredLockDigest !== localDigest || registeredLockDigest !== prepared.standardsLockDigest) {
          throw permanent(
            `The standards lock registered for run ${prepared.engineerRunId} (${registeredLockDigest}) does not match the worker's registry (${localDigest}); no instructions are compiled from a different registry.`,
            'StandardsLockMismatch',
          );
        }
        disclosureCheck = createLessonDisclosureCheck({
          coreApi,
          pins: suppliedContext.experience_refs,
          scope: { companyId: prepared.company.id, dataOrigin: prepared.dataOrigin, workOrderKey: prepared.workOrder.key, dataClassification },
        });
        await disclosureCheck('slice_start');
      } catch (error) {
        stopTimers();
        throw error;
      }

      // An explicit model request names a Claude model; other backends use their connection's default.
      const model = modelForBackend(planningBackend ?? { key: planningKey, model: null }, input.claude?.model) ?? undefined;
      const engineerModel = modelForBackend(prepared.engineerBackend as { key: string; model: string | null }, input.claude?.model) ?? undefined;
      const runnerDeps = { claude: deps.claude, ...(deps.codex ? { codex: deps.codex } : {}), ...(deps.gemini ? { gemini: deps.gemini } : {}), ...(deps.spawnFn ? { spawnFn: deps.spawnFn } : {}) };
      const callOptions: ClaudeStructuredCallOptions = {
        cwd: input.repoDir,
        binary: deps.claude.binary,
        env: deps.claude.env,
        bare: deps.claude.bare,
        maxTurns: PLANNING_MAX_TURNS,
        timeoutMs: PLANNING_TIMEOUT_MS,
        signal,
        ...(model ? { model } : {}),
        ...(deps.spawnFn ? { spawnFn: deps.spawnFn } : {}),
      };
      const httpPlanning = isHttpPlanningBackend(planningKey);
      const planningCaller: StructuredCaller = httpPlanning
        ? createHttpPlanningCaller({
            backendKey: planningKey,
            apiKey: deps.httpPlanningKeys?.[planningKey],
            timeoutMs: PLANNING_TIMEOUT_MS,
            authorize: async () => {
              const planned = prepared.planningBackend;
              if (!input.supervised || input.preferredBackendKey !== planningKey ||
                  input.dataOrigin !== 'production' || prepared.dataOrigin !== 'production' || !planned?.connectionKey) {
                throw permanent('HTTP planning was not explicitly routed and supervised.', 'PlanningBackendUnavailable');
              }
              const [workOrder, backends, connections] = await Promise.all([
                coreApi.getWorkOrder(prepared.workOrder.key),
                coreApi.listExecutionBackends(),
                coreApi.listAiConnections(),
              ]).catch(rethrowCoreApi);
              if (workOrder.id !== prepared.workOrder.id || workOrder.state !== 'running' || workOrder.risk_classification !== prepared.governingRisk ||
                  workOrder.data_classification !== dataClassification) {
                throw permanent('The Work Order is no longer authorized for the prepared HTTP planning route.', 'PlanningBackendUnavailable');
              }
              assertHttpPlanningBudget(workOrder.budget);
              const routed = routeHttpPlanning({ backends, connections, risk: prepared.governingRisk, dataClassification }, planningKey, planned.connectionKey);
              if (routed.model !== planned.model) throw permanent('The HTTP planning connection model changed after preparation.', 'PlanningBackendUnavailable');
              return routed;
            },
            ...(deps.planningFetchFn ? { fetchFn: deps.planningFetchFn } : {}),
          })
        : planningKey !== CLAUDE_CODE_BACKEND_KEY
          ? structuredCallerFor(planningKey, runnerDeps, { ...(model ? { model } : {}), maxTurns: PLANNING_MAX_TURNS, timeoutMs: PLANNING_TIMEOUT_MS, signal })
          : (prompt, schema, o) => runClaudeStructured(prompt, schema, { ...callOptions, cwd: o.cwd, ...(o.signal ? { signal: o.signal } : {}), ...(o.maxBudgetUsd !== undefined ? { maxBudgetUsd: o.maxBudgetUsd } : {}) });
      // Every model call reserves from the ledger first and is reconciled with its reported usage (ADR-0030).
      const planningCost = costSourceFor(planningBackend ?? { key: planningKey, connectionKey: null });
      const meterPlanning = (stage: 'business_analyst' | 'solution_architect', executionId: string) =>
        meterStructuredCaller(traceStructuredCaller(planningCaller, { stage, backend: planningKey }), {
          ledger, stage, executionId, cost: planningCost, isPreflightRefusal,
          maxOutputTokens: httpPlanning ? HTTP_PLANNING_MAX_OUTPUT_TOKENS : ROLE_CONTEXT_BUDGETS[stage].outputReserveTokens,
          bounded: httpPlanning,
          // The HTTP planning call writes an explicit prompt cache (ADR-0033): its input may be billed at the write rate.
          ...(httpPlanning ? { promptCaching: true } : {}),
          // One HTTP request settles promptly on abort and knows whether it was sent (QA3-B1).
          chargeOnAbort: !httpPlanning,
        });
      const baMeter = meterPlanning('business_analyst', prepared.businessAnalystRunId);
      const architectMeter = meterPlanning('solution_architect', prepared.architectRunId);
      const brief = prepared.workOrder;
      const ba = new ClaudeBusinessAnalyst(prepared.agents.businessAnalyst, brief, callOptions, {
        modelContext: suppliedContext, caller: baMeter.caller, beforeModelCall: disclosureCheck,
      });
      // ADR-0030: the compact strategy replaces only the architect call; every gate runs as in full.
      const architect = prepared.orchestration?.ran === 'compact'
        ? new DeterministicPlanArchitect(prepared.agents.architect, input.verificationCommands)
        : new ClaudeSolutionArchitect(prepared.agents.architect, input.verificationCommands, callOptions, {
          modelContext: suppliedContext, caller: architectMeter.caller, beforeModelCall: disclosureCheck,
        });
      const architectCalls = () => (architect instanceof ClaudeSolutionArchitect ? architect.calls : []);
      const isolationConfig = deps.isolation ?? DEFAULT_COMMAND_ISOLATION;
      let commandSandbox: CommandSandbox;
      try {
        commandSandbox = createCommandSandbox(
          isolationConfig,
          input,
          prepared.commandIsolation ?? (await commandIsolationFor(isolationConfig, input)),
        );
      } catch (error) {
        stopTimers();
        throw error;
      }
      const engineerCost = costSourceFor(prepared.engineerBackend as Parameters<typeof costSourceFor>[0]);
      let predictionMeter: ReturnType<typeof meterStructuredCaller> | null = null;
      // Read-only prediction inside the engineer's worktree, before any change, on the engineer's backend (same context).
      // The routed adapter keeps ADR-0021's session boundary (Claude native Bash sandbox, Codex OS sandbox, Gemini without shell).
      const routedAdapter = engineerAdapterFor(engineerKey, descriptor, runnerDeps, {
        ...(engineerModel ? { model: engineerModel } : {}),
        maxTurns: input.claude?.maxTurns ?? DEFAULT_MAX_TURNS,
        prediction: { ...(engineerModel ? { model: engineerModel } : {}), maxTurns: PLANNING_MAX_TURNS, timeoutMs: PLANNING_TIMEOUT_MS },
        modelContext: suppliedContext,
        onPredicting: () => {
          phase = 'impact_prediction';
        },
        wrapPredictionCaller: (caller) => {
          predictionMeter = meterStructuredCaller(traceStructuredCaller(caller, { stage: 'impact_prediction', backend: engineerKey }), {
            ledger, stage: 'impact_prediction', executionId: prepared.engineerRunId, cost: engineerCost, isPreflightRefusal,
            maxOutputTokens: ROLE_CONTEXT_BUDGETS.impact_prediction.outputReserveTokens, bounded: false,
          });
          return predictionMeter.caller;
        },
      });
      // The lesson recheck (ADR-0031) runs outside the budget meter, so a refused disclosure reserves nothing.
      const engineerAdapter = withDisclosureCheck(new MeteredSessionAdapter(traceSessionAdapter(routedAdapter, engineerKey), {
        ledger,
        executionId: prepared.engineerRunId,
        cost: engineerCost,
        inputTokens: estimateTokenCount(suppliedContext.text) + 2_000,
        outputReserveTokens: ROLE_CONTEXT_BUDGETS.engineer_session.outputReserveTokens,
        predictionUsage: () => (predictionMeter as ReturnType<typeof meterStructuredCaller> | null)?.lastUsage() ?? null,
      }), disclosureCheck);
      const engineerRole = prepared.contextLimits?.roles.find((role) => role.role === 'engineer_session');
      const engineerCodeBudget = engineerRole ? codeContextBudget(engineerRole.suppliedContextTokens, estimateTokenCount(suppliedContext.text)) : null;
      // Skill evaluators on the real outputs (ADR-0030): advisory evidence recorded with each run.
      const evaluateSkills = loadSkillOutputEvaluator(deps.registryRoot);
      // Each BA output is evaluated once (heartbeats rebuild the call records every interval).
      const baEvaluations = new Map<unknown, SkillEvaluationRecord[]>();
      const evaluateBa = (output: unknown) => {
        if (!baEvaluations.has(output)) baEvaluations.set(output, safeEvaluate(evaluateSkills, 'requirements_analysis', redactSecrets(output)));
        return baEvaluations.get(output) as SkillEvaluationRecord[];
      };
      const record = (stage: PlanningCallRecord['stage'], handle: string) => (c: (typeof ba.calls)[number] | ReturnType<typeof architectCalls>[number], index: number): PlanningCallRecord => {
        const entry = ledger.entry(`${stage}:${stage === 'business_analyst' ? prepared.businessAnalystRunId : prepared.architectRunId}:${index + 1}`);
        return {
          stage,
          handle,
          resolvedModel: c.resolvedModel,
          requestedModel: c.requestedModel,
          usage: c.usage,
          startedAt: c.startedAt,
          endedAt: c.endedAt,
          durationMs: c.durationMs,
          costCap: entry?.cost_cap ?? null,
          ...(stage === 'business_analyst' ? { skillEvaluations: evaluateBa(c.output) } : {}),
        };
      };
      const planningCalls = (): PlanningCallRecord[] => [
        ...ba.calls.map(record('business_analyst', ba.identity.handle)),
        ...architectCalls().map(record('solution_architect', architect.identity.handle)),
      ];
      completedCalls = planningCalls;
      // Run metrics (ADR-0038), recorded once when the slice ends; telemetry never fails the slice.
      const sliceEnd: Pick<SliceMetricsInput, 'engineer' | 'qa'> = {};
      const recordMetrics = () => {
        try {
          recordSliceMetrics({ planningBackend: planningKey, engineerBackend: engineerKey, planningCalls: planningCalls(), ledger: ledger.snapshot(), ...sliceEnd });
        } catch (error) {
          warn('Run metrics not recorded', { error: error instanceof Error ? error.name : 'unknown' });
        }
      };

      try {
        const result = await runSoftwareCompanyVerticalSlice({
          scope: {
            enterpriseId: prepared.enterpriseId,
            companyId: prepared.company.id,
            companyKey: prepared.company.key,
            projectKey: prepared.workOrder.key.toLowerCase(),
            workOrderId: prepared.workOrder.id,
            repositoryRef: input.repositoryRef,
            repoDir: input.repoDir,
            baseRevision: prepared.baseRevision,
          },
          dataOrigin: input.dataOrigin,
          governingRisk: prepared.governingRisk,
          // ADR-0040: the episode takes the Work Order's classification (confidential and restricted never cross companies).
          access: { classification: dataClassification, visibility: 'company', shareable_across_companies: false },
          problemStatement: input.problemStatement ?? prepared.workOrder.description ?? prepared.workOrder.title,
          constraints: input.constraints ?? [],
          standardsLockDigest: registeredLockDigest,
          contextPacketRef: prepared.contextPacketRef,
          businessAnalyst: ba,
          solutionArchitect: architect,
          engineer: { identity: prepared.agents.engineer, adapter: engineerAdapter },
          receiptStore: new CoreApiReceiptStore(coreApi, prepared.engineerRunId),
          qa: { identity: prepared.agents.qa },
          commandSandbox,
          ...(prepared.budgets ? { budgets: prepared.budgets } : {}),
          // ADR-0030: the standards lock and AGENTS.md compiled from the registered registry, matching the packet.
          worktreeOptions: {
            ...(deps.worktreeParentDir ? { worktreeParentDir: deps.worktreeParentDir } : {}),
            pinStandards: {
              registryRoot: deps.registryRoot,
              role: prepared.contextSupply.packet.task_profile.role,
              riskLevel: prepared.governingRisk,
              taskTypes: [prepared.contextSupply.packet.task_profile.task_type],
              expectedRegistryDigest: registeredLockDigest,
              expectedSelection: packetSelection(prepared.contextSupply.packet),
            },
          },
          signal,
          deadlineAt,
          skillEvaluator: (subject, output) => safeEvaluate(evaluateSkills, subject, output),
          workflowBudget: () => ledger.record(),
          engineerLimitOverrides: [
            runtimeLimit('max_retries', String(limits.max_retries), 'aeos workflow worker: the engineer session runs once per workflow (Temporal maximumAttempts 1; no model call is retried)'),
          ],
          onEvent: (event) => {
            phase = event.type;
          },
          engineerExecutionId: prepared.engineerRunId,
          qaExecutionId: prepared.qaRunId,
          suppliedContext,
          // ADR-0033: code the plan and the sealed prediction name, within the engineer role's share of the routed
          // model's window left after the verified block (which is never shortened for code).
          ...(engineerCodeBudget ? { codeContext: { budget: engineerCodeBudget } } : {}),
        });
        const analyst = analystOutputWithQuestions(ba.calls.at(-1)?.output);
        sliceEnd.engineer = { status: result.engineerRun.result.status, metadata: result.engineerRun.metadata };
        sliceEnd.qa = { status: 'completed', metadata: result.qaMetadata };
        return {
          kind: 'completed',
          ...(analyst ? { analyst } : {}),
          suppliedContext,
          engineer: { status: result.engineerRun.result.status, metadata: result.engineerRun.metadata, result: result.engineerRun.result },
          qaMetadata: result.qaMetadata,
          verdict: result.verificationReport.verdict,
          regressionsDetected: result.regressionReport.regressionsDetected,
          episode: result.episode,
          planningCalls: planningCalls(),
          budgetLedger: ledger.snapshot(),
        };
      } catch (error) {
        // ADR-0032: the analyst asked a blocking question; nothing after it ran or was charged.
        if (error instanceof ClarificationRequiredError) {
          return {
            kind: 'clarification_required',
            suppliedContext,
            planningCalls: planningCalls(),
            budgetLedger: ledger.snapshot(),
            analyst: { requirementsAnalysis: error.requirementsAnalysis, digest: error.requirementsDigest },
            questions: error.questions,
          };
        }
        if (error instanceof PipelineStageError && error.engineerRun) {
          const run = error.engineerRun;
          const recorded = error.unsuccessfulEpisode;
          const analyst = analystOutputWithQuestions(ba.calls.at(-1)?.output);
          sliceEnd.engineer = { status: run.result.status, metadata: run.metadata };
          return {
            kind: 'engineer_unsuccessful',
            ...(analyst ? { analyst } : {}),
            suppliedContext,
            engineer: { status: run.result.status, metadata: run.metadata, result: run.result },
            message: error.message,
            planningCalls: planningCalls(),
            episode: recorded?.episode ?? null,
            episodeProblems: recorded ? recorded.problems : ['The pipeline sealed no episode for this run.'],
            budgetLedger: ledger.snapshot(),
          };
        }
        const message = error instanceof Error ? error.message : String(error);
        if (context.cancellationSignal.aborted) {
          // Reported as a cancellation, with what was spent, so the workflow records accurate runs (ADR-0030).
          throw new CancelledFailure(`Vertical slice cancelled: ${redactSecrets(message).slice(0, 500)}`, [partial()]);
        }
        if (error instanceof BudgetExhaustedError) throw sliceFailure(error.message, 'BudgetExhausted', partial());
        if (deadlineController.signal.aborted) {
          throw sliceFailure(`The workflow's wall clock (${prepared.wallClockMinutes ?? DEFAULT_WORKFLOW_WALL_CLOCK_MINUTES} minutes) ended before the vertical slice: ${message}`, 'WorkflowWallClockExceeded', partial());
        }
        if (error instanceof ApplicationFailure) throw sliceFailure(error.message, error.type ?? 'VerticalSliceError', partial());
        const type = error instanceof ModelCallError ? error.code : error instanceof Error ? error.name : 'VerticalSliceError';
        throw sliceFailure(message, type, partial());
      } finally {
        stopTimers();
        recordMetrics();
      }
    },

    /** Reports the real outcome to core-api: run completions and the experience episode. */
    async recordSliceOutcome(prepared: PreparedWorkOrder, outcome: SliceOutcome): Promise<SoftwareWorkOrderResult> {
      try {
        if (outcome.kind === 'clarification_required') return await recordClarificationStop(prepared, outcome);

        // Planning calls: one agent run each, completed with real provider token usage and the workflow ledger.
        await completePlanningRuns(
          prepared,
          outcome.planningCalls,
          outcome.suppliedContext,
          outcome.budgetLedger ?? null,
          prepared.orchestration?.ran === 'compact' ? `Solution architect not called: compact orchestration strategy. ${prepared.orchestration.reason}` : undefined,
        );

        // ADR-0032: non-blocking questions are recorded for the requester; a refusal never fails the run.
        let clarification: ClarificationReport | undefined;
        if (outcome.analyst) {
          const posted = await postAnalystQuestions(coreApi, prepared, outcome.analyst);
          if (posted.refusal) warn('Analyst questions not recorded', { businessAnalystRunId: prepared.businessAnalystRunId, refusal: posted.refusal });
          const questions = outcome.analyst.requirementsAnalysis.open_questions.filter((q) => (q.answer ?? '').trim().length === 0);
          clarification = {
            status: posted.refusal ? 'refused' : 'recorded',
            questions: questions.length,
            blocking: questions.filter((q) => q.blocking).length,
            recorded: posted.recorded.map((r) => r.id),
            refusal: posted.refusal,
          };
        }

        const engineerRun = await coreApi.findAgentRun(prepared.engineerRunId);
        if (engineerRun && !TERMINAL.has(engineerRun.status)) {
          await coreApi.completeAgentRun(prepared.engineerRunId, {
            status: outcome.engineer.status,
            execution_metadata: outcome.engineer.metadata,
            result_payload: outcome.engineer.result,
            ...(outcome.engineer.result.failure ? { failure: outcome.engineer.result.failure } : {}),
          });
        }

        const qaRun = await coreApi.findAgentRun(prepared.qaRunId);
        let qaStatus: 'completed' | 'cancelled' = 'cancelled';
        let episode: SoftwareWorkOrderResult['episode'] = null;
        let episodeRecordId: string | null = null;
        let episodeNotRecordedReason: string | null = null;
        let candidates: CandidateRecordResult = { recorded: [], refused: [] };

        // Stores the episode (idempotent by episode id) and its distilled candidates as candidate lessons;
        // never verified or promoted here.
        const recordEpisodeAndCandidates = async (sealed: ExperienceEpisode) => {
          const existing = (await coreApi.listEpisodes()).find((e) => e.episode_id === sealed.id);
          const recorded = existing ?? (await coreApi.createEpisode(sealed));
          episode = { episodeId: recorded.episode_id, version: recorded.version, digest: recorded.digest ?? digestOf(sealed) };
          episodeRecordId = recorded.id;
          candidates = await recordCandidateLessons(
            coreApi,
            candidateLessonBodies({
              episode: sealed,
              episodeRecordId: recorded.id,
              episodeDigest: episode.digest,
              companyKey: prepared.company.key,
              workOrderKey: prepared.workOrder.key,
              engineerRunId: prepared.engineerRunId,
              repositoryRef: prepared.repositoryRef,
              capabilities: prepared.workOrder.requiredCapabilities,
            }),
          );
        };

        if (outcome.kind === 'completed') {
          qaStatus = 'completed';
          if (qaRun && !TERMINAL.has(qaRun.status)) {
            await coreApi.completeAgentRun(prepared.qaRunId, { status: 'completed', execution_metadata: outcome.qaMetadata });
          }
          await recordEpisodeAndCandidates(outcome.episode);
        } else {
          if (qaRun && !TERMINAL.has(qaRun.status)) {
            await coreApi.cancelAgentRun(
              prepared.qaRunId,
              `Independent QA not executed: engineer run ended ${outcome.engineer.status}.`,
            );
          }
          // Unsuccessful runs are experience too: the abandoned episode (engineer run already completed above).
          if (outcome.episode) {
            try {
              await recordEpisodeAndCandidates(outcome.episode);
            } catch (error) {
              // A refused episode must not mask the engineer's own failure; transient errors retry the activity.
              if (!(error instanceof CoreApiError && error.permanent)) throw error;
              episodeNotRecordedReason = `core-api refused the abandoned episode: ${error.message}`;
            }
          } else {
            episodeNotRecordedReason = `No episode could be sealed under the experience-episode contract: ${outcome.episodeProblems.join('; ')}`;
          }
        }
        if (episodeNotRecordedReason) warn('Experience episode not recorded', { engineerRunId: prepared.engineerRunId, reason: episodeNotRecordedReason });
        for (const refusal of candidates.refused) {
          warn('Candidate lesson refused by core-api', { key: refusal.key, status: refusal.status, problems: refusal.problems });
        }

        // After the run's outcome and episode are recorded: one outcome per lesson the engineer run pinned
        // (served version and digest). Refusals are evidence, never a workflow failure.
        const pins = outcome.engineer.metadata.harness.experience_refs
          .filter((ref) => ref.kind === 'lesson')
          .map((ref) => ({ id: ref.id, version: ref.version, digest: ref.digest }));
        const lessonOutcomes = await reportLessonOutcomes(coreApi, pins, prepared.engineerRunId, episodeRecordId);
        for (const report of lessonOutcomes.filter((r) => r.status === 'refused' || r.status === 'error')) {
          warn('Lesson outcome not recorded', { lessonId: report.lessonId, agentRunId: report.agentRunId, status: report.status, problems: report.problems });
        }

        // Real handoffs and the QA review, bound to each source run's recorded metadata digest.
        for (const report of await reportSliceInteractions(coreApi, prepared)) {
          if (report.status === 'refused') warn('Agent interaction not recorded', { ...report });
        }

        const recordedEpisode = episode as SoftwareWorkOrderResult['episode'];
        // Advisory skill evaluations (ADR-0030): surfaced to the reviewer, never a gate.
        const skillEvaluations = [
          ...outcome.planningCalls.flatMap((call) => (call.skillEvaluations ?? []).map((e) => ({ runId: call.stage === 'business_analyst' ? prepared.businessAnalystRunId : prepared.architectRunId, e }))),
          ...(outcome.engineer.metadata.skill_evaluations ?? []).map((e) => ({ runId: prepared.engineerRunId, e })),
          ...(outcome.kind === 'completed' ? (outcome.qaMetadata.skill_evaluations ?? []) : []).map((e) => ({ runId: prepared.qaRunId, e })),
        ].map(({ runId, e }) => ({ runId, skillKey: e.skill_key, subject: e.subject, verdict: e.verdict }));
        const failedSkills = [...new Set(skillEvaluations.filter((e) => e.verdict === 'fail').map((e) => e.skillKey))];
        for (const skillKey of failedSkills) warn('Advisory skill evaluation failed', { skillKey, engineerRunId: prepared.engineerRunId });
        const orchestration: OrchestrationDecision = prepared.orchestration ?? { requested: 'full', ran: 'full', reason: 'Default strategy.' };
        const orchestrationNote = orchestration.ran === 'compact' ? ' Orchestration: compact (architect call skipped by policy; prediction, regression check and independent QA ran).' : '';
        const skillNote = failedSkills.length > 0 ? ` Advisory skill evaluations failed: ${failedSkills.join(', ')} (see run metadata).` : '';
        const ledger = outcome.budgetLedger ? WorkflowBudgetLedger.restore(outcome.budgetLedger) : null;
        const budgetNote = ledger?.exhausted ? ` Budget: ${ledger.refusal ?? 'exhausted'}` : '';
        const current = await coreApi.getWorkOrder(prepared.workOrder.key);
        if (current.state === 'running') {
          if (outcome.kind === 'completed') {
            await coreApi.transitionWorkOrder(
              prepared.workOrder.key,
              'submit_for_review',
              `Independent QA verdict "${outcome.verdict}" (${outcome.regressionsDetected} regressions detected); experience episode ${recordedEpisode?.episodeId ?? 'not recorded'}. Acceptance needs an independent reviewer.${orchestrationNote}${skillNote}`.slice(0, 1000),
            );
          } else {
            await coreApi.transitionWorkOrder(
              prepared.workOrder.key,
              'fail',
              `Engineer run ${prepared.engineerRunId} ended ${outcome.engineer.status}; experience episode ${recordedEpisode?.episodeId ?? 'not recorded'}.${budgetNote}`.slice(0, 1000),
            );
          }
        }

        return {
          workOrderKey: prepared.workOrder.key,
          ...(clarification ? { clarification } : {}),
          engineerRunId: prepared.engineerRunId,
          engineerStatus: outcome.engineer.status,
          qaRunId: prepared.qaRunId,
          qaStatus,
          verdict: outcome.kind === 'completed' ? outcome.verdict : null,
          regressionsDetected: outcome.kind === 'completed' ? outcome.regressionsDetected : null,
          episode: recordedEpisode,
          failure: outcome.engineer.result.failure,
          planningCalls: outcome.planningCalls,
          suppliedContextDigest: outcome.suppliedContext.digest,
          appliedExperience: outcome.suppliedContext.experience_refs,
          candidateLessons: candidates.recorded.map((lesson) => ({ id: lesson.id, key: lesson.key, status: lesson.status })),
          refusedCandidateLessons: candidates.refused,
          lessonOutcomes,
          episodeNotRecordedReason,
          orchestration,
          budget: ledger ? { state: ledger.exhausted ? 'exhausted' : 'open', refusal: ledger.refusal, totals: ledger.snapshot().totals } : null,
          skillEvaluations,
        };
      } catch (error) {
        rethrowCoreApi(error);
      }
    },

    /** Cancels runs left active when the slice could not finish (never deletes them). */
    async abandonRuns(prepared: PreparedWorkOrder, reason: string, partial?: SlicePartial | null): Promise<void> {
      // Planning calls that completed before the slice stopped spent real tokens: record them (ADR-0030).
      if (partial && partial.planningCalls.length > 0) {
        let suppliedContext: SuppliedModelContext | null;
        try {
          suppliedContext = renderContextSupply(prepared.contextSupply);
        } catch {
          suppliedContext = null;
        }
        if (suppliedContext) await completePlanningRuns(prepared, partial.planningCalls, suppliedContext, partial.budgetLedger, reason).catch(rethrowCoreApi);
      }
      for (const id of [prepared.businessAnalystRunId, prepared.architectRunId, prepared.engineerRunId, prepared.qaRunId]) {
        const run = await coreApi.findAgentRun(id);
        if (run && !TERMINAL.has(run.status)) {
          await coreApi.cancelAgentRun(id, reason.slice(0, 500)).catch(rethrowCoreApi);
        }
      }
      const workOrder = await coreApi.getWorkOrder(prepared.workOrder.key).catch(rethrowCoreApi);
      if (workOrder.state === 'running') {
        await coreApi.transitionWorkOrder(workOrder.key, 'fail', reason.slice(0, 500)).catch(rethrowCoreApi);
      }
    },
  };
}

export type WorkerActivities = ReturnType<typeof createActivities>;
