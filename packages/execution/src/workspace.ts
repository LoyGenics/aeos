import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { digestOf, sha256Hex } from '@aeos/contracts';
import {
  compileStandards,
  detectRepository,
  loadRegistry,
  LOCK_PATH,
  resolveStandards,
  writeCompiled,
} from '@aeos/standards';
import type { RiskLevel } from './types.ts';

const ACTIVE_EXECUTION_LEASES = new Set<string>();
const REVISION_PATTERN = /^[0-9a-f]{40}$/;

export interface PinStandardsOptions {
  registryRoot?: string;
  role?: string | null;
  riskLevel?: RiskLevel;
  taskTypes?: string[];
  /** When true (default), unmodified runner-compiled standards files are excluded from agent diffs/commits. */
  excludeFromAgentDiff?: boolean;
}

export interface CreateWorktreeOptions {
  worktreeParentDir?: string;
  readOnly?: boolean;
  pinStandards?: boolean | PinStandardsOptions;
}

export interface WorktreeOutcome {
  baseRevision: string;
  headRevision: string;
  patch: string;
  patchDigest: string | null;
  patchSizeBytes: number;
  changedFiles: string[];
  commits: string[];
  dirty: boolean;
  /** `refs/aeos/runs/<executionId>` pinning headRevision, or null when nothing was committed. */
  revisionRef: string | null;
}

export interface GitCommitAuthor {
  name: string;
  email: string;
}

const DEFAULT_GIT_AUTHOR: GitCommitAuthor = {
  name: 'AEOS Local Runner',
  email: 'runner@aeos.local',
};

