import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix } from 'node:path';
import { digestOf } from '@aeos/contracts';
import { runCommandInWorkspace } from './runner.ts';
import type { CommandSandbox, WorkspaceCommandResult } from './sandbox.ts';
import type { ConsequenceChainRecord, ConsequenceClaimRecord, ConsequenceEffect, ConsequenceLinkRecord, EpistemicStatus } from './types.ts';
import { createIsolatedWorktree } from './workspace.ts';

/**
 * Consequence tracing for the software vertical slice (ADR-0031). Three tool steps, all
 * deterministic and recorded as evidence:
 *
 * 1. **Static dependency analysis** of the changed revision: relative imports
 *    (`import`/`export … from`, `import()`, `require()`) of JavaScript/TypeScript files and
 *    `require_relative` of Ruby files, plus the identifiers each file exports. It sees
 *    neither dynamic module names nor runtime data flow; the chain says so.
 * 2. **Controlled patch reversal** when a check regressed: on a scratch worktree of the
 *    changed revision, one changed file at a time is restored to its base content,
 *    committed, and the regressed checks run again through the run's command sandbox
 *    (read-only, Docker when configured). A check that passes again with that single
 *    file reverted is experimentally supported evidence that the file's change is
 *    necessary for the failure on this revision — nothing more general.
 * 3. **Chain building** from those facts and the before/after comparisons: observed
 *    dependency edges, observed check results, correlated or experimentally supported
 *    effects, inferred propagation mechanisms. Every link carries alternative
 *    explanations and uncertainty; `@aeos/contracts` `checkConsequenceChains` rejects a
 *    status its evidence does not support.
 */

// ------------------------------------------------------------------ static analysis

export interface DependencyEdge {
  /** The file that imports. */
  dependent: string;
  /** The file it imports. */
  dependency: string;
}

export interface DependencyAnalysis {
  revision: string;
  files: number;
  /** True when the file limit was reached (the graph is then incomplete). */
  truncated: boolean;
  edges: DependencyEdge[];
  /** Exported identifiers per file (files that export nothing recognisable are omitted). */
  exports: Record<string, string[]>;
  /** sha256 of the canonical analysis (revision, edges, exports). */
  digest: string;
}

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|rb)$/;
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', 'tmp', 'coverage']);
const JS_EXTENSIONS = ['.mjs', '.js', '.ts', '.tsx', '.jsx', '.cjs', '.mts', '.cts'];
export const DEPENDENCY_SCAN_LIMITS = Object.freeze({ maxFiles: 2000, maxFileBytes: 256 * 1024, maxExportsPerFile: 50 });

const JS_IMPORT_PATTERNS = [
  /\bimport\s+(?:[\w$*{}\s,]+?\s+from\s+)?['"]([^'"\n]+)['"]/g,
  /\bexport\s+(?:\*|\{[^}]*\})(?:\s+as\s+[\w$]+)?\s+from\s+['"]([^'"\n]+)['"]/g,
  /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\(\s*['"]([^'"\n]+)['"]\s*\)/g,
];
const RUBY_REQUIRE = /\brequire_relative\s*\(?\s*['"]([^'"\n]+)['"]/g;
const JS_EXPORT_DECLARATION = /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g;
const JS_EXPORT_LIST = /\bexport\s*\{([^}]*)\}/g;
const RUBY_CONSTANT = /^\s*(?:class|module)\s+([A-Z][\w:]*)/gm;

function listSourceFiles(root: string): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  let truncated = false;
  const walk = (relative: string) => {
    if (truncated) return;
    const entries = readdirSync(join(root, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path);
      } else if (entry.isFile() && SOURCE_FILE.test(entry.name)) {
        if (files.length >= DEPENDENCY_SCAN_LIMITS.maxFiles) {
          truncated = true;
          return;
        }
        files.push(path);
      }
    }
  };
  walk('');
  return { files, truncated };
}

function matches(pattern: RegExp, text: string): string[] {
  return [...text.matchAll(pattern)].map((match) => match[1] as string);
}

