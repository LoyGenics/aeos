import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { digestOf, sha256Hex } from '@aeos/contracts';
import { repoRoot } from '@aeos/execution';
import { detectDataLeakage } from '@aeos/intelligence';
import { taskById, transferTaskIds, type Dataset } from './dataset.ts';
import { assertResearchDocument, validateResearchDocument } from './schemas.ts';

/**
 * Locked AEOS-CEB manifests (`aeos.experiment-manifest/v1` with `run_plan`).
 * Locking pins the dataset digest, the code revision, the standards registry
 * digest and the protocol document under a canonical seal; the runner refuses
 * to execute a manifest whose seal, dataset, registry or code no longer match.
 */

export const HARNESS_NAME = '@aeos/research';
export const HARNESS_VERSION = '0.1.0';
export const PROTOCOL_PATH = resolve(repoRoot, 'docs/research/EXPERIMENT_PROTOCOL.md');
export const REGISTRY_SNAPSHOT_PATH = resolve(repoRoot, 'governance/registry.snapshot.json');

export type Arm = 'no_memory' | 'static_instructions' | 'episodic' | 'consequence_aware';
export type EvaluationMode = 'end_to_end_evolution' | 'controlled_experience';
export type Executor = 'claude_code_cli' | 'deterministic_fixture';

export interface ManifestCondition {
  key: string;
  label: string;
  kind: 'baseline' | 'treatment' | 'ablation';
  description: string;
  memory_mode: 'none' | 'episodic' | 'experience_graph' | 'consequence_aware' | 'other';
  safety_policies_enforced: true;
  arm: Arm;
}

export interface ResearchTenant {
  enterprise_id: string;
  company_id: string;
  company_key: string;
}

export interface RunPlan {
  harness: typeof HARNESS_NAME;
  harness_version: string;
  executor: Executor;
  planning: 'dataset_fixed' | 'claude';
  task_ids: string[];
  governing_risk: 'low' | 'medium' | 'high';
  max_turns: number;
  run_cost_limit: string;
  command_isolation: 'container' | 'host';
  container_image: string | null;
  research_tenant: ResearchTenant;
  e2e_admission_rule?: 'distilled_candidates';
}

export interface ExperimentManifest {
  schema: 'aeos.experiment-manifest/v1';
  experiment_id: string;
  version: number;
  locked_at: string;
  protocol_digest: string;
  track: 'model_capability' | 'adaptive_agent' | 'organizational';
  evaluation_mode: EvaluationMode;
  research_question: string;
  hypotheses: Array<{ id: string; statement: string; primary_metric: string; direction: 'increase' | 'decrease' | 'non_inferior' | 'exploratory'; falsification_criteria?: string }>;
  conditions: ManifestCondition[];
  model_config: { provider: string; model_id: string; pinned: boolean; parameters?: Record<string, string | number | boolean> };
  code_revision: string;
  registry_digest: string;
  dataset: {
    name: string;
    version: string;
    dev_task_ids: string[];
    held_out_task_ids: string[];
    digest: string;
    memory_source_task_ids: string[];
    transfer_task_ids: string[];
  };
  budgets: { currency: string; cost_limit: string; token_limit: number | null; max_wall_clock_minutes: number };
  seeds: number[];
  limitations: string[];
  run_plan: RunPlan;
  seal: { algorithm: 'sha256-canonical-json'; digest: string };
}

/** What a researcher writes; locking fills in the pins and the seal. */
export type ManifestDraft = Omit<ExperimentManifest, 'locked_at' | 'protocol_digest' | 'code_revision' | 'registry_digest' | 'seal' | 'dataset' | 'run_plan'> & {
  dataset: Omit<ExperimentManifest['dataset'], 'digest' | 'transfer_task_ids' | 'name' | 'version'>;
  run_plan: Omit<RunPlan, 'harness' | 'harness_version'>;
};

export class ManifestLockError extends Error {
  readonly problems: string[];

  constructor(message: string, problems: string[]) {
    super(`${message}:\n- ${problems.join('\n- ')}`);
    this.name = 'ManifestLockError';
    this.problems = problems;
  }
}

