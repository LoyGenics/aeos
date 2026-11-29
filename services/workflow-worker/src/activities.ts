import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { Context } from '@temporalio/activity';
import { ApplicationFailure } from '@temporalio/common';
import {
  assembleContextPacket,
  buildContextSupply,
  ContextAssemblyError,
  renderContextSupply,
  verifyContextSupply,
  type ContextPacket,
  type WorkOrderContextInput,
} from '@aeos/context-intelligence';
import { digestOf } from '@aeos/contracts';
import {
  buildStructuredCallMetadata,
  CLAUDE_CODE_BACKEND_KEY,
  ClaudeBusinessAnalyst,
  ClaudeSolutionArchitect,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  PipelineStageError,
  runSoftwareCompanyVerticalSlice,
  type ClaudeStructuredCallOptions,
  type CommandSandbox,
  type ExecutionBackend,
  type SuppliedModelContext,
} from '@aeos/execution';
import { DEFAULT_COMMAND_ISOLATION, type ClaudeRunnerConfig, type CliRunnerConfig, type CommandIsolationConfig } from './config.ts';
import {
  CommandIsolationUnavailableError,
  createCommandSandbox,
  resolveCommandIsolation,
  runBudgetsFromWorkOrder,
} from './executionPolicy.ts';
import { engineerAdapterFor, harnessNameFor, routeWorkOrderBackends, structuredCallerFor } from './routing.ts';
import { CoreApiReceiptStore } from './receiptStore.ts';
import { CoreApiError, type AgentDetail, type CoreApiClient, type LessonRecord, type WorkOrderDetail } from './coreApi.ts';
import { candidateLessonBodies, recordCandidateLessons } from './lessonRecorder.ts';
import { decideMemory, lessonContent } from './memoryPolicy.ts';
import { startRunHeartbeat } from './runHeartbeat.ts';
import type {
  AgentIdentityRef,
  PlanningCallRecord,
  PreparedWorkOrder,
  SliceOutcome,
  SoftwareWorkOrderInput,
  SoftwareWorkOrderResult,
} from './types.ts';

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'blocked']);
const HEARTBEAT_MS = 15_000;
const DEFAULT_MAX_TURNS = 30;
const PLANNING_MAX_TURNS = 12;
const PLANNING_TIMEOUT_MS = 15 * 60_000;

export interface ActivityDeps {
  coreApi: CoreApiClient;
  claude: ClaudeRunnerConfig;
  codex?: CliRunnerConfig;
  gemini?: CliRunnerConfig;
  registryRoot: string;
  worktreeParentDir?: string;
  /** Where agent-written commands run (ADR-0021); defaults to Docker required, no host fallback. */
  isolation?: CommandIsolationConfig;
  /** Test seam for Claude CLI process creation. */
  spawnFn?: ClaudeStructuredCallOptions['spawnFn'];
  /** Interval of run heartbeats to core-api while the slice executes (default 30 s; see runHeartbeat.ts). */
  runHeartbeatMs?: number;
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

