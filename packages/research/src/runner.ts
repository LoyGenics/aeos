import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_CODE_BACKEND_KEY, type ClaudeStructuredCallOptions, type CommandSandbox, type UsageItem } from '@aeos/execution';
import { corpusPools, episodeFromRun, lessonsFromRun, prepareArmContext, type ExperiencePools } from './arms.ts';
import { createSandboxRepository, taskById, type Dataset } from './dataset.ts';
import { executeTask, prepareRunContext, type EngineerFactory, type TaskExecution } from './execute.ts';
import {
  checkContextForLeakage,
  checkControlledExperienceSources,
  checkRepositoryForLeakage,
  checkStreamExperienceSources,
  type LeakageProblem,
} from './leakage.ts';
import { verifyManifestForRun, type ExperimentManifest, type ManifestCondition } from './manifest.ts';
import { evaluateOracle, type OracleEvaluation } from './oracle.ts';
import { dec, decOrNull, ratio, seededShuffle } from './stats.ts';

/**
 * AEOS-CEB experiment runner. Executes a locked manifest's task × condition
 * schedule through the software Work Order pipeline in the manifest's research
 * tenant and records one raw row per planned run. Runs that did not execute
 * (budget, leakage, harness failure) are recorded as such — never filled in.
 *
 * - Controlled Experience Evaluation: every run starts from the task's
 *   canonical start state in a fresh sandbox repository and receives the fixed
 *   experience of its arm (from the manifest's memory-source tasks only).
 * - End-to-End Evolution Evaluation: each condition continues from its own
 *   previous revision and accumulates experience from its own earlier runs
 *   (pipeline evidence only; hidden oracle results never feed experience).
 */

export type EvidenceClass = 'executed_live' | 'test_fixture';
export type RunStatus = 'completed' | 'engineer_unsuccessful' | 'harness_error' | 'not_run';
export type StopReason = 'completed' | 'budget_exhausted' | 'token_budget_exhausted' | 'wall_clock_exhausted' | 'leakage_detected' | 'harness_error';

export interface RunRecord {
  run_id: string;
  sequence: number;
  task_id: string;
  condition: string;
  arm: ManifestCondition['arm'];
  seed: number;
  repetition: number;
  unit_id: string;
  held_out: boolean;
  transfer: boolean;
  status: RunStatus;
  failure: string | null;
  start_revision: string | null;
  head_revision: string | null;
  oracle: {
    evaluated: boolean;
    passed: boolean | null;
    regressions: number | null;
    checks: Array<{ id: string; kind: 'target' | 'consequence' | 'retention'; passed_at_start: boolean | null; passed: boolean; exit_code: number; output_digest: string }>;
  };
  pipeline: {
    engineer_status: string | null;
    qa_verdict: 'accepted' | 'rework_required' | 'rejected' | null;
    regressions_detected: number | null;
    changed_files: string[];
    tool_calls: number | null;
  };
  prediction: { made: boolean; file_targets: number; file_precision: string | null; file_recall: string | null; consequence_recall: string | null };
  experience: {
    memory_mode: 'none' | 'episodic' | 'experience_graph' | 'consequence_aware' | 'other';
    skip_reason: string | null;
    refs: Array<{ kind: 'episode' | 'lesson'; id: string; version: number; digest: string }>;
    source_task_ids: string[];
    supplied_context_digest: string | null;
    experience_tokens_estimated: number | null;
  };
  usage: Array<{ kind: string; amount: string | null; unit: string; measurement: 'actual' | 'estimated' | 'allocated_subscription' | 'unknown'; phase: string }>;
  wall_clock_seconds: string | null;
  evaluation_seconds: string | null;
  episode_digest: string | null;
  engineer_model_resolved: string | null;
  started_at: string | null;
  ended_at: string | null;
}

export interface RunSummary {
  runs_planned: number;
  runs_executed: number;
  runs_not_run: number;
  runs_harness_error: number;
  stop_reason: StopReason;
  stop_detail: string | null;
}

export interface ExperimentExecution {
  manifest: ExperimentManifest;
  evidenceClass: EvidenceClass;
  records: RunRecord[];
  summary: RunSummary;
  modelsResolved: string[];
}

export interface RunnerProgress {
  sequence: number;
  total: number;
  taskId: string;
  condition: string;
  phase: 'started' | 'finished' | 'skipped';
  status?: RunStatus;
  oraclePassed?: boolean | null;
}