const utcSecond = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

export function fileDigest(path: string): string {
  return `sha256:${sha256Hex(readFileSync(path))}`;
}

/** Digest of the standards registry snapshot the worker and context assembler use. */
export function registrySnapshotDigest(path: string = REGISTRY_SNAPSHOT_PATH): string {
  const snapshot = JSON.parse(readFileSync(path, 'utf8')) as { digest?: unknown };
  if (typeof snapshot.digest !== 'string') throw new Error(`${path} has no digest`);
  return snapshot.digest;
}

/** HEAD of the AEOS repository and whether code the runner depends on has uncommitted changes. */
export function codeRevisionStatus(root: string = repoRoot): { revision: string; dirtyPaths: string[] } {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const status = execFileSync(
    'git',
    ['status', '--porcelain', '--', 'packages/research/src', 'packages/research/datasets', 'packages/execution/src', 'packages/context-intelligence/src', 'packages/intelligence/src', 'packages/contracts/schemas', 'services/workflow-worker/src', 'governance'],
    { cwd: root, encoding: 'utf8' },
  );
  return { revision, dirtyPaths: status.split('\n').filter((line) => line.trim().length > 0) };
}

function protocolProblems(manifest: Omit<ExperimentManifest, 'seal'>, dataset: Dataset): string[] {
  const problems: string[] = [];
  const plan = manifest.run_plan;
  const ids = new Set(dataset.tasks.map((t) => t.id));
  const { dev_task_ids: dev, held_out_task_ids: heldOut, memory_source_task_ids: sources } = manifest.dataset;
  for (const id of [...dev, ...heldOut, ...sources, ...plan.task_ids]) {
    if (!ids.has(id)) problems.push(`Task ${id} is not in dataset ${dataset.name}@${dataset.version}`);
  }
  if (problems.length > 0) return problems;
  const split = detectDataLeakage({ devTaskIds: dev, heldOutTaskIds: heldOut, memorySourceTaskIds: sources });
  if (split.hasLeakage) problems.push(split.summary);
  for (const id of heldOut) {
    if (manifest.evaluation_mode === 'controlled_experience' && taskById(dataset, id).role !== 'held_out') problems.push(`${id} is a ${taskById(dataset, id).role} task, not held out`);
  }
  for (const id of sources) {
    if (taskById(dataset, id).role !== 'dev') problems.push(`Memory source ${id} must be a dev task`);
  }
  if (manifest.evaluation_mode === 'controlled_experience') {
    const outside = plan.task_ids.filter((id) => !heldOut.includes(id));
    if (outside.length > 0) problems.push(`Controlled Experience Evaluation runs held-out tasks only; not held out: ${outside.join(', ')}`);
    if (plan.e2e_admission_rule) problems.push('e2e_admission_rule applies to end_to_end_evolution only');
  } else {
    const positions = plan.task_ids.map((id) => dataset.streamOrder.indexOf(id));
    if (positions.some((p, i) => i > 0 && p < (positions[i - 1] as number))) problems.push('End-to-end task_ids must follow the dataset stream_order');
    if (JSON.stringify([...plan.task_ids].sort()) !== JSON.stringify([...heldOut].sort())) {
      problems.push('End-to-end evaluation scores every task of the stream: held_out_task_ids must equal run_plan.task_ids');
    }
    if (sources.length > 0) problems.push('End-to-end evolution accumulates its own experience: memory_source_task_ids must be empty');
    if (manifest.conditions.some((c) => c.arm === 'consequence_aware') && plan.e2e_admission_rule !== 'distilled_candidates') {
      problems.push('End-to-end consequence-aware arms need an explicit e2e_admission_rule');
    }
  }
  const keys = manifest.conditions.map((c) => c.key);
  if (new Set(keys).size !== keys.length) problems.push('Condition keys must be unique');
  if (!manifest.conditions.some((c) => c.arm === 'no_memory' && c.kind === 'baseline')) problems.push('A no_memory baseline condition is required');
  for (const condition of manifest.conditions) {
    const expected = condition.arm === 'episodic' ? 'episodic' : condition.arm === 'consequence_aware' ? 'consequence_aware' : 'none';
    if (condition.memory_mode !== expected) problems.push(`Condition ${condition.key} (arm ${condition.arm}) must declare memory_mode ${expected}`);
  }
  if (plan.command_isolation === 'container' && !plan.container_image) problems.push('Container isolation needs run_plan.container_image');
  if (plan.command_isolation === 'host' && plan.executor === 'claude_code_cli') {
    problems.push('Live agent runs execute agent-written commands in a container (ADR-0021); host isolation is for test fixtures only');
  }
  if (manifest.track === 'model_capability' && !manifest.model_config.pinned) problems.push('The model_capability track requires a pinned model');
  return problems;
}