  return {
    /**
     * Validates the request, resolves the work order, agents and backends from
     * core-api, enforces the supervision gate and registers the engineer and QA
     * runs (idempotent by run id).
     */
    async prepareSoftwareWorkOrder(input: SoftwareWorkOrderInput): Promise<PreparedWorkOrder> {
      validateInput(input);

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

      const governingRisk = workOrder.risk_classification;
      if (governingRisk === 'critical') {
        throw permanent(
          `Work order ${workOrder.key} is critical risk: this worker runs low, medium and high risk work only; critical work needs a human-led change.`,
          'RiskNotSupported',
        );
      }
      if (!registry.digest) {
        throw permanent('No standards registry snapshot is imported in core-api (run bin/rails aeos:standards:import)', 'StandardsMissing');
      }
      // Capability routing (ADR-0022) replaces the fixed Claude Code choice; unattended runs
      // still need an available backend with permitted unattended-use terms.
      const connections = await coreApi.listAiConnections().catch(rethrowCoreApi);
      const routing = routeWorkOrderBackends({
        backends, connections, risk: governingRisk, supervised: input.supervised, preferredBackendKey: input.preferredBackendKey ?? null,
      });
      // Before any run is registered or the Work Order moves.
      const commandIsolation = await commandIsolationFor(deps.isolation ?? DEFAULT_COMMAND_ISOLATION, input);

      const baseRevision = input.baseRevision ?? headRevision(input.repoDir);
      const requirements = workOrder.requirements.map(statementOf);
      const acceptanceCriteria = workOrder.acceptance_criteria.map(statementOf);
      const requiredCapabilities = workOrder.required_capabilities ?? [];

      // Memory policy (ADR-0019): lessons are read only when the run may receive experience.
      const experienceArm = input.experienceArm ?? null;
      const mayUseMemory =
        input.skipExperience !== true && experienceArm !== 'baseline' && !(input.dataOrigin === 'research' && experienceArm !== 'with_experience');
      let lessons: LessonRecord[] | null = null;
      if (mayUseMemory) lessons = await coreApi.listLessons().catch(rethrowCoreApi);
      const memory = decideMemory({
        skipExperience: input.skipExperience === true,
        experienceArm,
        dataOrigin: input.dataOrigin,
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
        lessons,
      });

      const workOrderContext: WorkOrderContextInput = {
        id: workOrder.id,
        title: workOrder.title,
        objective: input.problemStatement ?? workOrder.description ?? workOrder.title,
        requirements: requirements.map((r) => ({ id: r.id, text: r.statement })),
        acceptanceCriteria: acceptanceCriteria.map((a) => ({ id: a.id, text: a.statement })),
        constraints: input.constraints ?? [],
        sourceRef: `core-api:work_orders/${workOrder.key}`,
      };

      const packet = assembleContextPacket({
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
        budget: { modelContextWindow: 200_000, outputReserveTokens: 16_000 },
      });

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
      // Pair the registered packet with the exact content of its items (verified digest by digest).
      let contextSupply;
      try {
        contextSupply = buildContextSupply({
          packet: storedPacket,
          registryRoot: deps.registryRoot,
          workOrder: workOrderContext,
          experience: (lessons ?? []).flatMap((lesson) => {
            try {
              const content = lessonContent(lesson);
              digestOf(content);
              return [{ id: lesson.id, version: lesson.version, content }];
            } catch {
              return [];
            }
          }),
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
        workOrder: { id: workOrder.id, key: workOrder.key, title: workOrder.title, description: workOrder.description, requirements, acceptanceCriteria, requiredCapabilities },
        governingRisk,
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
        budgets: runBudgetsFromWorkOrder(workOrder.budget),
        contextSupply,
        memory: { mode: storedPacket.experience_decision.memory_mode, reason: storedPacket.experience_decision.skip_reason ?? memory.reason },
      };
    },

    /**
     * Runs BA → Architect → Engineer → before/after regression check → Independent
     * QA on the local repository. Not retried: an agent session is not idempotent.
     */
    async executeVerticalSlice(input: SoftwareWorkOrderInput, prepared: PreparedWorkOrder): Promise<SliceOutcome> {
      const context = Context.current();
      let phase = 'starting';
      const heartbeat = setInterval(() => context.heartbeat({ phase }), HEARTBEAT_MS);
      context.heartbeat({ phase });
      // Liveness for core-api, so the Living World shows these runs live until heartbeats stop.
      const runHeartbeat = startRunHeartbeat({
        coreApi,
        runIds: [prepared.businessAnalystRunId, prepared.architectRunId, prepared.engineerRunId, prepared.qaRunId],
        ...(deps.runHeartbeatMs ? { intervalMs: deps.runHeartbeatMs } : {}),
        log: (message) => context.log.warn(message),
      });

      const engineerKey = prepared.engineerBackend.key;
      const planningKey = prepared.planningBackend?.key ?? CLAUDE_CODE_BACKEND_KEY;
      // Validate the packet digest, scope and every supplied content digest before any model sees it.
      let suppliedContext: SuppliedModelContext;
      let descriptor: ExecutionBackend | undefined;
      try {
        suppliedContext = suppliedContextFor(prepared);
        const backends = await coreApi.listExecutionBackends().catch(rethrowCoreApi);
        descriptor = backends.find((b) => b.key === engineerKey)?.descriptor as ExecutionBackend | undefined;
        if (!descriptor) throw permanent(`Execution backend "${engineerKey}" disappeared`, 'BackendNotRegistered');
      } catch (error) {
        clearInterval(heartbeat);
        runHeartbeat.stop();
        throw error;
      }

      // An explicit model request names a Claude model; other backends use their connection's default.
      const modelFor = (key: string, routed: string | null | undefined) =>
        (key === CLAUDE_CODE_BACKEND_KEY ? (input.claude?.model ?? routed) : routed) ?? undefined;
      const model = modelFor(planningKey, prepared.planningBackend?.model);
      const engineerModel = modelFor(engineerKey, prepared.engineerBackend.model);
      const runnerDeps = { claude: deps.claude, ...(deps.codex ? { codex: deps.codex } : {}), ...(deps.gemini ? { gemini: deps.gemini } : {}), ...(deps.spawnFn ? { spawnFn: deps.spawnFn } : {}) };
      const planningCaller = planningKey === CLAUDE_CODE_BACKEND_KEY
        ? undefined
        : structuredCallerFor(planningKey, runnerDeps, { ...(model ? { model } : {}), maxTurns: PLANNING_MAX_TURNS, timeoutMs: PLANNING_TIMEOUT_MS, signal: context.cancellationSignal });
      const callOptions: ClaudeStructuredCallOptions = {
        cwd: input.repoDir,
        binary: deps.claude.binary,
        env: deps.claude.env,
        bare: deps.claude.bare,
        maxTurns: PLANNING_MAX_TURNS,
        timeoutMs: PLANNING_TIMEOUT_MS,
        signal: context.cancellationSignal,
        ...(model ? { model } : {}),
        ...(deps.spawnFn ? { spawnFn: deps.spawnFn } : {}),
      };
      const brief = prepared.workOrder;
      const planningOptions = { modelContext: suppliedContext, ...(planningCaller ? { caller: planningCaller } : {}) };
      const ba = new ClaudeBusinessAnalyst(prepared.agents.businessAnalyst, brief, callOptions, planningOptions);
      const architect = new ClaudeSolutionArchitect(prepared.agents.architect, input.verificationCommands, callOptions, planningOptions);
      const isolationConfig = deps.isolation ?? DEFAULT_COMMAND_ISOLATION;
      let commandSandbox: CommandSandbox;
      try {
        commandSandbox = createCommandSandbox(
          isolationConfig,
          input,
          prepared.commandIsolation ?? (await commandIsolationFor(isolationConfig, input)),
        );
      } catch (error) {
        clearInterval(heartbeat);
        runHeartbeat.stop();
        throw error;
      }
      // Read-only prediction inside the engineer's worktree, before any change, on the engineer's backend (same context).
      // The routed adapter keeps ADR-0021's session boundary (Claude native Bash sandbox, Codex OS sandbox, Gemini without shell).
      const engineerAdapter = engineerAdapterFor(engineerKey, descriptor, runnerDeps, {
        ...(engineerModel ? { model: engineerModel } : {}),
        maxTurns: input.claude?.maxTurns ?? DEFAULT_MAX_TURNS,
        prediction: { ...(engineerModel ? { model: engineerModel } : {}), maxTurns: PLANNING_MAX_TURNS, timeoutMs: PLANNING_TIMEOUT_MS },
        modelContext: suppliedContext,
        onPredicting: () => {
          phase = 'impact_prediction';
        },
      });
      const record = (stage: PlanningCallRecord['stage'], handle: string) => (c: (typeof ba.calls)[number] | (typeof architect.calls)[number]): PlanningCallRecord => ({
        stage,
        handle,
        resolvedModel: c.resolvedModel,
        requestedModel: c.requestedModel,
        usage: c.usage,
        startedAt: c.startedAt,
        endedAt: c.endedAt,
        durationMs: c.durationMs,
      });
      const planningCalls = (): PlanningCallRecord[] => [
        ...ba.calls.map(record('business_analyst', ba.identity.handle)),
        ...architect.calls.map(record('solution_architect', architect.identity.handle)),
      ];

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
          problemStatement: input.problemStatement ?? prepared.workOrder.description ?? prepared.workOrder.title,
          constraints: input.constraints ?? [],
          standardsLockDigest: prepared.standardsLockDigest,
          contextPacketRef: prepared.contextPacketRef,
          businessAnalyst: ba,
          solutionArchitect: architect,
          engineer: { identity: prepared.agents.engineer, adapter: engineerAdapter },
          receiptStore: new CoreApiReceiptStore(coreApi, prepared.engineerRunId),
          qa: { identity: prepared.agents.qa },
          commandSandbox,
          ...(prepared.budgets ? { budgets: prepared.budgets } : {}),
          ...(deps.worktreeParentDir ? { worktreeOptions: { worktreeParentDir: deps.worktreeParentDir } } : {}),
          signal: context.cancellationSignal,
          onEvent: (event) => {
            phase = event.type;
          },
          engineerExecutionId: prepared.engineerRunId,
          qaExecutionId: prepared.qaRunId,
          suppliedContext,
        });
        return {
          kind: 'completed',
          suppliedContext,
          engineer: { status: result.engineerRun.result.status, metadata: result.engineerRun.metadata, result: result.engineerRun.result },
          qaMetadata: result.qaMetadata,
          verdict: result.verificationReport.verdict,
          regressionsDetected: result.regressionReport.regressionsDetected,
          episode: result.episode,
          planningCalls: planningCalls(),
        };
      } catch (error) {
        if (error instanceof PipelineStageError && error.engineerRun) {
          const run = error.engineerRun;
          return {
            kind: 'engineer_unsuccessful',
            suppliedContext,
            engineer: { status: run.result.status, metadata: run.metadata, result: run.result },
            message: error.message,
            planningCalls: planningCalls(),
          };
        }
        if (context.cancellationSignal.aborted) throw error;
        const message = error instanceof Error ? error.message : String(error);
        throw permanent(message, error instanceof Error ? error.name : 'VerticalSliceError');
      } finally {
        clearInterval(heartbeat);
        runHeartbeat.stop();
      }
    },