function runGit(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertSafeGitRef(ref: string): void {
  if (ref.length === 0 || ref.startsWith('-') || /\s/.test(ref)) {
    throw new Error(`Unsafe git revision reference: ${JSON.stringify(ref)}`);
  }
}

/** Namespace of the refs that keep agent revisions reachable after their worktree is removed. */
export const REVISION_REF_PREFIX = 'refs/aeos/runs/';

/** The ref an execution's revision is pinned under, or null when the id is not a safe ref component. */
export function revisionRefFor(executionId: string): string | null {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(executionId) ? `${REVISION_REF_PREFIX}${executionId}` : null;
}

export class WorktreeLease {
  readonly executionId: string;
  readonly repoDir: string;
  readonly worktreeDir: string;
  readonly baseRevision: string;
  readonly concurrentWriters = false as const;
  readonly readOnly: boolean;
  readonly standardsLockDigest: string | null;
  readonly standardsLockPath: string | null;

  private readonly tempParentDir: string;
  private readonly pinnedStandardsSnapshots: ReadonlyMap<string, string>;
  private readonly excludePinnedStandardsFromDiff: boolean;
  private isReleased = false;
  private pinnedRevisionRef: string | null = null;

  constructor(params: {
    executionId: string;
    repoDir: string;
    tempParentDir: string;
    worktreeDir: string;
    baseRevision: string;
    readOnly: boolean;
    standardsLockDigest: string | null;
    standardsLockPath: string | null;
    pinnedStandardsSnapshots: ReadonlyMap<string, string>;
    excludePinnedStandardsFromDiff: boolean;
  }) {
    this.executionId = params.executionId;
    this.repoDir = params.repoDir;
    this.tempParentDir = params.tempParentDir;
    this.worktreeDir = params.worktreeDir;
    this.baseRevision = params.baseRevision;
    this.readOnly = params.readOnly;
    this.standardsLockDigest = params.standardsLockDigest;
    this.standardsLockPath = params.standardsLockPath;
    this.pinnedStandardsSnapshots = params.pinnedStandardsSnapshots;
    this.excludePinnedStandardsFromDiff = params.excludePinnedStandardsFromDiff;
  }

  get released(): boolean {
    return this.isReleased;
  }

  private assertActive(): void {
    if (this.isReleased) {
      throw new Error(`WorktreeLease for execution "${this.executionId}" has already been released`);
    }
  }

  private isUnmodifiedRunnerStandardsFile(relPath: string): boolean {
    if (!this.excludePinnedStandardsFromDiff) return false;
    const expected = this.pinnedStandardsSnapshots.get(relPath);
    if (expected === undefined) return false;
    const absPath = join(this.worktreeDir, relPath);
    if (!existsSync(absPath)) return false;
    try {
      return readFileSync(absPath, 'utf8') === expected;
    } catch {
      return false;
    }
  }

  private listAgentUntrackedFiles(): string[] {
    this.assertActive();
    const raw = runGit(this.worktreeDir, ['ls-files', '--others', '--exclude-standard']);
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line))
      .sort();
  }

  getHeadRevision(): string {
    this.assertActive();
    const rev = runGit(this.worktreeDir, ['rev-parse', 'HEAD']).trim();
    if (!REVISION_PATTERN.test(rev)) {
      throw new Error(`Unexpected git HEAD revision: ${rev}`);
    }
    return rev;
  }

  /** Returns true if any tracked or non-runner untracked files differ from HEAD. */
  isDirty(): boolean {
    this.assertActive();
    const trackedDirty = runGit(this.worktreeDir, ['diff', '--name-only', 'HEAD'])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line));
    if (trackedDirty.length > 0) return true;
    return this.listAgentUntrackedFiles().length > 0;
  }

  /**
   * Commits current agent changes inside this detached worktree, creating a new
   * immutable git revision in the shared repository object store. Returns the
   * new HEAD SHA, or null if there were no changes to commit.
   */
  commitChanges(message: string, author: GitCommitAuthor = DEFAULT_GIT_AUTHOR): string | null {
    this.assertActive();
    if (this.readOnly) {
      throw new Error(`Cannot commit changes in read-only WorktreeLease "${this.executionId}"`);
    }

    const trackedModified = runGit(this.worktreeDir, ['diff', '--name-only', 'HEAD'])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line));
    const untracked = this.listAgentUntrackedFiles();
    const toStage = [...new Set([...trackedModified, ...untracked])].sort();

    if (toStage.length === 0) {
      const stagedOnly = runGit(this.worktreeDir, ['diff', '--cached', '--name-only']).trim();
      if (stagedOnly.length === 0) return null;
    } else {
      runGit(this.worktreeDir, ['add', '-A', '--', ...toStage]);
    }

    const stagedAfterAdd = runGit(this.worktreeDir, ['diff', '--cached', '--name-only']).trim();
    if (stagedAfterAdd.length === 0) return null;

    runGit(this.worktreeDir, [
      '-c',
      `user.name=${author.name}`,
      '-c',
      `user.email=${author.email}`,
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      message,
    ]);
    const headRevision = this.getHeadRevision();
    this.pinRevision(headRevision);
    return headRevision;
  }

  /**
   * Points `refs/aeos/runs/<executionId>` at the revision. The worktree is detached and
   * removed after the run, so without this ref the revision under review would be
   * unreachable (lost to `git gc`) and there would be nothing to merge on acceptance.
   * Refs outside `refs/worktree/` live in the shared repository, so the ref outlives
   * the worktree. Ids that are not safe ref components are not pinned.
   */
  private pinRevision(revision: string): void {
    const ref = revisionRefFor(this.executionId);
    if (!ref || !REVISION_PATTERN.test(revision)) return;
    runGit(this.worktreeDir, ['update-ref', '-m', `aeos: revision of execution ${this.executionId}`, ref, revision]);
    this.pinnedRevisionRef = ref;
  }

  /**
   * Captures the deterministic patch, sha256 patch digest, changed files list,
   * commits since baseRevision, and current HEAD revision.
   */
  captureOutcome(): WorktreeOutcome {
    this.assertActive();
    const headRevision = this.getHeadRevision();

    const commitsRaw = runGit(this.worktreeDir, ['rev-list', '--reverse', `${this.baseRevision}..HEAD`]);
    const commits = commitsRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const trackedChanged = runGit(this.worktreeDir, ['diff', '--name-only', this.baseRevision])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line));
    const untracked = this.listAgentUntrackedFiles();
    const changedFiles = [...new Set([...trackedChanged, ...untracked])].sort();

    const trackedPatch =
      trackedChanged.length > 0
        ? runGit(this.worktreeDir, ['diff', this.baseRevision, '--', ...trackedChanged])
        : '';

    const untrackedSections = untracked.map((relPath) => {
      const content = readFileSync(join(this.worktreeDir, relPath), 'utf8');
      const lines = content.split('\n');
      const addedBody = lines.map((line) => `+${line}`).join('\n');
      return [
        `diff --git a/${relPath} b/${relPath}`,
        'new file mode 100644',
        '--- /dev/null',
        `+++ b/${relPath}`,
        `@@ -0,0 +1,${lines.length} @@`,
        addedBody,
      ].join('\n');
    });

    const patchParts = [trackedPatch, ...untrackedSections].filter((part) => part.length > 0);
    const patch = patchParts.join('\n');
    const patchSizeBytes = Buffer.byteLength(patch, 'utf8');
    const patchDigest = patchSizeBytes > 0 ? `sha256:${sha256Hex(patch)}` : null;

    return {
      baseRevision: this.baseRevision,
      headRevision,
      patch,
      patchDigest,
      patchSizeBytes,
      changedFiles,
      commits,
      dirty: this.isDirty(),
      revisionRef: this.pinnedRevisionRef,
    };
  }

  /** Idempotently removes the isolated git worktree with `git worktree remove --force`. */
  release(): void {
    if (this.isReleased) return;
    this.isReleased = true;
    try {
      if (existsSync(this.worktreeDir)) {
        try {
          runGit(this.repoDir, ['worktree', 'remove', '--force', this.worktreeDir]);
        } catch {
          rmSync(this.worktreeDir, { recursive: true, force: true });
        }
      }
      try {
        runGit(this.repoDir, ['worktree', 'prune']);
      } catch {
        // Repo directory itself may already have been removed in tests.
      }
      rmSync(this.tempParentDir, { recursive: true, force: true });
    } finally {
      ACTIVE_EXECUTION_LEASES.delete(this.executionId);
    }
  }

  [Symbol.dispose](): void {
    this.release();
  }
}