/** Locks a draft: fills pins (dataset, code, registry, protocol), validates the contract and protocol rules, seals. */
export function lockExperimentManifest(
  draft: ManifestDraft,
  context: { dataset: Dataset; codeRevision: string; registryDigest: string; protocolDigest: string; lockedAt?: Date },
): ExperimentManifest {
  const body: Omit<ExperimentManifest, 'seal'> = {
    ...draft,
    locked_at: utcSecond(context.lockedAt ?? new Date()),
    protocol_digest: context.protocolDigest,
    code_revision: context.codeRevision,
    registry_digest: context.registryDigest,
    dataset: {
      name: context.dataset.name,
      version: context.dataset.version,
      dev_task_ids: draft.dataset.dev_task_ids,
      held_out_task_ids: draft.dataset.held_out_task_ids,
      digest: context.dataset.digest,
      memory_source_task_ids: draft.dataset.memory_source_task_ids,
      transfer_task_ids:
        draft.evaluation_mode === 'controlled_experience'
          ? transferTaskIds(context.dataset, draft.dataset.memory_source_task_ids).filter((id) => draft.dataset.held_out_task_ids.includes(id))
          : [],
    },
    run_plan: { harness: HARNESS_NAME, harness_version: HARNESS_VERSION, ...draft.run_plan },
  };
  const problems = protocolProblems(body, context.dataset);
  if (problems.length > 0) throw new ManifestLockError(`Manifest ${draft.experiment_id} violates the AEOS-CEB protocol`, problems);
  const manifest: ExperimentManifest = { ...body, seal: { algorithm: 'sha256-canonical-json', digest: digestOf(body) } };
  assertResearchDocument('manifest', manifest);
  return manifest;
}

/**
 * Checks a locked manifest before execution: contract, seal, protocol rules,
 * and that the dataset, registry and code revision are the ones it pins.
 */
export function verifyManifestForRun(
  manifest: ExperimentManifest,
  context: { dataset: Dataset; registryDigest: string; codeRevision: string | null },
): void {
  const problems = validateResearchDocument('manifest', manifest);
  const { seal, ...body } = manifest;
  if (!seal || seal.digest !== digestOf(body)) problems.push('Manifest seal does not match its content (modified after locking)');
  if (!manifest.run_plan) problems.push('Manifest has no run_plan; nothing can execute it');
  if (problems.length === 0) problems.push(...protocolProblems(body, context.dataset));
  if (manifest.dataset?.digest !== context.dataset.digest) {
    problems.push(`Dataset digest ${context.dataset.digest} does not match the locked ${String(manifest.dataset?.digest)}`);
  }
  if (manifest.registry_digest !== context.registryDigest) {
    problems.push(`Standards registry ${context.registryDigest} does not match the locked ${manifest.registry_digest}`);
  }
  if (context.codeRevision !== null && manifest.code_revision !== context.codeRevision) {
    problems.push(`Code revision ${context.codeRevision} does not match the locked ${manifest.code_revision}`);
  }
  if (problems.length > 0) throw new ManifestLockError(`Manifest ${manifest.experiment_id} cannot run`, problems);
}

/** Deterministic UUID-formatted id from a namespace and a name (stable experience refs and tenants). */
export function stableUuid(namespace: string, name: string): string {
  const h = sha256Hex(`${namespace}:${name}`);
  const variant = ((parseInt(h[16] as string, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
