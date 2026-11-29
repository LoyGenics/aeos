import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digestOf, sha256Hex } from '@aeos/contracts';
import type { RiskLevel } from '@aeos/execution';

/**
 * AEOS-CEB task-stream datasets (`aeos.ceb-dataset/v1`).
 *
 * A dataset is a directory with a sandbox repository (`repo/`), agent-visible
 * work orders (`tasks/`), hidden material per task (`hidden/<id>/`: oracle
 * checks, reference solution, consequence probes) and a fixed experience
 * corpus (`experience/`). Its digest covers every file, so a manifest pinning
 * the digest pins the exact tasks, oracles and corpus. Hidden material never
 * enters a sandbox repository or a model input (see leakage.ts).
 */

export const DATASET_SCHEMA = 'aeos.ceb-dataset/v1';
export const DATASETS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../datasets');

export class DatasetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatasetError';
  }
}

export type TaskRole = 'dev' | 'held_out';
export type OracleCheckKind = 'target' | 'consequence' | 'retention';

export interface VisibleTask {
  id: string;
  title: string;
  description: string;
  requirements: Array<{ id: string; statement: string }>;
  acceptance_criteria: Array<{ id: string; statement: string; requirement_ids: string[] }>;
  constraints: string[];
  risk: RiskLevel;
}

export interface OracleCheck {
  id: string;
  kind: OracleCheckKind;
  /** Absolute path of the hidden test file. */
  path: string;
}

export interface ConsequenceProbe {
  id: string;
  description: string;
  /** Repository path → absolute source file. */
  files: Record<string, string>;
  expect: { visiblePasses: boolean; failingChecks: string[] };
}

export interface HiddenTask {
  consequence: string;
  consequenceFiles: string[];
  checks: OracleCheck[];
  probes: ConsequenceProbe[];
  /** Repository path → absolute source file of the reference solution. */
  reference: Record<string, string>;
}

export interface DatasetTask {
  id: string;
  family: string;
  role: TaskRole;
  startAfter: string[];
  visible: VisibleTask;
  hidden: HiddenTask;
}

export interface CorpusLesson {
  key: string;
  version: number;
  source_task_ids: string[];
  distillation_level: 'L1' | 'L2' | 'L3';
  evidence_level: 'hypothesis' | 'supported';
  title: string;
  mechanism: string;
  applicability: Record<string, unknown>;
  limitations: string[];
  evaluation_evidence: Record<string, unknown>;
}

export interface CorpusEpisode {
  key: string;
  version: number;
  source_task_ids: string[];
  content: Record<string, unknown>;
}

export interface StaticInstructions {
  key: string;
  version: number;
  source_task_ids: string[];
  constraints: string[];
}

export interface Dataset {
  root: string;
  name: string;
  version: string;
  description: string;
  digest: string;
  files: Array<{ path: string; sha256: string }>;
  repository: { dir: string; ref: string; image: string };
  visibleChecks: Array<{ id: string; description: string; command: string[] }>;
  governingRisk: RiskLevel;
  tasks: DatasetTask[];
  streamOrder: string[];
  experience: { lessons: CorpusLesson[]; episodes: CorpusEpisode[]; staticInstructions: StaticInstructions };
}

const RISKS: ReadonlyArray<RiskLevel> = ['low', 'medium', 'high', 'critical'];
const CHECK_KINDS: ReadonlyArray<OracleCheckKind> = ['target', 'consequence', 'retention'];
const IGNORED_FILES = new Set(['.DS_Store']);

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new DatasetError(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DatasetError(`${where} must be an object`);
  return value as Record<string, unknown>;
}

function str(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw new DatasetError(`${where} must be a non-empty string`);
  return value;
}

function strings(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new DatasetError(`${where} must be an array of strings`);
  return value as string[];
}

/** Resolves a dataset-relative path and refuses anything outside the dataset root. */
function inside(root: string, relativePath: string, where: string): string {
  const path = resolve(root, relativePath);
  if (path !== root && !path.startsWith(root + sep)) throw new DatasetError(`${where} escapes the dataset: ${relativePath}`);
  if (!existsSync(path)) throw new DatasetError(`${where} does not exist: ${relativePath}`);
  return path;
}

