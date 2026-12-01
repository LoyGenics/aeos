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

/** Extra environment (e.g. `GIT_INDEX_FILE`, author identity) and standard input of one git command. */
interface GitExtras {
  env?: Record<string, string>;
  input?: string | Buffer;
}

function execGitRaw(location: Pick<GitLocation, 'cwd' | 'gitDir'>, config: GitLocation['config'], args: ReadonlyArray<string>, extras: GitExtras = {}): Buffer {
  return execFileSync('git', [...gitPrefix(location), ...args], {
    cwd: location.cwd,
    env: { ...hostGitEnvironment(config), ...(extras.env ?? {}) },
    ...(extras.input !== undefined ? { input: extras.input } : {}),
    stdio: [extras.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
}

function execGit(location: Pick<GitLocation, 'cwd' | 'gitDir'>, config: GitLocation['config'], args: ReadonlyArray<string>, extras: GitExtras = {}): string {
  return execGitRaw(location, config, args, extras).toString('utf8');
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

function runGit(location: GitLocation, args: ReadonlyArray<string>, extras: GitExtras = {}): string {
  return execGit(location, location.config, args, extras);
}

// ------------------------------------------------------------------ pinned standards in committed history (ADR-0030 amendment, QA2)

/** Flags for raw tree comparisons: full object ids, no rename pairing, submodule changes always shown. */
const RAW_DIFF_FLAGS: ReadonlyArray<string> = ['-r', '-z', '--raw', '--no-renames', '--no-abbrev', '--ignore-submodules=none'];
const REGULAR_FILE_MODES = new Set(['100644', '100755']);
const ABSENT_MODE = '000000';
const TREE_MODE = '040000';

/** One path that differs between two trees (or a tree and the index), from `git diff-tree`/`diff-index --raw -z`. */
interface RawTreeChange {
  newMode: string;
  newOid: string;
  status: string;
  path: string;
}

function parseRawChanges(output: string): RawTreeChange[] {
  const fields = output.split('\0');
  const changes: RawTreeChange[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const meta = fields[index] ?? '';
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])\d*$/.exec(meta);
    if (!match) throw new Error(`Unexpected git raw diff record: ${JSON.stringify(meta.slice(0, 120))}`);
    changes.push({ newMode: match[2] as string, newOid: match[4] as string, status: match[5] as string, path: fields[index + 1] ?? '' });
  }
  return changes;
}

/** Tree entries (`mode`, `oid`) at exactly `paths` in `revision` (paths absent there are not in the map). */
function parseTreeEntries(output: string, paths: ReadonlySet<string>): Map<string, { mode: string; oid: string }> {
  const entries = new Map<string, { mode: string; oid: string }>();
  for (const record of output.split('\0')) {
    const match = /^(\d{6}) \S+ ([0-9a-f]+)\t(.*)$/s.exec(record);
    if (match && paths.has(match[3] as string)) entries.set(match[3] as string, { mode: match[1] as string, oid: match[2] as string });
  }
  return entries;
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
  /** Git blob id of each compiled standards file (what `git add` stores for the unmodified file). */
  private readonly pinnedStandardsBlobs: ReadonlyMap<string, string>;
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
    pinnedStandardsBlobs?: ReadonlyMap<string, string>;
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
    this.pinnedStandardsBlobs = params.pinnedStandardsBlobs ?? new Map();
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
  private git(args: ReadonlyArray<string>, extras: GitExtras = {}): string {
    return this.gitRaw(args, extras).toString('utf8');
  }

  private gitRaw(args: ReadonlyArray<string>, extras: GitExtras = {}): Buffer {
    this.assertActive();
    const problem = this.integrityProblem();
    if (problem) {
      throw new WorktreeIntegrityError(`Worktree of execution "${this.executionId}" is not trusted: ${problem}`);
    }
    return execGitRaw(this.worktreeGit, this.worktreeGit.config, args, extras);
  }

  /** True when the compiled standards files must never be part of the agent's revision. */
  private get stripsPinnedStandards(): boolean {
    return this.standardsPin !== null && this.excludePinnedStandardsFromDiff;
  }

  /**
   * How a path that differs from the base revision relates to the compiled standards files:
   * `compiled` when it is a pinned file carrying exactly the bytes the runner compiled (a
   * regular file), `tampered` when it is a pinned file with any other content, type or a
   * removal, a case variant of one (the same file on a case-insensitive file system), a
   * non-directory in place of one of its parent directories, or anything inside a pinned
   * file's path; otherwise `unrelated`. Paths equal to the base revision never appear.
   */
  private pinnedChangeKind(change: RawTreeChange): 'unrelated' | 'compiled' | 'tampered' {
    let kind: 'unrelated' | 'compiled' | 'tampered' = 'unrelated';
    const changed = change.path.toLowerCase();
    for (const pinned of this.pinnedStandardsSnapshots.keys()) {
      const lowered = pinned.toLowerCase();
      if (change.path === pinned) {
        const compiled =
          change.status !== 'U' && REGULAR_FILE_MODES.has(change.newMode) && change.newOid === this.pinnedStandardsBlobs.get(pinned);
        if (!compiled) return 'tampered';
        kind = 'compiled';
      } else if (changed === lowered) {
        if (change.newMode !== ABSENT_MODE) return 'tampered';
      } else if (lowered.startsWith(`${changed}/`)) {
        if (change.newMode !== ABSENT_MODE && change.newMode !== TREE_MODE) return 'tampered';
      } else if (changed.startsWith(`${lowered}/`)) {
        if (change.newMode !== ABSENT_MODE) return 'tampered';
      }
    }
    return kind;
  }

  private rawChanges(args: ReadonlyArray<string>): RawTreeChange[] {
    return parseRawChanges(this.git(args));
  }

  /** Every commit reachable from HEAD and not from the base revision, and HEAD itself when it moved. */
  private commitsSinceBase(): string[] {
    const head = this.getHeadRevision();
    const commits = this.git(['rev-list', '--topo-order', '--reverse', `${this.baseRevision}..HEAD`])
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => REVISION_PATTERN.test(line));
    if (head !== this.baseRevision && !commits.includes(head)) commits.push(head);
    return commits;
  }

  private pinnedTreeEntries(revision: string): Map<string, { mode: string; oid: string }> {
    const paths = [...this.pinnedStandardsSnapshots.keys()];
    return parseTreeEntries(this.git(['ls-tree', '-r', '-z', '--full-tree', revision, '--', ...paths]), new Set(paths));
  }

  /**
   * Null when no commit since the base revision and nothing staged in the index carries
   * a standards file with content other than its base-revision content (or absence) or
   * the exact bytes the runner compiled; otherwise which paths and where. The working-tree
   * check (`standardsPinProblem`) cannot see this: an agent with git can commit an edited
   * AGENTS.md or lock and then put the compiled bytes back (ADR-0030 amendment, QA2-R1).
   */
  committedStandardsPinProblem(): string | null {
    if (!this.standardsPin) return null;
    const findings: string[] = [];
    const inspect = (where: string, changes: RawTreeChange[]) => {
      for (const change of changes) {
        if (this.pinnedChangeKind(change) === 'tampered') findings.push(`${change.path} (${where})`);
      }
    };
    inspect('staged', this.rawChanges(['diff-index', '--cached', ...RAW_DIFF_FLAGS, this.baseRevision]));
    for (const commit of this.commitsSinceBase()) {
      inspect(`commit ${commit.slice(0, 12)}`, this.rawChanges(['diff-tree', '-t', ...RAW_DIFF_FLAGS, this.baseRevision, commit]));
    }
    if (findings.length === 0) return null;
    return `the standards files compiled from the registry were committed or staged with other content: ${findings.slice(0, 5).join(', ')}${findings.length > 5 ? ` and ${findings.length - 5} more` : ''}`;
  }

  /**
   * Builds the tree of `commit` with every pinned path restored to its base-revision entry
   * (or removed when absent at base), in a private index file; the worktree and its index
   * are not touched.
   */
  private treeWithBaseStandards(commit: string, baseEntries: ReadonlyMap<string, { mode: string; oid: string }>, indexFile: string): string {
    const env = { GIT_INDEX_FILE: indexFile };
    this.git(['read-tree', commit], { env });
    this.setPinnedIndexEntries(baseEntries, env);
    return this.git(['write-tree'], { env }).trim();
  }

  /** Index entries of the pinned paths become `entries` (paths not in `entries` are removed from the index). */
  private setPinnedIndexEntries(entries: ReadonlyMap<string, { mode: string; oid: string }>, env: Record<string, string> = {}): void {
    const paths = [...this.pinnedStandardsSnapshots.keys()];
    const present = paths.filter((path) => entries.has(path));
    const absent = paths.filter((path) => !entries.has(path));
    if (present.length > 0) {
      this.git(['update-index', '--add', ...present.flatMap((path) => {
        const entry = entries.get(path) as { mode: string; oid: string };
        return ['--cacheinfo', `${entry.mode},${entry.oid},${path}`];
      })], { env });
    }
    if (absent.length > 0) this.git(['update-index', '--force-remove', '--', ...absent], { env });
  }

  /** A copy of `commit` with `tree` and `parents`: same author (name, email, date) and message; the runner commits it. */
  private recommit(commit: string, tree: string, parents: ReadonlyArray<string>, committer: GitCommitAuthor): string {
    const raw = this.gitRaw(['cat-file', 'commit', commit]);
    const split = raw.indexOf('\n\n');
    const header = (split >= 0 ? raw.subarray(0, split) : raw).toString('utf8');
    const message = split >= 0 ? raw.subarray(split + 2) : Buffer.alloc(0);
    const author = /^author (.*) <([^>]*)> (\d+) ([+-]\d{4})$/m.exec(header);
    if (!author) throw new Error(`Commit ${commit} has no readable author; its revision cannot be rebuilt without the standards files`);
    const encoding = /^encoding (\S+)$/m.exec(header)?.[1];
    const env = {
      GIT_AUTHOR_NAME: author[1] as string,
      GIT_AUTHOR_EMAIL: author[2] as string,
      GIT_AUTHOR_DATE: `@${author[3] as string} ${author[4] as string}`,
      GIT_COMMITTER_NAME: committer.name,
      GIT_COMMITTER_EMAIL: committer.email,
    };
    const args = [...(encoding ? ['-c', `i18n.commitEncoding=${encoding}`] : []), 'commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent])];
    const rebuilt = this.git(args, { env, input: message }).trim();
    if (!REVISION_PATTERN.test(rebuilt)) throw new Error(`Unexpected commit id from git commit-tree: ${rebuilt}`);
    return rebuilt;
  }

  /**
   * Keeps the runner-compiled standards files out of the revision under review (ADR-0030):
   * every commit since the base revision that carries a pinned file (the agent staged
   * everything, e.g. `git add -A && git commit`) is rebuilt with the pinned paths at their
   * base-revision content, or absent when absent at base, keeping the agent's other changes,
   * author identity and message; descendants are rebuilt onto the new commits, and a commit
   * left empty by this is dropped. HEAD moves to the rebuilt revision (pinned under
   * `refs/aeos/runs/<executionId>`) and the index entries of the pinned paths are reset, so
   * neither the agent's staging nor the runner's own commit can carry them. The working
   * tree is not touched. Call only after `committedStandardsPinProblem()` returned null.
   * Returns the rebuilt HEAD, or null when nothing had to be rebuilt.
   */
  excludeStandardsFromRevision(committer: GitCommitAuthor = DEFAULT_GIT_AUTHOR): string | null {
    this.assertActive();
    if (!this.stripsPinnedStandards) return null;
    const pinned = new Set(this.pinnedStandardsSnapshots.keys());
    const baseEntries = this.pinnedTreeEntries(this.baseRevision);
    const head = this.getHeadRevision();
    const range = this.git(['rev-list', '--topo-order', '--reverse', '--parents', `${this.baseRevision}..HEAD`])
      .split('\n')
      .map((line) => line.trim().split(' '))
      .filter((ids) => ids.every((id) => REVISION_PATTERN.test(id)));
    const treeOf = (revision: string) => this.git(['rev-parse', `${revision}^{tree}`]).trim();
    const rebuilt = new Map<string, string>();
    const indexFile = join(this.tempParentDir, `aeos-standards-${process.pid}.index`);
    try {
      for (const [commit, ...parents] of range) {
        if (!commit) continue;
        const newParents = [...new Set(parents.map((parent) => rebuilt.get(parent) ?? parent))];
        const parentsChanged = newParents.length !== parents.length || newParents.some((parent, index) => parent !== parents[index]);
        const carriesStandards = this.rawChanges(['diff-tree', ...RAW_DIFF_FLAGS, this.baseRevision, commit]).some((change) => pinned.has(change.path));
        if (!carriesStandards && !parentsChanged) continue;
        const tree = carriesStandards ? this.treeWithBaseStandards(commit, baseEntries, indexFile) : treeOf(commit);
        const onlyParent = newParents.length === 1 && parents.length === 1 ? newParents[0] : undefined;
        if (carriesStandards && onlyParent && tree === treeOf(onlyParent) && treeOf(commit) !== treeOf(parents[0] as string)) {
          // The commit only added the standards files: nothing of the agent's work is left in it.
          rebuilt.set(commit, onlyParent);
          continue;
        }
        rebuilt.set(commit, this.recommit(commit, tree, newParents, committer));
      }
    } finally {
      rmSync(indexFile, { force: true });
    }
    const newHead = rebuilt.get(head) ?? head;
    if (newHead !== head) {
      this.git(['update-ref', '--no-deref', '-m', `aeos: standards files excluded from the revision of execution ${this.executionId}`, 'HEAD', newHead, head]);
      if (newHead !== this.baseRevision) this.pinRevision(newHead);
    }
    this.setPinnedIndexEntries(this.pinnedTreeEntries('HEAD'));
    return newHead !== head ? newHead : null;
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

    if (toStage.length > 0) this.git(['add', '-A', '--', ...toStage]);
    // Whatever was staged, the runner's commit never carries the compiled standards files (ADR-0030).
    if (this.stripsPinnedStandards) this.setPinnedIndexEntries(this.pinnedTreeEntries('HEAD'));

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
    if (this.stripsPinnedStandards && headRevision !== this.baseRevision) {
      // changedFiles and the patch hide unmodified standards files; the revision itself must not carry them either.
      const carried = this.rawChanges(['diff-tree', ...RAW_DIFF_FLAGS, this.baseRevision, headRevision])
        .filter((change) => this.pinnedStandardsSnapshots.has(change.path))
        .map((change) => change.path);
      if (carried.length > 0) {
        throw new Error(
          `Revision ${headRevision} of execution "${this.executionId}" carries standards files compiled by the runner (${carried.slice(0, 5).join(', ')}); call excludeStandardsFromRevision() before capturing the outcome`,
        );
      }
    }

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
    const pinnedStandardsBlobs = new Map<string, string>();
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
      // The blob id `git add` gives each unmodified file, to recognise it in commits and the index.
      const paths = [...pinnedStandardsSnapshots.keys()];
      if (paths.length > 0) {
        const oids = runGit(worktreeGit, ['hash-object', '--no-filters', '--', ...paths]).split('\n').map((line) => line.trim()).filter(Boolean);
        if (oids.length !== paths.length) throw new Error('Could not hash the compiled standards files');
        paths.forEach((path, index) => pinnedStandardsBlobs.set(path, oids[index] as string));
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
      pinnedStandardsBlobs,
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
