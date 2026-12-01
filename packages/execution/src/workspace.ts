import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { digestOf, sha256Hex } from '@aeos/contracts';
import {
  compileStandards,
  detectRepository,
  loadRegistry,
  LOCK_PATH,
  resolveStandards,
} from '@aeos/standards';
import type { RiskLevel, StandardsPinRecord } from './types.ts';

const ACTIVE_EXECUTION_LEASES = new Set<string>();
const REVISION_PATTERN = /^[0-9a-f]{40}$/;

export interface PinStandardsOptions {
  registryRoot?: string;
  role?: string | null;
  riskLevel?: RiskLevel;
  taskTypes?: string[];
  /** When true (default), unmodified runner-compiled standards files are excluded from agent diffs/commits. */
  excludeFromAgentDiff?: boolean;
  /**
   * Registry digest the control plane registered for the run (`agent_runs.standards_lock_digest`).
   * Compilation fails closed (`StandardsPinError`) when the local registry differs (ADR-0030).
   */
  expectedRegistryDigest?: string;
  /**
   * Standards and skills the run's context packet pinned. Compilation fails closed when the
   * compiled lock selects anything else, so the files and the supplied context say the same.
   */
  expectedSelection?: { standards: ReadonlyArray<{ id: string; version: string }>; skills: ReadonlyArray<{ key: string; version: string }> };
}

/** The compiled standards do not match what the control plane registered for the run (ADR-0030). */
export class StandardsPinError extends Error {
  readonly code = 'standards.lock_mismatch';

  constructor(message: string) {
    super(message);
    this.name = 'StandardsPinError';
  }
}

const selectionKey = (items: ReadonlyArray<{ id?: string; key?: string; version: string }>): string =>
  items.map((item) => `${item.id ?? item.key}@${item.version}`).sort().join(',');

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

// ------------------------------------------------------------------ host git hardening (ADR-0021 amendment 1)
//
// Every git command this module runs executes on the worker host, in a working tree the
// agent could write. Git can run programs named by configuration or found in the tree:
// hooks (`core.hooksPath` may point into the tree, e.g. husky's `.husky`), the fsmonitor
// hook, clean/smudge/process filters (selected by the agent-writable `.gitattributes`),
// diff drivers and external diff, signing programs, credential helpers and transports.
// None of them may run, and git never receives the worker's environment.

/** Configuration that keeps host git from running programs; passed as `GIT_CONFIG_*` so it overrides every config file. */
const HOST_GIT_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ['core.hooksPath', '/dev/null'],
  ['core.fsmonitor', 'false'],
  ['core.sshCommand', 'false'],
  ['credential.helper', ''],
  ['protocol.allow', 'never'],
  ['diff.ignoreSubmodules', 'all'],
  ['submodule.recurse', 'false'],
  ['commit.gpgSign', 'false'],
  ['tag.gpgSign', 'false'],
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
];

/** Flags for every `git diff`: never an external diff program or a textconv driver. */
const SAFE_DIFF_FLAGS: ReadonlyArray<string> = ['--no-ext-diff', '--no-textconv'];

/**
 * The complete environment of a host git command: no credentials (AEOS_API_TOKEN,
 * provider keys) and no inherited `GIT_*` variables — only PATH, HOME (operator-level
 * git config and ignores), LANG and TMPDIR, prompts and every transport disabled
 * (`GIT_ALLOW_PROTOCOL` empty overrides any `protocol.*.allow`), and `config` as
 * `GIT_CONFIG_COUNT` pairs. Exported for tests and audit logs.
 */
export function hostGitEnvironment(config: ReadonlyArray<readonly [string, string]> = HOST_GIT_CONFIG): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '/usr/bin:/bin',
    LANG: process.env['LANG'] ?? 'C.UTF-8',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
  };
  for (const key of ['HOME', 'TMPDIR'] as const) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  env['GIT_CONFIG_COUNT'] = String(config.length);
  config.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return env;
}

/** Where a host git command runs; `gitDir` pins a worktree to its git dir so its `.git` pointer file is never read. */
interface GitLocation {
  cwd: string;
  gitDir?: string;
  /** Static hardening plus the overrides that disable every configured filter driver. */
  config: ReadonlyArray<readonly [string, string]>;
}

function gitPrefix(location: Pick<GitLocation, 'cwd' | 'gitDir'>): string[] {
  return ['--no-pager', ...(location.gitDir ? [`--git-dir=${location.gitDir}`, `--work-tree=${location.cwd}`] : [])];
}