function repoPath(path: string, where: string): string {
  if (path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '' || part === '.git')) {
    throw new DatasetError(`${where} must be a relative repository path: ${path}`);
  }
  return path;
}

function listFiles(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      if (IGNORED_FILES.has(entry.name)) return [];
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return listFiles(path, base);
      if (!entry.isFile()) throw new DatasetError(`Unsupported file type in dataset: ${relative(base, path)}`);
      return [relative(base, path).split(sep).join('/')];
    })
    .sort();
}

/** Canonical digest over every dataset file (path + sha256 of the bytes). */
export function computeDatasetDigest(root: string): { digest: string; files: Array<{ path: string; sha256: string }> } {
  const files = listFiles(root).map((path) => ({ path, sha256: sha256Hex(readFileSync(join(root, path))) }));
  return { digest: digestOf({ schema: 'aeos.ceb-dataset-digest/v1', files }), files };
}

function loadVisibleTask(path: string, id: string): VisibleTask {
  const doc = record(readJson(path), path);
  if (doc['id'] !== id) throw new DatasetError(`${path} declares id ${String(doc['id'])}, expected ${id}`);
  const risk = doc['risk'] as RiskLevel;
  if (!RISKS.includes(risk)) throw new DatasetError(`${path} risk must be one of ${RISKS.join(', ')}`);
  const requirements = (Array.isArray(doc['requirements']) ? doc['requirements'] : []).map((item, index) => {
    const req = record(item, `${path} requirements[${index}]`);
    return { id: str(req['id'], `${path} requirement id`), statement: str(req['statement'], `${path} requirement statement`) };
  });
  const acceptance = (Array.isArray(doc['acceptance_criteria']) ? doc['acceptance_criteria'] : []).map((item, index) => {
    const ac = record(item, `${path} acceptance_criteria[${index}]`);
    return {
      id: str(ac['id'], `${path} acceptance criterion id`),
      statement: str(ac['statement'], `${path} acceptance criterion statement`),
      requirement_ids: strings(ac['requirement_ids'], `${path} requirement_ids`),
    };
  });
  if (requirements.length === 0 || acceptance.length === 0) throw new DatasetError(`${path} needs requirements and acceptance criteria`);
  return {
    id,
    title: str(doc['title'], `${path} title`),
    description: str(doc['description'], `${path} description`),
    requirements,
    acceptance_criteria: acceptance,
    constraints: strings(doc['constraints'] ?? [], `${path} constraints`),
    risk,
  };
}

function loadHiddenTask(hiddenDir: string, id: string): HiddenTask {
  const doc = record(readJson(join(hiddenDir, 'hidden.json')), `${hiddenDir}/hidden.json`);
  if (doc['task_id'] !== id) throw new DatasetError(`${hiddenDir}/hidden.json is for ${String(doc['task_id'])}, expected ${id}`);
  const checks = (Array.isArray(doc['checks']) ? doc['checks'] : []).map((item, index) => {
    const check = record(item, `${id} checks[${index}]`);
    const kind = check['kind'] as OracleCheckKind;
    if (!CHECK_KINDS.includes(kind)) throw new DatasetError(`${id} check kind must be one of ${CHECK_KINDS.join(', ')}`);
    return { id: str(check['id'], `${id} check id`), kind, path: inside(hiddenDir, str(check['file'], `${id} check file`), `${id} check`) };
  });
  if (!checks.some((check) => check.kind === 'target')) throw new DatasetError(`${id} needs at least one target oracle check`);
  if (new Set(checks.map((c) => c.id)).size !== checks.length) throw new DatasetError(`${id} oracle check ids must be unique`);
  const referenceDir = join(hiddenDir, 'reference');
  if (!existsSync(referenceDir)) throw new DatasetError(`${id} has no reference solution`);
  const reference = Object.fromEntries(listFiles(referenceDir).map((path) => [repoPath(path, `${id} reference`), join(referenceDir, path)]));
  const probes = (Array.isArray(doc['probes']) ? doc['probes'] : []).map((item, index) => {
    const probe = record(item, `${id} probes[${index}]`);
    const files = record(probe['files'], `${id} probe files`);
    const expect = record(probe['expect'], `${id} probe expect`);
    return {
      id: str(probe['id'], `${id} probe id`),
      description: str(probe['description'], `${id} probe description`),
      files: Object.fromEntries(
        Object.entries(files).map(([target, source]) => [repoPath(target, `${id} probe target`), inside(hiddenDir, str(source, `${id} probe source`), `${id} probe source`)]),
      ),
      expect: { visiblePasses: expect['visible_passes'] === true, failingChecks: strings(expect['failing_checks'], `${id} probe failing_checks`) },
    };
  });
  return {
    consequence: str(doc['consequence'], `${id} consequence`),
    consequenceFiles: strings(doc['consequence_files'], `${id} consequence_files`).map((path) => repoPath(path, `${id} consequence file`)),
    checks,
    probes,
    reference,
  };
}

