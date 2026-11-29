import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { CommandSandbox } from '@aeos/execution';
import { commitFiles, createSandboxRepository, taskById, type Dataset, type DatasetTask, type OracleCheckKind } from './dataset.ts';

/**
 * Hidden-oracle evaluation. The revision under test is exported with
 * `git archive` into a throw-away directory outside the sandbox repository,
 * the task's hidden checks are copied next to it (`.aeos-oracle/`) and each
 * check runs as its own command through the command sandbox with the
 * directory mounted read-only. Nothing is written back to the repository, so
 * an agent never sees an oracle, and no later run of the same arm can either.
 */

export const ORACLE_DIR = '.aeos-oracle';

export interface OracleCheckResult {
  id: string;
  kind: OracleCheckKind;
  passed: boolean;
  exitCode: number;
  outputDigest: string;
  durationMs: number;
  isolation: 'container' | 'host';
}

export interface OracleEvaluation {
  taskId: string;
  revision: string;
  passed: boolean;
  checks: OracleCheckResult[];
  durationMs: number;
}

export interface VisibleCheckResult {
  id: string;
  passed: boolean;
  exitCode: number;
}

function exportRevision(repoDir: string, revision: string, parentDir: string): string {
  const dir = realpathSync(mkdtempSync(join(parentDir, 'aeos-ceb-eval-')));
  const archive = execFileSync('git', ['archive', '--format=tar', revision], { cwd: repoDir, maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-f', '-', '-C', dir], { input: archive });
  return dir;
}

/** Evaluates a task's hidden checks against one revision of a sandbox repository. */
export async function evaluateOracle(params: {
  task: DatasetTask;
  repoDir: string;
  revision: string;
  sandbox: CommandSandbox;
  parentDir?: string;
  signal?: AbortSignal;
}): Promise<OracleEvaluation> {
  const started = Date.now();
  const dir = exportRevision(params.repoDir, params.revision, params.parentDir ?? tmpdir());
  try {
    mkdirSync(join(dir, ORACLE_DIR), { recursive: true });
    const checks: OracleCheckResult[] = [];
    for (const check of params.task.hidden.checks) {
      const file = `${check.id}-${basename(check.path)}`;
      copyFileSync(check.path, join(dir, ORACLE_DIR, file));
      const result = await params.sandbox.run(dir, ['node', '--test', `${ORACLE_DIR}/${file}`], {
        access: 'read_only',
        ...(params.signal ? { signal: params.signal } : {}),
      });
      checks.push({
        id: check.id,
        kind: check.kind,
        passed: result.passed,
        exitCode: result.exitCode,
        outputDigest: result.outputDigest,
        durationMs: result.durationMs,
        isolation: result.isolation?.mode ?? params.sandbox.mode,
      });
    }
    return { taskId: params.task.id, revision: params.revision, passed: checks.every((c) => c.passed), checks, durationMs: Date.now() - started };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Runs the dataset's visible checks (what independent QA runs) against one revision. */
export async function runVisibleChecks(params: {
  dataset: Dataset;
  repoDir: string;
  revision: string;
  sandbox: CommandSandbox;
  parentDir?: string;
}): Promise<VisibleCheckResult[]> {
  const dir = exportRevision(params.repoDir, params.revision, params.parentDir ?? tmpdir());
  try {
    const results: VisibleCheckResult[] = [];
    for (const check of params.dataset.visibleChecks) {
      const result = await params.sandbox.run(dir, check.command, { access: 'read_only' });
      results.push({ id: check.id, passed: result.passed, exitCode: result.exitCode });
    }
    return results;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface ConsequenceVerification {
  taskId: string;
  startAfter: string[];
  start: { visiblePassed: boolean; oracle: OracleEvaluation };
  reference: { visiblePassed: boolean; oracle: OracleEvaluation };
  probes: Array<{ id: string; visiblePassed: boolean; failingChecks: string[]; matchesExpectation: boolean }>;
  /** Oracle fails at the start state, passes on the reference, every probe behaves as declared. */
  verified: boolean;
  problems: string[];
}

/**
 * Proves a task's declared consequences with executed checks: the oracle fails
 * at the start state, passes on the reference solution, and every consequence
 * probe passes the visible checks while failing exactly the oracle checks it
 * declares (a change that looks done but breaks a downstream consumer).
 */
export async function verifyTaskConsequences(params: {
  dataset: Dataset;
  taskId: string;
  sandbox: CommandSandbox;
  parentDir?: string;
}): Promise<ConsequenceVerification> {
  const task = taskById(params.dataset, params.taskId);
  const parentDir = params.parentDir ?? tmpdir();
  const problems: string[] = [];
  const repos: string[] = [];
  const fresh = () => {
    const repo = createSandboxRepository(params.dataset, task.startAfter, parentDir);
    repos.push(repo.dir);
    return repo;
  };
  const visible = async (dir: string, revision: string) =>
    (await runVisibleChecks({ dataset: params.dataset, repoDir: dir, revision, sandbox: params.sandbox, parentDir })).every((c) => c.passed);
  try {
    const startRepo = fresh();
    const start = {
      visiblePassed: await visible(startRepo.dir, startRepo.revision),
      oracle: await evaluateOracle({ task, repoDir: startRepo.dir, revision: startRepo.revision, sandbox: params.sandbox, parentDir }),
    };
    if (start.oracle.passed) problems.push(`${task.id}: the oracle already passes at the start state`);
    if (!start.visiblePassed) problems.push(`${task.id}: the visible checks fail at the start state`);

    const referenceRevision = commitFiles(startRepo.dir, task.hidden.reference, `Reference solution of ${task.id}`);
    const reference = {
      visiblePassed: await visible(startRepo.dir, referenceRevision),
      oracle: await evaluateOracle({ task, repoDir: startRepo.dir, revision: referenceRevision, sandbox: params.sandbox, parentDir }),
    };
    if (!reference.visiblePassed) problems.push(`${task.id}: the reference solution fails the visible checks`);
    if (!reference.oracle.passed) {
      problems.push(`${task.id}: the reference solution fails oracle checks ${reference.oracle.checks.filter((c) => !c.passed).map((c) => c.id).join(', ')}`);
    }

    const probes: ConsequenceVerification['probes'] = [];
    for (const probe of task.hidden.probes) {
      const repo = fresh();
      const revision = commitFiles(repo.dir, probe.files, `Consequence probe ${probe.id}`);
      const visiblePassed = await visible(repo.dir, revision);
      const oracle = await evaluateOracle({ task, repoDir: repo.dir, revision, sandbox: params.sandbox, parentDir });
      const failingChecks = oracle.checks.filter((c) => !c.passed).map((c) => c.id).sort();
      const expected = [...probe.expect.failingChecks].sort();
      const matchesExpectation = visiblePassed === probe.expect.visiblePasses && JSON.stringify(failingChecks) === JSON.stringify(expected);
      if (!matchesExpectation) {
        problems.push(
          `${task.id}/${probe.id}: expected visible ${String(probe.expect.visiblePasses)} and failing [${expected.join(', ')}], observed visible ${String(visiblePassed)} and failing [${failingChecks.join(', ')}]`,
        );
      }
      probes.push({ id: probe.id, visiblePassed, failingChecks, matchesExpectation });
    }
    return { taskId: task.id, startAfter: task.startAfter, start, reference, probes, verified: problems.length === 0, problems };
  } finally {
    for (const dir of repos) rmSync(dir, { recursive: true, force: true });
  }
}