function execGit(location: Pick<GitLocation, 'cwd' | 'gitDir'>, config: GitLocation['config'], args: ReadonlyArray<string>): string {
  return execFileSync('git', [...gitPrefix(location), ...args], {
    cwd: location.cwd,
    env: hostGitEnvironment(config),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Hardening for a repository location: the static configuration plus, for every filter
 * driver defined in any config scope (includes followed), empty clean/smudge/process
 * commands and `required = false`, so no filter program runs (git skips empty commands).
 * Content is committed and checked out unfiltered (e.g. Git LFS pointers stay pointers).
 */
function hardenedLocation(cwd: string, gitDir?: string): GitLocation {
  const listed = execGit({ cwd, ...(gitDir ? { gitDir } : {}) }, HOST_GIT_CONFIG, ['config', '--list', '-z']);
  const drivers = new Set<string>();
  for (const entry of listed.split('\0')) {
    const key = entry.split('\n', 1)[0] ?? '';
    const match = /^filter\.(.+)\.[^.]+$/.exec(key);
    if (match?.[1]) drivers.add(match[1]);
  }
  const filterOverrides = [...drivers].sort().flatMap((name) => [
    [`filter.${name}.clean`, ''],
    [`filter.${name}.smudge`, ''],
    [`filter.${name}.process`, ''],
    [`filter.${name}.required`, 'false'],
  ] as const);
  return { cwd, ...(gitDir ? { gitDir } : {}), config: [...HOST_GIT_CONFIG, ...filterOverrides] };
}

function runGit(location: GitLocation, args: ReadonlyArray<string>): string {
  return execGit(location, location.config, args);
}

/** The worktree's `.git` pointer changed after AEOS created it: nothing git reports from it is trusted. */
export class WorktreeIntegrityError extends Error {
  readonly code = 'isolation.workspace_tampered';

  constructor(message: string) {
    super(message);
    this.name = 'WorktreeIntegrityError';
  }
}

/**
 * Reads the pointer `git worktree add` just wrote (before any agent action) and checks
 * that it names this repository's `worktrees/<id>` git dir.
 */
function resolveWorktreeGitDir(repo: GitLocation, worktreeDir: string): { gitDir: string; pointer: string } {
  const pointer = readFileSync(join(worktreeDir, '.git'), 'utf8');
  const match = /^gitdir: (.+)$/m.exec(pointer);
  if (!match?.[1]) throw new WorktreeIntegrityError(`New worktree ${worktreeDir} has no gitdir pointer`);
  const gitDir = realpathSync(resolve(worktreeDir, match[1].trim()));
  const commonDir = realpathSync(resolve(repo.cwd, runGit(repo, ['rev-parse', '--git-common-dir']).trim()));
  if (!gitDir.startsWith(join(commonDir, 'worktrees') + sep)) {
    throw new WorktreeIntegrityError(`New worktree ${worktreeDir} points outside the repository's worktrees directory`);
  }
  return { gitDir, pointer };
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
  /** The worktree's git dir (`<common dir>/worktrees/<id>`), pinned at creation; host git never re-reads the `.git` pointer. */
  readonly gitDir: string;
  /** Files compiled from the registry into this worktree (null when standards were not pinned). */
  readonly standardsPin: StandardsPinRecord | null;

  private readonly tempParentDir: string;
  private readonly repoGit: GitLocation;
  private readonly worktreeGit: GitLocation;
  /** Exact `.git` pointer content written by `git worktree add`, before any agent action. */
  private readonly gitPointer: string;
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
    standardsPin?: StandardsPinRecord | null;
    pinnedStandardsSnapshots: ReadonlyMap<string, string>;
    excludePinnedStandardsFromDiff: boolean;
    repoGit: GitLocation;
    worktreeGit: GitLocation;
    gitPointer: string;
  }) {
    this.executionId = params.executionId;
    this.repoDir = params.repoDir;
    this.tempParentDir = params.tempParentDir;
    this.worktreeDir = params.worktreeDir;
    this.baseRevision = params.baseRevision;
    this.readOnly = params.readOnly;
    this.standardsLockDigest = params.standardsLockDigest;
    this.standardsLockPath = params.standardsLockPath;
    this.standardsPin = params.standardsPin ?? null;
    this.pinnedStandardsSnapshots = params.pinnedStandardsSnapshots;
    this.excludePinnedStandardsFromDiff = params.excludePinnedStandardsFromDiff;
    this.repoGit = params.repoGit;
    this.worktreeGit = params.worktreeGit;
    this.gitDir = params.worktreeGit.gitDir ?? '';
    this.gitPointer = params.gitPointer;
  }

  get released(): boolean {
    return this.isReleased;
  }

  private assertActive(): void {
    if (this.isReleased) {
      throw new Error(`WorktreeLease for execution "${this.executionId}" has already been released`);
    }
  }

  /**
   * Null while the worktree's `.git` pointer is exactly the file `git worktree add`
   * wrote; otherwise what changed. The pointer lives in the agent-writable tree: a
   * rewritten pointer could aim git at a git dir the agent built (its own hooks and
   * config), so the runner fails the run instead of trusting the outcome.
   */
  integrityProblem(): string | null {
    const pointerPath = join(this.worktreeDir, '.git');
    let stat;
    try {
      stat = lstatSync(pointerPath);
    } catch {
      return 'the worktree .git pointer was removed';
    }
    if (!stat.isFile()) return 'the worktree .git pointer was replaced by a directory or link';
    try {
      return readFileSync(pointerPath, 'utf8') === this.gitPointer ? null : 'the worktree .git pointer was rewritten';
    } catch {
      return 'the worktree .git pointer could not be read';
    }
  }

  /**
   * Null while every file compiled from the standards registry is exactly what the
   * runner wrote (a regular file with the same bytes); otherwise which files changed.
   * The pinned files are instructions generated from the registry only: an agent that
   * rewrites, replaces or removes them is tampering with its own governance, so the
   * runner fails the run instead of committing or trusting the outcome (ADR-0030).
   */
  standardsPinProblem(): string | null {
    if (!this.standardsPin) return null;
    const changed: string[] = [];
    for (const [relPath, expected] of this.pinnedStandardsSnapshots) {
      const absPath = join(this.worktreeDir, relPath);
      try {
        const stat = lstatSync(absPath);
        if (!stat.isFile() || readFileSync(absPath, 'utf8') !== expected) changed.push(relPath);
      } catch {
        changed.push(relPath);
      }
    }
    if (changed.length === 0) return null;
    return `the standards files compiled from the registry were changed: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}`;
  }

  /** Runs a hardened git command pinned to this worktree's git dir, after checking the pointer is intact. */
  private git(args: ReadonlyArray<string>): string {
    this.assertActive();
    const problem = this.integrityProblem();
    if (problem) {
      throw new WorktreeIntegrityError(`Worktree of execution "${this.executionId}" is not trusted: ${problem}`);
    }
    return runGit(this.worktreeGit, args);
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
    const raw = this.git(['ls-files', '--others', '--exclude-standard']);
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line))
      .sort();
  }

  getHeadRevision(): string {
    this.assertActive();
    const rev = this.git(['rev-parse', 'HEAD']).trim();
    if (!REVISION_PATTERN.test(rev)) {
      throw new Error(`Unexpected git HEAD revision: ${rev}`);
    }
    return rev;
  }

  /** Returns true if any tracked or non-runner untracked files differ from HEAD. */
  isDirty(): boolean {
    this.assertActive();
    const trackedDirty = this.git(['diff', ...SAFE_DIFF_FLAGS, '--name-only', 'HEAD'])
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

    const trackedModified = this.git(['diff', ...SAFE_DIFF_FLAGS, '--name-only', 'HEAD'])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line));
    const untracked = this.listAgentUntrackedFiles();
    const toStage = [...new Set([...trackedModified, ...untracked])].sort();

    if (toStage.length === 0) {
      const stagedOnly = this.git(['diff', ...SAFE_DIFF_FLAGS, '--cached', '--name-only']).trim();
      if (stagedOnly.length === 0) return null;
    } else {
      this.git(['add', '-A', '--', ...toStage]);
    }

    const stagedAfterAdd = this.git(['diff', ...SAFE_DIFF_FLAGS, '--cached', '--name-only']).trim();
    if (stagedAfterAdd.length === 0) return null;

    // Hooks are off (core.hooksPath=/dev/null) and also skipped (--no-verify); --quiet skips the diffstat summary.
    this.git(['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`, 'commit', '--no-verify', '--quiet', '-m', message]);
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
    this.git(['update-ref', '-m', `aeos: revision of execution ${this.executionId}`, ref, revision]);
    this.pinnedRevisionRef = ref;
  }

  /**
   * Captures the deterministic patch, sha256 patch digest, changed files list,
   * commits since baseRevision, and current HEAD revision.
   */
  captureOutcome(): WorktreeOutcome {
    this.assertActive();
    const headRevision = this.getHeadRevision();

    const commitsRaw = this.git(['rev-list', '--reverse', `${this.baseRevision}..HEAD`]);
    const commits = commitsRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const trackedChanged = this.git(['diff', ...SAFE_DIFF_FLAGS, '--name-only', this.baseRevision])
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !this.isUnmodifiedRunnerStandardsFile(line));
    const untracked = this.listAgentUntrackedFiles();
    const changedFiles = [...new Set([...trackedChanged, ...untracked])].sort();

    const trackedPatch =
      trackedChanged.length > 0
        ? this.git(['diff', ...SAFE_DIFF_FLAGS, this.baseRevision, '--', ...trackedChanged])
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
          runGit(this.repoGit, ['worktree', 'remove', '--force', this.worktreeDir]);
        } catch {
          rmSync(this.worktreeDir, { recursive: true, force: true });
        }
      }
      try {
        runGit(this.repoGit, ['worktree', 'prune']);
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
  const repoGit = hardenedLocation(resolvedRepoDir);
  const refToResolve = baseRevisionArg ?? 'HEAD';
  assertSafeGitRef(refToResolve);
  const resolvedBaseRevision = runGit(repoGit, ['rev-parse', '--verify', `${refToResolve}^{commit}`]).trim();
  if (!REVISION_PATTERN.test(resolvedBaseRevision)) {
    throw new Error(`Could not resolve commit revision for "${refToResolve}"`);
  }

  const parentRoot = options.worktreeParentDir ? resolve(options.worktreeParentDir) : tmpdir();
  const safeSlug = executionId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
  const tempParentDir = realpathSync(mkdtempSync(join(parentRoot, `aeos-wt-${safeSlug}-`)));
  const worktreeDir = join(tempParentDir, 'worktree');

  ACTIVE_EXECUTION_LEASES.add(executionId);

  try {
    runGit(repoGit, ['worktree', 'add', '--detach', worktreeDir, resolvedBaseRevision]);
    const realWorktreeDir = realpathSync(worktreeDir);
    const { gitDir, pointer: gitPointer } = resolveWorktreeGitDir(repoGit, realWorktreeDir);
    const worktreeGit = hardenedLocation(realWorktreeDir, gitDir);

    let standardsLockDigest: string | null = null;
    let standardsLockPath: string | null = null;
    let standardsPin: StandardsPinRecord | null = null;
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
      if (pinOpts.expectedRegistryDigest !== undefined && registry.digest !== pinOpts.expectedRegistryDigest) {
        throw new StandardsPinError(
          `The local standards registry (${registry.digest}) is not the one registered for the run (${pinOpts.expectedRegistryDigest}); refusing to compile instructions into the worktree.`,
        );
      }
      const compiled = compileStandards(registry, resolution, { targetDir: worktreeDir });
      if (pinOpts.expectedSelection) {
        const lock = compiled.lock as { standards: Array<{ id: string; version: string }>; skills: Array<{ key: string; version: string }> };
        const compiledSelection = `${selectionKey(lock.standards)}|${selectionKey(lock.skills)}`;
        const expected = `${selectionKey(pinOpts.expectedSelection.standards)}|${selectionKey(pinOpts.expectedSelection.skills)}`;
        if (compiledSelection !== expected) {
          throw new StandardsPinError(
            `The standards compiled for the worktree (${compiledSelection || 'none'}) differ from those the run's context packet pinned (${expected || 'none'}).`,
          );
        }
      }
      // Only the generated files are written: stale skill directories the compiler would remove stay
      // untouched, so pinning never deletes repository files (which would become part of the agent's diff).
      for (const file of compiled.files) {
        const path = join(worktreeDir, file.path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.content);
        pinnedStandardsSnapshots.set(file.path, file.content);
      }
      standardsLockPath = join(worktreeDir, LOCK_PATH);
      standardsLockDigest = digestOf(compiled.lock);
      const outputs = (compiled.lock as { outputs: Array<{ path: string; sha256: string }> }).outputs;
      const block = outputs.find((output) => output.path === 'AGENTS.md#aeos:standards');
      standardsPin = {
        registry_digest: registry.digest,
        lock_digest: standardsLockDigest,
        instructions_digest: `sha256:${block?.sha256 ?? sha256Hex('')}`,
        files: compiled.files.map((file) => ({ path: file.path, sha256: sha256Hex(file.content) })).slice(0, 64),
      };
    }

    return new WorktreeLease({
      executionId,
      repoDir: resolvedRepoDir,
      tempParentDir,
      worktreeDir: realWorktreeDir,
      baseRevision: resolvedBaseRevision,
      readOnly: options.readOnly ?? false,
      standardsLockDigest,
      standardsLockPath,
      standardsPin,
      pinnedStandardsSnapshots,
      excludePinnedStandardsFromDiff,
      repoGit,
      worktreeGit,
      gitPointer,
    });
  } catch (error) {
    ACTIVE_EXECUTION_LEASES.delete(executionId);
    rmSync(tempParentDir, { recursive: true, force: true });
    try {
      runGit(repoGit, ['worktree', 'prune']);
    } catch {
      // Best effort: the registration is pruned on the next release or `git worktree prune`.
    }
    throw error;
  }
}

/** Returns currently active execution ids holding worktree leases (for diagnostics/tests). */
export function activeWorktreeExecutionIds(): string[] {
  return [...ACTIVE_EXECUTION_LEASES].sort();
}