/** Loads and validates a dataset directory, computing its digest. */
export function loadDataset(rootInput: string): Dataset {
  const root = realpathSync(resolve(rootInput));
  const doc = record(readJson(join(root, 'dataset.json')), 'dataset.json');
  if (doc['schema'] !== DATASET_SCHEMA) throw new DatasetError(`dataset.json schema must be ${DATASET_SCHEMA}`);
  const repository = record(doc['repository'], 'repository');
  const repoDir = str(repository['dir'], 'repository.dir');
  inside(root, repoDir, 'repository.dir');
  const governingRisk = doc['governing_risk'] as RiskLevel;
  if (!RISKS.includes(governingRisk)) throw new DatasetError('governing_risk is invalid');

  const visibleChecks = (Array.isArray(doc['visible_checks']) ? doc['visible_checks'] : []).map((item, index) => {
    const check = record(item, `visible_checks[${index}]`);
    const command = strings(check['command'], `visible_checks[${index}].command`);
    if (command.length === 0 || command.some((arg) => arg.length === 0)) throw new DatasetError(`visible_checks[${index}].command must be a non-empty argv`);
    return { id: str(check['id'], 'visible check id'), description: str(check['description'], 'visible check description'), command };
  });
  if (visibleChecks.length === 0) throw new DatasetError('At least one visible check is required');

  const tasks: DatasetTask[] = (Array.isArray(doc['tasks']) ? doc['tasks'] : []).map((item, index) => {
    const entry = record(item, `tasks[${index}]`);
    const id = str(entry['id'], `tasks[${index}].id`);
    const role = entry['role'] as TaskRole;
    if (role !== 'dev' && role !== 'held_out') throw new DatasetError(`${id} role must be dev or held_out`);
    return {
      id,
      family: str(entry['family'], `${id} family`),
      role,
      startAfter: strings(entry['start_after'] ?? [], `${id} start_after`),
      visible: loadVisibleTask(inside(root, str(entry['file'], `${id} file`), `${id} file`), id),
      hidden: loadHiddenTask(inside(root, str(entry['hidden'], `${id} hidden`), `${id} hidden`), id),
    };
  });
  const ids = new Set(tasks.map((t) => t.id));
  if (ids.size !== tasks.length || tasks.length === 0) throw new DatasetError('Task ids must be unique and non-empty');
  for (const task of tasks) {
    for (const prior of task.startAfter) {
      if (!ids.has(prior) || prior === task.id) throw new DatasetError(`${task.id} start_after references unknown task ${prior}`);
    }
  }
  const streamOrder = strings(doc['stream_order'], 'stream_order');
  if (streamOrder.length !== ids.size || streamOrder.some((id) => !ids.has(id))) throw new DatasetError('stream_order must list every task exactly once');
  streamOrder.forEach((id, position) => {
    const task = tasks.find((t) => t.id === id) as DatasetTask;
    for (const prior of task.startAfter) {
      if (streamOrder.indexOf(prior) > position) throw new DatasetError(`${id} starts after ${prior}, which comes later in stream_order`);
    }
  });

  const experience = record(doc['experience'], 'experience');
  const lessons = readJson(inside(root, str(experience['lessons'], 'experience.lessons'), 'experience.lessons')) as CorpusLesson[];
  const episodes = readJson(inside(root, str(experience['episodes'], 'experience.episodes'), 'experience.episodes')) as CorpusEpisode[];
  const staticInstructions = readJson(
    inside(root, str(experience['static_instructions'], 'experience.static_instructions'), 'experience.static_instructions'),
  ) as StaticInstructions;
  for (const item of [...lessons, ...episodes, staticInstructions]) {
    str(item.key, 'experience key');
    if (!Number.isInteger(item.version) || item.version < 1) throw new DatasetError(`${item.key} version must be a positive integer`);
    for (const source of strings(item.source_task_ids, `${item.key} source_task_ids`)) {
      if (!ids.has(source)) throw new DatasetError(`${item.key} cites unknown source task ${source}`);
    }
  }
  strings(staticInstructions.constraints, 'static instructions constraints');

  const { digest, files } = computeDatasetDigest(root);
  return {
    root,
    name: str(doc['name'], 'name'),
    version: str(doc['version'], 'version'),
    description: str(doc['description'], 'description'),
    digest,
    files,
    repository: { dir: join(root, repoDir), ref: str(repository['ref'], 'repository.ref'), image: str(repository['image'], 'repository.image') },
    visibleChecks,
    governingRisk,
    tasks,
    streamOrder,
    experience: { lessons, episodes, staticInstructions },
  };
}

