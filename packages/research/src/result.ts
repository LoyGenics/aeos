import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digestOf } from '@aeos/contracts';
import { analyzeExperiment, type ExperimentAnalysis } from './analysis.ts';
import type { Dataset } from './dataset.ts';
import { HARNESS_NAME, HARNESS_VERSION, type ExperimentManifest } from './manifest.ts';
import { renderReport } from './report.ts';
import type { EvidenceClass, ExperimentExecution, RunRecord, RunSummary } from './runner.ts';
import { assertResearchDocument } from './schemas.ts';

/**
 * `aeos.experiment-result/v1` documents and the exported bundle
 * (manifest.json, result.json, runs.jsonl, runs.csv, report.md). Everything in
 * the bundle is derived from executed run records; the report is rendered from
 * result.json alone, so anyone can regenerate it.
 */

export interface ExperimentResult {
  schema: 'aeos.experiment-result/v1';
  experiment_id: string;
  manifest_version: number;
  manifest_digest: string;
  track: ExperimentManifest['track'];
  evaluation_mode: ExperimentManifest['evaluation_mode'];
  evidence_class: EvidenceClass;
  data_origin: 'research';
  recorded_at: string;
  runner: {
    harness: typeof HARNESS_NAME;
    harness_version: string;
    code_revision: string;
    executor: ExperimentManifest['run_plan']['executor'];
    planning: ExperimentManifest['run_plan']['planning'];
    command_isolation: ExperimentManifest['run_plan']['command_isolation'];
    model_requested: string;
    models_resolved: string[];
  };
  dataset: { name: string; version: string; digest: string };
  summary: RunSummary;
  runs: RunRecord[];
  analysis: ExperimentAnalysis;
  limitations: string[];
  seal: { algorithm: 'sha256-canonical-json'; digest: string };
}

const utcSecond = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

function automaticLimitations(execution: ExperimentExecution, dataset: Dataset): string[] {
  const { manifest } = execution;
  const notes: string[] = [];
  if (execution.evidenceClass === 'test_fixture') {
    notes.push('TEST FIXTURE: produced by the deterministic test double to exercise the harness; these numbers are not findings.');
  }
  if (!manifest.model_config.pinned) {
    notes.push(`The model "${manifest.model_config.model_id}" is not pinned (subscription CLI alias); the provider may change it silently, so runs are not exactly reproducible.`);
  }
  const executed = execution.summary.runs_executed;
  notes.push(`${executed} of ${execution.summary.runs_planned} planned runs executed; results describe these runs only.`);
  if (execution.summary.stop_reason !== 'completed') notes.push(`The experiment stopped early: ${execution.summary.stop_reason} (${execution.summary.stop_detail ?? 'no detail'}).`);
  const blocked = execution.records.filter((r) => r.pipeline.engineer_status === 'blocked');
  if (blocked.length > 0) {
    notes.push(
      `${blocked.length} executed run(s) were blocked before any change (${blocked.map((r) => `#${r.sequence} ${r.task_id}/${r.condition}`).join(', ')}): they count as not accepted, but their oracle failure reflects the pipeline gate (e.g. no sealed impact prediction), not an engineering outcome.`,
    );
  }
  notes.push(`One small dataset (${dataset.name}@${dataset.version}, ${dataset.tasks.length} tasks on one JavaScript repository); nothing here generalizes beyond it.`);
  if (manifest.evaluation_mode === 'end_to_end_evolution') {
    notes.push('End-to-End Evolution: each condition continues from its own repository state, so later outcomes mix learning with earlier patch damage; Experience Gain here is not a controlled estimate.');
  } else if (manifest.conditions.some((c) => c.arm !== 'no_memory')) {
    notes.push('Controlled Experience Evaluation supplies a fixed corpus authored from dev-task consequence probes; it measures whether supplying that experience helps, not whether the system can distil it.');
  }
  return notes;
}