    /** Reports the real outcome to core-api: run completions and the experience episode. */
    async recordSliceOutcome(prepared: PreparedWorkOrder, outcome: SliceOutcome): Promise<SoftwareWorkOrderResult> {
      try {
        // Planning calls: one agent run each, completed with real provider token usage.
        const planningKey = prepared.planningBackend?.key ?? CLAUDE_CODE_BACKEND_KEY;
        const descriptor = (await coreApi.listExecutionBackends()).find((b) => b.key === planningKey)?.descriptor;
        const harnessName = harnessNameFor(planningKey);
        for (const [stage, runId, agent] of [
          ['business_analyst', prepared.businessAnalystRunId, prepared.agents.businessAnalyst],
          ['solution_architect', prepared.architectRunId, prepared.agents.architect],
        ] as const) {
          const run = await coreApi.findAgentRun(runId);
          if (!run || TERMINAL.has(run.status)) continue;
          const call = outcome.planningCalls.find((c) => c.stage === stage);
          if (!call || !descriptor) {
            await coreApi.cancelAgentRun(runId, `Planning call for ${stage} did not produce a result.`);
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
              suppliedContext: outcome.suppliedContext,
            }),
          });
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
        let candidateLessons: SoftwareWorkOrderResult['candidateLessons'] = [];
        if (outcome.kind === 'completed') {
          qaStatus = 'completed';
          if (qaRun && !TERMINAL.has(qaRun.status)) {
            await coreApi.completeAgentRun(prepared.qaRunId, { status: 'completed', execution_metadata: outcome.qaMetadata });
          }
          const existing = (await coreApi.listEpisodes()).find((e) => e.episode_id === outcome.episode.id);
          const recorded = existing ?? (await coreApi.createEpisode(outcome.episode));
          episode = {
            episodeId: recorded.episode_id,
            version: recorded.version,
            digest: recorded.digest ?? digestOf(outcome.episode),
          };
          // Distilled candidates become candidate lessons linked to the episode; never verified or promoted here.
          const lessons = await recordCandidateLessons(
            coreApi,
            candidateLessonBodies({
              episode: outcome.episode,
              episodeRecordId: recorded.id,
              episodeDigest: episode.digest,
              companyKey: prepared.company.key,
              workOrderKey: prepared.workOrder.key,
              engineerRunId: prepared.engineerRunId,
              repositoryRef: prepared.repositoryRef,
              capabilities: prepared.workOrder.requiredCapabilities,
            }),
          );
          candidateLessons = lessons.map((lesson) => ({ id: lesson.id, key: lesson.key, status: lesson.status }));
        } else if (qaRun && !TERMINAL.has(qaRun.status)) {
          await coreApi.cancelAgentRun(
            prepared.qaRunId,
            `Independent QA not executed: engineer run ended ${outcome.engineer.status}.`,
          );
        }