function resolveImport(from: string, specifier: string, known: ReadonlySet<string>, ruby: boolean): string | null {
  if (!ruby && !specifier.startsWith('./') && !specifier.startsWith('../')) return null;
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  if (base.startsWith('../') || base === '..') return null;
  const candidates = ruby
    ? [base, `${base}.rb`]
    : [
        base,
        ...JS_EXTENSIONS.map((extension) => `${base}${extension}`),
        ...JS_EXTENSIONS.map((extension) => `${base}/index${extension}`),
        // TypeScript ESM: './x.js' names './x.ts'.
        ...(base.endsWith('.js') ? ['.ts', '.tsx', '.mts'].map((extension) => base.replace(/\.js$/, extension)) : []),
      ];
  return candidates.find((candidate) => known.has(candidate)) ?? null;
}

function exportedNames(file: string, text: string): string[] {
  const names = file.endsWith('.rb')
    ? matches(RUBY_CONSTANT, text)
    : [
        ...matches(JS_EXPORT_DECLARATION, text),
        ...matches(JS_EXPORT_LIST, text).flatMap((list) =>
          list.split(',').map((part) => part.trim().split(/\s+as\s+/).pop()?.trim() ?? '').filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default'),
        ),
      ];
  return [...new Set(names)].slice(0, DEPENDENCY_SCAN_LIMITS.maxExportsPerFile);
}

/** Static import graph of the source files under `root` (a checkout of `revision`). */
export function analyzeStaticDependencies(root: string, revision: string): DependencyAnalysis {
  const { files, truncated } = listSourceFiles(root);
  const known = new Set(files);
  const edges = new Map<string, DependencyEdge>();
  const exports: Record<string, string[]> = {};
  for (const file of files) {
    const path = join(root, file);
    if (lstatSync(path).size > DEPENDENCY_SCAN_LIMITS.maxFileBytes) continue;
    const text = readFileSync(path, 'utf8');
    const ruby = file.endsWith('.rb');
    const specifiers = ruby ? matches(RUBY_REQUIRE, text) : JS_IMPORT_PATTERNS.flatMap((pattern) => matches(pattern, text));
    for (const specifier of specifiers) {
      const dependency = resolveImport(file, specifier, known, ruby);
      if (dependency && dependency !== file) edges.set(`${file}\u0000${dependency}`, { dependent: file, dependency });
    }
    const names = exportedNames(file, text);
    if (names.length > 0) exports[file] = names;
  }
  const sorted = [...edges.values()].sort((a, b) => (a.dependent === b.dependent ? (a.dependency < b.dependency ? -1 : 1) : a.dependent < b.dependent ? -1 : 1));
  return { revision, files: files.length, truncated, edges: sorted, exports, digest: digestOf({ revision, edges: sorted, exports }) };
}

/** Shortest import path from `from` to one of `targets`, as nodes [from, …, target]; null when none. */
export function dependencyPath(edges: ReadonlyArray<DependencyEdge>, from: string, targets: ReadonlyArray<string>): string[] | null {
  const goal = new Set(targets);
  if (goal.has(from)) return [from];
  const next = new Map<string, string[]>();
  for (const edge of edges) next.set(edge.dependent, [...(next.get(edge.dependent) ?? []), edge.dependency]);
  const previous = new Map<string, string>([[from, from]]);
  const queue = [from];
  while (queue.length > 0) {
    const node = queue.shift() as string;
    for (const dependency of next.get(node) ?? []) {
      if (previous.has(dependency)) continue;
      previous.set(dependency, node);
      if (goal.has(dependency)) {
        const path = [dependency];
        let cursor = dependency;
        while (cursor !== from) {
          cursor = previous.get(cursor) as string;
          path.unshift(cursor);
        }
        return path;
      }
      queue.push(dependency);
    }
  }
  return null;
}