export interface RunExperimentOptions {
  manifest: ExperimentManifest;
  dataset: Dataset;
  engineerFactory: EngineerFactory;
  commandSandbox: CommandSandbox;
  registryRoot: string;
  registryDigest: string;
  /** Current code revision, checked against the manifest (null only in tests that build manifests in memory). */
  codeRevision: string | null;
  planningCallOptions?: ClaudeStructuredCallOptions;
  workDir?: string;
  signal?: AbortSignal;
  onProgress?: (event: RunnerProgress) => void;
  clock?: () => Date;
}

interface PlannedRun {
  sequence: number;
  taskId: string;
  condition: ManifestCondition;
  seed: number;
  repetition: number;
  unitId: string;
}

interface StreamState {
  repoDir: string;
  head: string;
  pools: ExperiencePools;
}

const utcSecond = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');
const EXECUTED: ReadonlyArray<RunStatus> = ['completed', 'engineer_unsuccessful'];

export function isExecuted(record: Pick<RunRecord, 'status'>): boolean {
  return EXECUTED.includes(record.status);
}

/** Deterministic schedule from the manifest seeds (one repetition per seed). */
export function planSchedule(manifest: ExperimentManifest): PlannedRun[] {
  const runs: PlannedRun[] = [];
  const conditions = manifest.conditions;
  manifest.seeds.forEach((seed, repetition) => {
    if (manifest.evaluation_mode === 'controlled_experience') {
      const pairs = manifest.run_plan.task_ids.flatMap((taskId) => conditions.map((condition) => ({ taskId, condition })));
      for (const pair of seededShuffle(pairs, seed)) {
        runs.push({ sequence: runs.length, taskId: pair.taskId, condition: pair.condition, seed, repetition, unitId: pair.taskId });
      }
    } else {
      manifest.run_plan.task_ids.forEach((taskId, position) => {
        for (const condition of seededShuffle(conditions, seed + position)) {
          runs.push({ sequence: runs.length, taskId, condition, seed, repetition, unitId: `stream-${repetition}` });
        }
      });
    }
  });
  return runs;
}