/** Builds, validates and seals the result document of an execution. */
export function buildExperimentResult(execution: ExperimentExecution, context: { dataset: Dataset; codeRevision: string; recordedAt?: Date }): ExperimentResult {
  const { manifest } = execution;
  const body: Omit<ExperimentResult, 'seal'> = {
    schema: 'aeos.experiment-result/v1',
    experiment_id: manifest.experiment_id,
    manifest_version: manifest.version,
    manifest_digest: manifest.seal.digest,
    track: manifest.track,
    evaluation_mode: manifest.evaluation_mode,
    evidence_class: execution.evidenceClass,
    data_origin: 'research',
    recorded_at: utcSecond(context.recordedAt ?? new Date()),
    runner: {
      harness: HARNESS_NAME,
      harness_version: HARNESS_VERSION,
      code_revision: context.codeRevision,
      executor: manifest.run_plan.executor,
      planning: manifest.run_plan.planning,
      command_isolation: manifest.run_plan.command_isolation,
      model_requested: manifest.model_config.model_id,
      models_resolved: execution.modelsResolved,
    },
    dataset: { name: context.dataset.name, version: context.dataset.version, digest: context.dataset.digest },
    summary: execution.summary,
    runs: execution.records,
    analysis: analyzeExperiment(manifest, execution.records),
    limitations: [...manifest.limitations, ...automaticLimitations(execution, context.dataset)],
  };
  const result: ExperimentResult = { ...body, seal: { algorithm: 'sha256-canonical-json', digest: digestOf(body) } };
  assertResearchDocument('result', result);
  return result;
}

export function verifyResultSeal(result: ExperimentResult): boolean {
  const { seal, ...body } = result;
  return seal.digest === digestOf(body);
}

const CSV_COLUMNS = [
  'sequence',
  'run_id',
  'task_id',
  'condition',
  'arm',
  'seed',
  'repetition',
  'unit_id',
  'held_out',
  'transfer',
  'status',
  'oracle_passed',
  'oracle_regressions',
  'qa_verdict',
  'pipeline_regressions',
  'changed_files',
  'prediction_made',
  'prediction_file_precision',
  'prediction_file_recall',
  'consequence_recall',
  'memory_mode',
  'experience_refs',
  'experience_source_tasks',
  'input_tokens',
  'cached_input_tokens',
  'output_tokens',
  'cost_usd_actual',
  'cost_usd_estimated',
  'wall_clock_seconds',
  'evaluation_seconds',
  'engineer_model_resolved',
  'failure',
] as const;

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function runsToCsv(runs: ReadonlyArray<RunRecord>): string {
  const sum = (run: RunRecord, kind: string, measurement?: string) => {
    const items = run.usage.filter((u) => u.kind === kind && u.amount !== null && (!measurement || u.measurement === measurement));
    return items.length > 0 ? String(items.reduce((s, u) => s + Number(u.amount), 0)) : '';
  };
  const rows = runs.map((run) =>
    [
      run.sequence,
      run.run_id,
      run.task_id,
      run.condition,
      run.arm,
      run.seed,
      run.repetition,
      run.unit_id,
      run.held_out,
      run.transfer,
      run.status,
      run.oracle.passed,
      run.oracle.regressions,
      run.pipeline.qa_verdict,
      run.pipeline.regressions_detected,
      run.pipeline.changed_files.join(' '),
      run.prediction.made,
      run.prediction.file_precision,
      run.prediction.file_recall,
      run.prediction.consequence_recall,
      run.experience.memory_mode,
      run.experience.refs.map((ref) => `${ref.kind}:${ref.id}@${ref.version}`).join(' '),
      run.experience.source_task_ids.join(' '),
      sum(run, 'input_tokens'),
      sum(run, 'cached_input_tokens'),
      sum(run, 'output_tokens'),
      sum(run, 'cost', 'actual'),
      sum(run, 'cost', 'estimated'),
      run.wall_clock_seconds,
      run.evaluation_seconds,
      run.engineer_model_resolved,
      run.failure,
    ]
      .map(csvCell)
      .join(','),
  );
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n';
}

/** Writes the reproducible bundle for a manifest and its result. */
export function writeBundle(dir: string, manifest: ExperimentManifest, result: ExperimentResult): string[] {
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {
    'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'result.json': `${JSON.stringify(result, null, 2)}\n`,
    'runs.jsonl': result.runs.map((run) => JSON.stringify(run)).join('\n') + (result.runs.length > 0 ? '\n' : ''),
    'runs.csv': runsToCsv(result.runs),
    'report.md': renderReport(manifest, result),
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return Object.keys(files);
}

export function readJsonFile<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