/**
 * Creates a fresh single-writer isolated git worktree (`git worktree add --detach`)
 * for a single execution. Enforces `concurrent_writers: false` per execution id,
 * optionally compiles and pins `.aeos/standards.lock.json` using `@aeos/standards`.
 */
export function createIsolatedWorktree(
  repoDir: string,
  executionId: string,
  baseRevisionOrOptions?: string | CreateWorktreeOptions,
  extraOptions?: CreateWorktreeOptions,
): WorktreeLease {
  if (!executionId || executionId.trim().length === 0) {
    throw new Error('executionId must be a non-empty string');
  }
  if (ACTIVE_EXECUTION_LEASES.has(executionId)) {
    throw new Error(
      `Concurrent worktree lease rejected for execution "${executionId}" (concurrent_writers is false)`,
    );
  }

  const baseRevisionArg = typeof baseRevisionOrOptions === 'string' ? baseRevisionOrOptions : undefined;
  const options: CreateWorktreeOptions =
    typeof baseRevisionOrOptions === 'object' && baseRevisionOrOptions !== null
      ? baseRevisionOrOptions
      : (extraOptions ?? {});

  const resolvedRepoDir = realpathSync(resolve(repoDir));
  const refToResolve = baseRevisionArg ?? 'HEAD';
  assertSafeGitRef(refToResolve);
  const resolvedBaseRevision = runGit(resolvedRepoDir, ['rev-parse', '--verify', `${refToResolve}^{commit}`]).trim();
  if (!REVISION_PATTERN.test(resolvedBaseRevision)) {
    throw new Error(`Could not resolve commit revision for "${refToResolve}"`);
  }

  const parentRoot = options.worktreeParentDir ? resolve(options.worktreeParentDir) : tmpdir();
  const safeSlug = executionId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
  const tempParentDir = realpathSync(mkdtempSync(join(parentRoot, `aeos-wt-${safeSlug}-`)));
  const worktreeDir = join(tempParentDir, 'worktree');

  ACTIVE_EXECUTION_LEASES.add(executionId);

  try {
    runGit(resolvedRepoDir, ['worktree', 'add', '--detach', worktreeDir, resolvedBaseRevision]);

    let standardsLockDigest: string | null = null;
    let standardsLockPath: string | null = null;
    const pinnedStandardsSnapshots = new Map<string, string>();
    let excludePinnedStandardsFromDiff = true;

    if (options.pinStandards) {
      const pinOpts: PinStandardsOptions = typeof options.pinStandards === 'object' ? options.pinStandards : {};
      excludePinnedStandardsFromDiff = pinOpts.excludeFromAgentDiff ?? true;

      const registry = loadRegistry(pinOpts.registryRoot);
      const facts = detectRepository(worktreeDir);
      const resolution = resolveStandards(registry, {
        technologies: facts.technologies,
        projectTypes: facts.projectTypes,
        taskTypes: pinOpts.taskTypes ?? [],
        role: pinOpts.role ?? null,
        riskLevel: pinOpts.riskLevel ?? 'medium',
      });
      const compiled = compileStandards(registry, resolution, { targetDir: worktreeDir });
      writeCompiled(worktreeDir, compiled);
      for (const file of compiled.files) {
        pinnedStandardsSnapshots.set(file.path, file.content);
      }
      standardsLockPath = join(worktreeDir, LOCK_PATH);
      standardsLockDigest = digestOf(compiled.lock);
    }

    return new WorktreeLease({
      executionId,
      repoDir: resolvedRepoDir,
      tempParentDir,
      worktreeDir: realpathSync(worktreeDir),
      baseRevision: resolvedBaseRevision,
      readOnly: options.readOnly ?? false,
      standardsLockDigest,
      standardsLockPath,
      pinnedStandardsSnapshots,
      excludePinnedStandardsFromDiff,
    });
  } catch (error) {
    ACTIVE_EXECUTION_LEASES.delete(executionId);
    rmSync(tempParentDir, { recursive: true, force: true });
    throw error;
  }
}

/** Returns currently active execution ids holding worktree leases (for diagnostics/tests). */
export function activeWorktreeExecutionIds(): string[] {
  return [...ACTIVE_EXECUTION_LEASES].sort();
}