function normalizeRef(ref: string): string {
  return ref.replace(/^\.\//, '').split('#')[0]?.split(':')[0] ?? ref;
}

function usageOf(items: ReadonlyArray<UsageItem>): RunRecord['usage'] {
  return items.map((item) => ({ kind: item.kind, amount: item.amount, unit: item.unit, measurement: item.measurement, phase: item.phase }));
}

function sumUsage(items: ReadonlyArray<RunRecord['usage'][number]>, kind: string, measurements?: ReadonlyArray<string>): number {
  return items
    .filter((item) => item.kind === kind && item.amount !== null && (!measurements || measurements.includes(item.measurement)))
    .reduce((sum, item) => sum + Number(item.amount), 0);
}

function emptyRecord(run: PlannedRun, manifest: ExperimentManifest, status: RunStatus, failure: string | null): RunRecord {
  return {
    run_id: randomUUID(),
    sequence: run.sequence,
    task_id: run.taskId,
    condition: run.condition.key,
    arm: run.condition.arm,
    seed: run.seed,
    repetition: run.repetition,
    unit_id: run.unitId,
    held_out: manifest.dataset.held_out_task_ids.includes(run.taskId),
    transfer: manifest.dataset.transfer_task_ids.includes(run.taskId),
    status,
    failure: failure ? failure.slice(0, 1000) : null,
    start_revision: null,
    head_revision: null,
    oracle: { evaluated: false, passed: null, regressions: null, checks: [] },
    pipeline: { engineer_status: null, qa_verdict: null, regressions_detected: null, changed_files: [], tool_calls: null },
    prediction: { made: false, file_targets: 0, file_precision: null, file_recall: null, consequence_recall: null },
    experience: { memory_mode: 'none', skip_reason: null, refs: [], source_task_ids: [], supplied_context_digest: null, experience_tokens_estimated: null },
    usage: [],
    wall_clock_seconds: null,
    evaluation_seconds: null,
    episode_digest: null,
    engineer_model_resolved: null,
    started_at: null,
    ended_at: null,
  };
}

class LeakageAbort extends Error {
  readonly problems: LeakageProblem[];

  constructor(problems: LeakageProblem[]) {
    super(`Leakage detected: ${problems.map((p) => `${p.code}: ${p.message}`).join('; ')}`);
    this.name = 'LeakageAbort';
    this.problems = problems;
  }
}

function predictionMetrics(execution: TaskExecution, consequenceFiles: ReadonlyArray<string>): RunRecord['prediction'] {
  const receipt = execution.engineerRun.predictionReceipt;
  if (!receipt) return { made: false, file_targets: 0, file_precision: null, file_recall: null, consequence_recall: null };
  const predicted = [...new Set(receipt.prediction.targets.filter((t) => t.kind === 'file').map((t) => normalizeRef(t.ref)))];
  const changed = new Set((execution.engineerRun.worktreeOutcome?.changedFiles ?? []).map(normalizeRef));
  const hits = predicted.filter((path) => changed.has(path)).length;
  const consequenceHits = consequenceFiles.filter((path) => predicted.includes(path)).length;
  return {
    made: true,
    file_targets: predicted.length,
    file_precision: decOrNull(ratio(hits, predicted.length)),
    file_recall: decOrNull(ratio(hits, changed.size)),
    consequence_recall: decOrNull(ratio(consequenceHits, consequenceFiles.length)),
  };
}

function oracleRecord(start: OracleEvaluation, head: OracleEvaluation): RunRecord['oracle'] {
  const atStart = new Map(start.checks.map((check) => [check.id, check.passed]));
  const checks = head.checks.map((check) => ({
    id: check.id,
    kind: check.kind,
    passed_at_start: atStart.get(check.id) ?? null,
    passed: check.passed,
    exit_code: check.exitCode,
    output_digest: check.outputDigest,
  }));
  return { evaluated: true, passed: head.passed, regressions: checks.filter((c) => c.passed_at_start === true && !c.passed).length, checks };
}

/** Executes a locked manifest. Throws only when the manifest cannot run at all. */
export async function runExperiment(options: RunExperimentOptions): Promise<ExperimentExecution> {
  const { manifest, dataset } = options;
  verifyManifestForRun(manifest, { dataset, registryDigest: options.registryDigest, codeRevision: options.codeRevision });
  const clock = options.clock ?? (() => new Date());
  const plan = manifest.run_plan;
  const evidenceClass: EvidenceClass = plan.executor === 'deterministic_fixture' ? 'test_fixture' : 'executed_live';
  const tenant = plan.research_tenant;
  const workDir = realpathSync(mkdtempSync(join(options.workDir ?? tmpdir(), `aeos-ceb-${manifest.experiment_id}-`)));
  const schedule = planSchedule(manifest);
  const records: RunRecord[] = [];
  const modelsResolved = new Set<string>();
  const startedMs = Date.now();
  let spentUsd = 0;
  let spentTokens = 0;
  let stop: { reason: StopReason; detail: string } | null = null;

  await options.commandSandbox.prepare();
  const controlledPools = corpusPools(dataset, tenant, manifest.dataset.memory_source_task_ids);
  const streams = new Map<string, StreamState>();
  const streamFor = (run: PlannedRun): StreamState => {
    const key = `${run.repetition}:${run.condition.key}`;
    let state = streams.get(key);
    if (!state) {
      const repo = createSandboxRepository(dataset, [], workDir);
      state = { repoDir: repo.dir, head: repo.revision, pools: { lessons: [], episodes: [] } };
      streams.set(key, state);
    }
    return state;
  };

  try {
    for (const run of schedule) {
      if (!stop) {
        const elapsedMinutes = (Date.now() - startedMs) / 60_000;
        if (Number(manifest.budgets.cost_limit) > 0 && spentUsd >= Number(manifest.budgets.cost_limit)) {
          stop = { reason: 'budget_exhausted', detail: `Spent ${dec(spentUsd)} USD (recorded estimates and actuals) of the ${manifest.budgets.cost_limit} USD experiment budget.` };
        } else if (manifest.budgets.token_limit !== null && spentTokens >= manifest.budgets.token_limit) {
          stop = { reason: 'token_budget_exhausted', detail: `Used ${spentTokens} of ${manifest.budgets.token_limit} tokens.` };
        } else if (elapsedMinutes >= manifest.budgets.max_wall_clock_minutes) {
          stop = { reason: 'wall_clock_exhausted', detail: `Ran ${elapsedMinutes.toFixed(1)} of ${manifest.budgets.max_wall_clock_minutes} minutes.` };
        } else if (options.signal?.aborted) {
          stop = { reason: 'harness_error', detail: 'The operator cancelled the experiment.' };
        }
      }
      if (stop) {
        records.push(emptyRecord(run, manifest, 'not_run', `Not run: ${stop.reason}.`));
        options.onProgress?.({ sequence: run.sequence, total: schedule.length, taskId: run.taskId, condition: run.condition.key, phase: 'skipped', status: 'not_run' });
        continue;
      }

      options.onProgress?.({ sequence: run.sequence, total: schedule.length, taskId: run.taskId, condition: run.condition.key, phase: 'started' });
      const record = emptyRecord(run, manifest, 'harness_error', null);
      const runStarted = clock();
      record.started_at = utcSecond(runStarted);
      const task = taskById(dataset, run.taskId);
      try {
        const controlled = manifest.evaluation_mode === 'controlled_experience';
        const stream = controlled ? null : streamFor(run);
        const repo = stream ? { dir: stream.repoDir, revision: stream.head } : createSandboxRepository(dataset, task.startAfter, workDir);
        record.start_revision = repo.revision;
        const oracleStart = await evaluateOracle({ task, repoDir: repo.dir, revision: repo.revision, sandbox: options.commandSandbox, parentDir: workDir });

        const armContext = prepareArmContext({
          arm: run.condition.arm,
          dataset,
          task,
          tenant,
          repositoryRef: dataset.repository.ref,
          pools: stream ? stream.pools : controlledPools,
        });
        const workOrderId = randomUUID();
        const context = prepareRunContext({
          dataset,
          task,
          tenant,
          armContext,
          repoDir: repo.dir,
          workOrderId,
          executionId: record.run_id,
          registryRoot: options.registryRoot,
          registryDigest: options.registryDigest,
        });
        const injectedSources = [...new Set(context.supplied.experience_refs.flatMap((ref) => armContext.sources.get(ref.id) ?? ['<unknown source>']))].sort();
        const leaks = [
          ...checkContextForLeakage(dataset, [context.supplied.text]),
          ...(controlled
            ? checkControlledExperienceSources({
                devTaskIds: manifest.dataset.dev_task_ids,
                heldOutTaskIds: manifest.dataset.held_out_task_ids,
                memorySourceTaskIds: manifest.dataset.memory_source_task_ids,
                injectedSourceTaskIds: injectedSources,
              })
            : checkStreamExperienceSources({ streamOrder: plan.task_ids, currentTaskId: task.id, injectedSourceTaskIds: injectedSources })),
        ];
        if (leaks.length > 0) throw new LeakageAbort(leaks);
        record.experience = {
          memory_mode: context.supplied.memory_mode,
          skip_reason: context.supplied.experience_refs.length === 0 ? armContext.skipReason ?? 'No experience item met the assembler relevance floor or budget.' : null,
          refs: context.supplied.experience_refs.map((ref) => ({ kind: ref.kind, id: ref.id, version: ref.version, digest: ref.digest })),
          source_task_ids: injectedSources,
          supplied_context_digest: context.supplied.digest,
          experience_tokens_estimated: context.experienceTokensEstimated,
        };

        const adapter = options.engineerFactory({ dataset, task, arm: run.condition.arm, condition: run.condition.key, suppliedContext: context.supplied });
        const isClaude = adapter.descriptor.key === CLAUDE_CODE_BACKEND_KEY;
        if (isClaude !== (plan.executor === 'claude_code_cli')) {
          throw new Error(`Engineer backend ${adapter.descriptor.key} does not match the manifest executor ${plan.executor}`);
        }
        const execStarted = Date.now();
        const execution = await executeTask({
          dataset,
          task,
          tenant,
          repoDir: repo.dir,
          baseRevision: repo.revision,
          workOrderId,
          engineerExecutionId: record.run_id,
          context,
          engineerAdapter: adapter,
          planning: plan.planning,
          ...(options.planningCallOptions ? { planningCallOptions: { ...options.planningCallOptions, cwd: repo.dir } } : {}),
          commandSandbox: options.commandSandbox,
          budgets: { cost_limit: plan.run_cost_limit, currency: 'USD', max_wall_clock_minutes: Math.min(30, manifest.budgets.max_wall_clock_minutes) },
          research: {
            experimentId: manifest.experiment_id,
            condition: run.condition.key,
            track: manifest.track === 'model_capability' ? 'model_capability' : 'adaptive_agent',
            seed: run.seed,
          },
          registryDigest: options.registryDigest,
          worktreeParentDir: workDir,
          ...(options.signal ? { signal: options.signal } : {}),
        });
        const execSeconds = (Date.now() - execStarted) / 1000;
        const repoLeaks = checkRepositoryForLeakage(dataset, repo.dir, [execution.headRevision]);
        if (repoLeaks.length > 0) throw new LeakageAbort(repoLeaks);
        const oracleHead = await evaluateOracle({ task, repoDir: repo.dir, revision: execution.headRevision, sandbox: options.commandSandbox, parentDir: workDir });

        record.status = execution.status;
        record.failure = execution.failure;
        record.head_revision = execution.headRevision;
        record.oracle = oracleRecord(oracleStart, oracleHead);
        record.pipeline = {
          engineer_status: execution.engineerRun.result.status,
          qa_verdict: execution.slice?.verificationReport.verdict ?? null,
          regressions_detected: execution.slice?.regressionReport.regressionsDetected ?? null,
          changed_files: [...(execution.engineerRun.worktreeOutcome?.changedFiles ?? [])].sort(),
          tool_calls: null,
        };
        record.usage = usageOf([...execution.engineerRun.metadata.usage, ...execution.planningUsage]);
        const toolCalls = record.usage.filter((u) => u.kind === 'tool_calls' && u.phase !== 'validation' && u.amount !== null);
        record.pipeline.tool_calls = toolCalls.length > 0 ? toolCalls.reduce((s, u) => s + Number(u.amount), 0) : null;
        record.prediction = predictionMetrics(execution, task.hidden.consequenceFiles);
        record.wall_clock_seconds = dec(execSeconds, 3);
        record.evaluation_seconds = dec((oracleStart.durationMs + oracleHead.durationMs) / 1000, 3);
        record.episode_digest = execution.slice?.episode.seal.digest ?? null;
        // A run blocked before mutation never started a session: no model was resolved, and the
        // predictor's own error (when the adapter exposes one) says why the gate closed.
        const blocked = execution.engineerRun.result.status === 'blocked';
        const predictionError = (adapter as { lastPredictionError?: unknown }).lastPredictionError;
        if (blocked && typeof predictionError === 'string' && predictionError.length > 0) {
          record.failure = `${execution.failure ?? 'Engineer run blocked.'} Impact prediction error: ${predictionError}`.slice(0, 1000);
        }
        record.engineer_model_resolved = blocked ? null : execution.engineerRun.metadata.model.resolved;
        if (record.engineer_model_resolved) modelsResolved.add(record.engineer_model_resolved);
        for (const model of execution.planningModels) modelsResolved.add(model);

        spentUsd += sumUsage(record.usage, 'cost', ['actual', 'estimated']);
        spentTokens += ['input_tokens', 'cached_input_tokens', 'output_tokens'].reduce((s, kind) => s + sumUsage(record.usage, kind), 0);

        if (stream) {
          stream.head = execution.headRevision;
          if (execution.slice) {
            if (run.condition.arm === 'episodic') {
              stream.pools.episodes.push(episodeFromRun({ tenant, runId: record.run_id, task, episode: execution.slice.episode, changedFiles: record.pipeline.changed_files }));
            }
            if (run.condition.arm === 'consequence_aware') {
              stream.pools.lessons.push(
                ...lessonsFromRun({ tenant, runId: record.run_id, task, repositoryRef: dataset.repository.ref, episode: execution.slice.episode, recordedAt: utcSecond(clock()) }),
              );
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        if (error instanceof LeakageAbort) {
          record.status = 'not_run';
          record.failure = message.slice(0, 1000);
          stop = { reason: 'leakage_detected', detail: message.slice(0, 1000) };
        } else {
          record.status = 'harness_error';
          record.failure = message.slice(0, 1000);
          stop = { reason: 'harness_error', detail: `Run ${run.sequence} (${run.taskId}/${run.condition.key}) failed in the harness: ${message}`.slice(0, 1000) };
        }
      }
      record.ended_at = utcSecond(clock());
      records.push(record);
      options.onProgress?.({
        sequence: run.sequence,
        total: schedule.length,
        taskId: run.taskId,
        condition: run.condition.key,
        phase: 'finished',
        status: record.status,
        oraclePassed: record.oracle.passed,
      });
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  return {
    manifest,
    evidenceClass,
    records,
    summary: {
      runs_planned: schedule.length,
      runs_executed: records.filter(isExecuted).length,
      runs_not_run: records.filter((r) => r.status === 'not_run').length,
      runs_harness_error: records.filter((r) => r.status === 'harness_error').length,
      stop_reason: stop?.reason ?? 'completed',
      stop_detail: stop?.detail ?? null,
    },
    modelsResolved: [...modelsResolved].sort(),
  };
}