        const current = await coreApi.getWorkOrder(prepared.workOrder.key);
        if (current.state === 'running') {
          if (outcome.kind === 'completed') {
            await coreApi.transitionWorkOrder(
              prepared.workOrder.key,
              'submit_for_review',
              `Independent QA verdict "${outcome.verdict}" (${outcome.regressionsDetected} regressions detected); experience episode ${episode?.episodeId ?? 'not recorded'}. Acceptance needs an independent reviewer.`,
            );
          } else {
            await coreApi.transitionWorkOrder(prepared.workOrder.key, 'fail', `Engineer run ${prepared.engineerRunId} ended ${outcome.engineer.status}.`);
          }
        }

        return {
          workOrderKey: prepared.workOrder.key,
          engineerRunId: prepared.engineerRunId,
          engineerStatus: outcome.engineer.status,
          qaRunId: prepared.qaRunId,
          qaStatus,
          verdict: outcome.kind === 'completed' ? outcome.verdict : null,
          regressionsDetected: outcome.kind === 'completed' ? outcome.regressionsDetected : null,
          episode,
          failure: outcome.engineer.result.failure,
          planningCalls: outcome.planningCalls,
          suppliedContextDigest: outcome.suppliedContext.digest,
          appliedExperience: outcome.suppliedContext.experience_refs,
          candidateLessons,
        };
      } catch (error) {
        rethrowCoreApi(error);
      }
    },

    /** Cancels runs left active when the slice could not finish (never deletes them). */
    async abandonRuns(prepared: PreparedWorkOrder, reason: string): Promise<void> {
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