export function taskById(dataset: Dataset, id: string): DatasetTask {
  const task = dataset.tasks.find((t) => t.id === id);
  if (!task) throw new DatasetError(`Unknown task ${id} in dataset ${dataset.name}@${dataset.version}`);
  return task;
}

/** Held-out tasks whose family no dev task shares (experience can only transfer to them). */
export function transferTaskIds(dataset: Dataset, memorySourceTaskIds: ReadonlyArray<string>): string[] {
  const sourceFamilies = new Set(memorySourceTaskIds.map((id) => taskById(dataset, id).family));
  return dataset.tasks.filter((t) => t.role === 'held_out' && !sourceFamilies.has(t.family)).map((t) => t.id);
}

/** Every absolute path holding hidden material (oracles, references, probes). */
export function hiddenRoots(dataset: Dataset): string[] {
  return [join(dataset.root, 'hidden')];
}

function git(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync('git', [...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Copies files (repository path → source) into a working directory. */
export function applyFiles(dir: string, files: Readonly<Record<string, string>>): void {
  for (const [target, source] of Object.entries(files)) {
    const path = join(dir, repoPath(target, 'target'));
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(source, path);
  }
}

export interface SandboxRepository {
  dir: string;
  revision: string;
}

/**
 * Creates a fresh git repository outside the dataset with the sandbox files and,
 * when given, the reference solutions of `startAfter` tasks applied in order and
 * committed. Hidden oracle files are never copied.
 */
export function createSandboxRepository(dataset: Dataset, startAfter: ReadonlyArray<string>, parentDir: string = tmpdir()): SandboxRepository {
  const dir = realpathSync(mkdtempSync(join(parentDir, 'aeos-ceb-repo-')));
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.name', 'AEOS-CEB dataset']);
  git(dir, ['config', 'user.email', 'ceb-dataset@aeos.local']);
  git(dir, ['config', 'commit.gpgsign', 'false']);
  applyFiles(dir, Object.fromEntries(listFiles(dataset.repository.dir).map((path) => [path, join(dataset.repository.dir, path)])));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', `${dataset.name}@${dataset.version} sandbox`]);
  for (const prior of startAfter) {
    applyFiles(dir, taskById(dataset, prior).hidden.reference);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', `Start state: reference solution of ${prior}`]);
  }
  return { dir, revision: git(dir, ['rev-parse', 'HEAD']).trim() };
}

/** Commits files on top of the current HEAD (used by the dataset verification and fixtures). */
export function commitFiles(dir: string, files: Readonly<Record<string, string>>, message: string): string {
  applyFiles(dir, files);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '--allow-empty', '-m', message]);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

/** Paths tracked at a revision. */
export function trackedFiles(dir: string, revision: string): string[] {
  return git(dir, ['ls-tree', '-r', '--name-only', revision]).split('\n').filter((line) => line.length > 0);
}

/** Bytes of a tracked file at a revision. */
export function fileAtRevision(dir: string, revision: string, path: string): Buffer {
  return execFileSync('git', ['show', `${revision}:${path}`], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}