/** Repository files a check command names (e.g. `node --test test/report.test.mjs`). */
export function checkFiles(argv: ReadonlyArray<string>, known: ReadonlySet<string>): string[] {
  return [...new Set(argv.slice(1).map((arg) => arg.replace(/^\.\//, '')).filter((arg) => known.has(arg)))];
}

// ------------------------------------------------------------------ patch reversal

export interface PatchReversalRun {
  /** The changed file restored to its base content. */
  file: string;
  /** Commit of the changed revision with only `file` reverted (pinned under refs/aeos/runs/). */
  revertedRevision: string;
  argv: string[];
  result: WorkspaceCommandResult;
}

export const PATCH_REVERSAL_LIMITS = Object.freeze({ maxFiles: 3, maxChecks: 3 });
const REVERSAL_AUTHOR = { name: 'AEOS Patch Reversal', email: 'patch-reversal@aeos.local' };

/**
 * Re-runs `checks` on the changed revision with one changed file at a time restored to
 * its base content, in scratch worktrees, through the command sandbox (read-only).
 * Files that are not regular files on the base revision (links, directories) are skipped;
 * a file absent on the base revision is deleted. The reverted revision is committed so
 * the paired runs name two revisions; `commitChanges` pins it under `refs/aeos/runs/`.
 */
export async function runPatchReversals(params: {
  repoDir: string;
  baseRevision: string;
  headRevision: string;
  files: ReadonlyArray<string>;
  checks: ReadonlyArray<{ argv: ReadonlyArray<string> }>;
  sandbox: CommandSandbox;
  signal?: AbortSignal;
  clock?: () => Date;
  worktreeParentDir?: string;
}): Promise<PatchReversalRun[]> {
  const runs: PatchReversalRun[] = [];
  const files = params.files.slice(0, PATCH_REVERSAL_LIMITS.maxFiles);
  const checks = params.checks.slice(0, PATCH_REVERSAL_LIMITS.maxChecks);
  if (files.length === 0 || checks.length === 0) return runs;
  const options = params.worktreeParentDir ? { worktreeParentDir: params.worktreeParentDir } : {};

  const baseContent = new Map<string, Buffer | null>();
  const base = createIsolatedWorktree(params.repoDir, `reversal-base-${randomUUID()}`, params.baseRevision, { readOnly: true, ...options });
  try {
    for (const file of files) {
      const path = containedWritePath(base.worktreeDir, file);
      if (path === null) continue; // never read through a symbolic link either
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        baseContent.set(file, null); // added by the change: reverting deletes it
        continue;
      }
      if (stat.isFile()) baseContent.set(file, readFileSync(path));
    }
  } finally {
    base.release();
  }

  for (const file of files) {
    if (!baseContent.has(file) || params.signal?.aborted) continue;
    const lease = createIsolatedWorktree(params.repoDir, `reversal-${randomUUID()}`, params.headRevision, options);
    try {
      // The changed-file list can name paths under a directory the change replaced with a
      // symbolic link; writing there would follow the link out of the scratch worktree (QA3-X1).
      const target = containedWritePath(lease.worktreeDir, file);
      if (target === null) continue;
      // A file the change replaced with a directory is not reversed one file at a time (QA4-RT-3).
      if (isDirectory(target)) continue;
      const content = baseContent.get(file) ?? null;
      if (content === null) rmSync(target, { force: true });
      else {
        mkdirSync(dirname(target), { recursive: true });
        if (containedWritePath(lease.worktreeDir, file) === null) continue;
        // A symbolic link at the target itself is replaced, never written through.
        rmSync(target, { force: true });
        writeFileSync(target, content, { flag: 'wx' });
      }
      const revertedRevision = lease.commitChanges(`aeos: revert ${file} to ${params.baseRevision.slice(0, 12)} (patch reversal)`, REVERSAL_AUTHOR);
      if (!revertedRevision) continue; // identical to the base content: nothing to reverse
      for (const check of checks) {
        const result = await runCommandInWorkspace(lease.worktreeDir, check.argv, {
          sandbox: params.sandbox,
          access: 'read_only',
          ...(params.signal ? { signal: params.signal } : {}),
          ...(params.clock ? { clock: params.clock } : {}),
        });
        runs.push({ file, revertedRevision, argv: [...check.argv], result });
      }
    } finally {
      lease.release();
    }
  }
  return runs;
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The absolute path of `file` inside `root`, or null when writing there could leave `root`:
 * an absolute or `..` path, or any existing parent component that is a symbolic link or not
 * a directory. Missing parents are fine (they are created as real directories).
 */
function containedWritePath(root: string, file: string): string | null {
  const parts = file.split(/[\\/]+/);
  if (file.length === 0 || isAbsolute(file) || parts.some((part) => part === '' || part === '.' || part === '..')) return null;
  let current = root;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    let stat;
    try {
      stat = lstatSync(current);
    } catch {
      break; // does not exist yet: everything below it is created fresh
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
  }
  return join(root, ...parts);
}

// ------------------------------------------------------------------ chain building

export interface ConsequenceComparison {
  command: string;
  argv: ReadonlyArray<string>;
  outcome: 'regressed' | 'recovered' | 'persistent_failure' | 'stable_pass';
  basePassed: boolean;
  headPassed: boolean;
  /** Episode evidence of the comparison (before/after test, or the baseline test run). */
  evidenceIds: string[];
}

export interface RecordedReversal {
  file: string;
  command: string;
  restored: boolean;
  evidenceId: string;
}

export interface ConsequenceChainInput {
  chainId: string;
  repositoryRef: string;
  baseRevision: string;
  headRevision: string;
  actionStepId: string;
  diffEvidenceId: string;
  changedFiles: ReadonlyArray<string>;
  comparisons: ReadonlyArray<ConsequenceComparison>;
  analysis: DependencyAnalysis | null;
  analysisEvidenceId: string | null;
  reversals: ReadonlyArray<RecordedReversal>;
  predictedEffects: ConsequenceChainRecord['predicted_effects'];
  environmentalAssumptions: ReadonlyArray<string>;
}

const EFFECT_OF: Record<ConsequenceComparison['outcome'], ConsequenceEffect> = {
  regressed: 'regressed',
  recovered: 'recovered',
  stable_pass: 'unaffected',
  persistent_failure: 'persistent_failure',
};
const NONDETERMINISM = 'The check ran once per revision; a nondeterministic (flaky) check is not ruled out.';
const STATIC_SCAN_BLIND_SPOT = 'The check may reach the changed file through a path the static import scan does not see (dynamic imports, configuration, data files).';
const MAX_SYMBOLS = 30;

/** Builds the episode's consequence chain from tool-produced facts only. */
export function buildConsequenceChain(input: ConsequenceChainInput): ConsequenceChainRecord {
  const changed = [...input.changedFiles];
  const links: ConsequenceLinkRecord[] = [];
  let next = 1;
  const link = (fields: Omit<ConsequenceLinkRecord, 'id'>): ConsequenceLinkRecord => {
    const created = { id: `CL-${next++}`, ...fields };
    links.push(created);
    return created;
  };
  const known = new Set<string>();
  if (input.analysis) {
    for (const edge of input.analysis.edges) {
      known.add(edge.dependent);
      known.add(edge.dependency);
    }
    for (const file of Object.keys(input.analysis.exports)) known.add(file);
  }
  const analysisRefs = input.analysisEvidenceId ? [input.analysisEvidenceId] : [];
  const dependencyLinks = new Map<string, ConsequenceLinkRecord>();
  const dependencyLink = (dependent: string, dependency: string): ConsequenceLinkRecord => {
    const key = `${dependent}\u0000${dependency}`;
    const existing = dependencyLinks.get(key);
    if (existing) return existing;
    const created = link({
      kind: 'dependency',
      from: dependent,
      to: dependency,
      epistemic_status: 'observed',
      evidence_refs: analysisRefs,
      alternative_explanations: [],
      uncertainty: `Static import of ${dependency} by ${dependent} at ${input.headRevision.slice(0, 7)}; whether the imported code is used on the checked path is not shown.`,
      asserted_by: { type: 'tool', id: 'aeos-dependency-scanner' },
    });
    dependencyLinks.set(key, created);
    return created;
  };

  for (const comparison of input.comparisons) {
    const effect = EFFECT_OF[comparison.outcome];
    link({
      kind: 'observation',
      from: comparison.command,
      to: comparison.command,
      check: comparison.command,
      before: comparison.basePassed ? 'pass' : 'fail',
      after: comparison.headPassed ? 'pass' : 'fail',
      effect,
      epistemic_status: 'observed',
      evidence_refs: [...comparison.evidenceIds],
      alternative_explanations: [],
      uncertainty: NONDETERMINISM,
      asserted_by: { type: 'tool', id: 'aeos-regression-detector' },
    });
    if (effect === 'persistent_failure') continue;

    // Which component of the check is reached from which changed file, through which imports.
    let path: string[] | null = null;
    if (input.analysis && analysisRefs.length > 0) {
      for (const file of checkFiles(comparison.argv, known)) {
        const candidate = dependencyPath(input.analysis.edges, file, changed);
        if (candidate && (!path || candidate.length < path.length)) path = candidate;
      }
    }
    const outward = path ? [...path].reverse() : null; // [changed, …, check file]
    // The component the check exercises: the node the check file imports (or the changed file it tests directly).
    const affected: string | null = outward ? ((outward.length <= 2 ? outward[0] : outward[outward.length - 2]) ?? null) : null;
    const viaLinks = outward && outward.length > 2 ? outward.slice(1, -1).map((node, index) => dependencyLink(node, outward[index] as string)) : [];
    const consequence = affected === null ? 'unknown' : viaLinks.length >= 2 ? 'indirect' : 'direct';
    const downstream = affected !== null && !changed.includes(affected);

    if (effect === 'unaffected') {
      if (!downstream) continue;
      link({
        kind: 'effect',
        from: 'action',
        to: affected,
        check: comparison.command,
        effect,
        consequence,
        via: viaLinks.map((entry) => entry.id),
        epistemic_status: 'observed',
        evidence_refs: [...comparison.evidenceIds],
        alternative_explanations: [],
        uncertainty: `${affected} depends on a changed file, and "${comparison.command}" passed before and after the change; other changes to the same files may still affect it.`,
        asserted_by: { type: 'tool', id: 'aeos-consequence-tracer' },
      });
      continue;
    }

    const startFile = outward?.[0] ?? null;
    const restored = input.reversals.filter((r) => r.restored && r.command === comparison.command && (startFile === null || r.file === startFile));
    const experimental = effect === 'regressed' && restored.length > 0;
    const others = changed.filter((file) => file !== startFile);
    const status: EpistemicStatus = experimental ? 'experimentally_supported' : 'correlated';
    link({
      kind: 'effect',
      from: 'action',
      to: affected ?? comparison.command,
      check: comparison.command,
      effect,
      consequence,
      via: viaLinks.map((entry) => entry.id),
      epistemic_status: status,
      evidence_refs: [...comparison.evidenceIds, ...restored.map((r) => r.evidenceId)],
      alternative_explanations: experimental
        ? [
            `Reverting ${restored.map((r) => r.file).join(', ')} restored the check on this revision only; a different change to the same file may behave differently.`,
            NONDETERMINISM,
          ]
        : [...(others.length > 0 ? [`Another file changed in the same patch (${others.slice(0, 5).join(', ')}) may be responsible.`] : []), NONDETERMINISM],
      uncertainty: experimental
        ? `With only ${restored.map((r) => r.file).join(', ')} reverted on ${input.headRevision.slice(0, 7)}, "${comparison.command}" passed again: that change is necessary for the failure on this revision. Which lines matter and whether it generalises are not tested.`
        : `Paired runs differ only by the patch as a whole${others.length > 0 ? ' (more than one file changed)' : ''}; no single-file reversal isolated it.`,
      asserted_by: { type: 'tool', id: 'aeos-consequence-tracer' },
    });
    if (viaLinks.length > 0 && affected !== null) {
      link({
        kind: 'mechanism',
        from: 'action',
        to: affected,
        consequence,
        via: viaLinks.map((entry) => entry.id),
        epistemic_status: 'inferred_mechanism',
        evidence_refs: [...analysisRefs, ...comparison.evidenceIds],
        alternative_explanations: [STATIC_SCAN_BLIND_SPOT, `The ${effect === 'regressed' ? 'failure' : 'recovery'} may come from the check itself rather than from ${affected}.`],
        uncertainty: `Static imports show that ${affected} can reach ${startFile ?? 'the changed files'}${outward && outward.length > 3 ? ` through ${outward.slice(1, -2).join(', ')}` : ''}; they do not show which call carried the change.`,
        asserted_by: { type: 'tool', id: 'aeos-consequence-tracer' },
      });
    }
  }

  const symbols = [...new Set(changed.flatMap((file) => input.analysis?.exports[file] ?? []))].slice(0, MAX_SYMBOLS);
  return {
    id: input.chainId,
    initial_conditions: {
      repository_ref: input.repositoryRef,
      base_revision: input.baseRevision,
      checks: input.comparisons.map((comparison) => ({ check: comparison.command, result: comparison.basePassed ? 'pass' : 'fail', evidence_refs: [...comparison.evidenceIds] })),
    },
    action: { step_ref: input.actionStepId, components: changed, symbols, head_revision: input.headRevision, evidence_refs: [input.diffEvidenceId] },
    links,
    predicted_effects: [...input.predictedEffects],
    corrective_action: null,
    environmental_assumptions: [...input.environmentalAssumptions],
  };
}

const RANK: Record<EpistemicStatus, number> = { inferred_mechanism: 0, observed: 1, correlated: 2, experimentally_supported: 3 };

/**
 * Consequence claims a chain supports, for distillation: downstream components whose
 * checks regressed after the change (at the status of the weakest effect link), or —
 * only when nothing regressed — indirect dependents whose checks stayed green.
 */
export function consequenceClaims(chain: ConsequenceChainRecord, repositoryRef: string): ConsequenceClaimRecord[] {
  const byId = new Map(chain.links.map((entry) => [entry.id, entry]));
  const changed = chain.action.components;
  const downstream = (effect: ConsequenceEffect, minimumVia: number) =>
    chain.links.filter(
      (entry) => entry.kind === 'effect' && entry.effect === effect && (entry.via?.length ?? 0) >= minimumVia && !changed.includes(entry.to),
    );
  const claimFor = (effects: ConsequenceLinkRecord[], effect: 'regressed' | 'unaffected'): ConsequenceClaimRecord => {
    const paths = effects.map((entry) => (entry.via ?? []).map((ref) => byId.get(ref) as ConsequenceLinkRecord));
    const weakest = effects.reduce<EpistemicStatus>(
      (current, entry) => (RANK[entry.epistemic_status] < RANK[current] ? entry.epistemic_status : current),
      'experimentally_supported',
    );
    return {
      chain_ref: chain.id,
      repository_ref: repositoryRef,
      action_components: [...new Set(paths.map((path) => path[0]?.to as string))].sort(),
      affected_components: [...new Set(effects.map((entry) => entry.to))].sort(),
      via_components: [...new Set(paths.flatMap((path) => path.slice(0, -1).map((entry) => entry.from)))].sort(),
      checks: [...new Set(effects.map((entry) => entry.check as string))],
      effect,
      epistemic_status: weakest,
      link_refs: effects.map((entry) => entry.id),
    };
  };
  const regressed = downstream('regressed', 1);
  if (regressed.length > 0) return [claimFor(regressed, 'regressed')];
  const unaffected = downstream('unaffected', 2);
  return unaffected.length > 0 ? [claimFor(unaffected, 'unaffected')] : [];
}
