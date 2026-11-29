import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { listFiles } from './registry.ts';
import { sha256Hex } from './canonical.ts';
import { check, SCHEMAS } from './schemas.ts';
import type { Registry, Resolution, Standard } from './types.ts';

export const COMPILER = { name: '@aeos/standards', version: '0.1.0' } as const;
export const BLOCK_BEGIN = '<!-- aeos:standards:begin -->';
export const BLOCK_END = '<!-- aeos:standards:end -->';
export const LOCK_PATH = '.aeos/standards.lock.json';

/**
 * Output layout (verified against official docs on 2026-11-22):
 * - AGENTS.md — shared by Codex (reads it natively; no @imports; 32 KiB combined
 *   limit) and Claude Code (via the CLAUDE.md import below). Only the block
 *   between the aeos markers is generated; everything else is preserved.
 * - CLAUDE.md — `@AGENTS.md` (a CLAUDE.md switches off Claude Code's native
 *   AGENTS.md reading, so the import is required). Created only if absent.
 * - .claude/skills/<name>/ (Claude Code) and .agents/skills/<name>/ (Codex):
 *   identical Agent Skills directories with SKILL.md + resources.
 * - .aeos/standards.lock.json — reproducibility record (no timestamps).
 */
export const CLAUDE_MD = '@AGENTS.md\n';
const SKILL_ROOTS = ['.claude/skills', '.agents/skills'] as const;
const SKILL_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const AGENTS_MD_MAX_BYTES = 32 * 1024;
const AGENTS_MD_TARGET_LINES = 200;

export interface CompileOptions {
  targetDir: string;
  goldenPath?: { key: string; version: string } | null;
}

export interface CompiledFile {
  path: string;
  content: string;
}

export interface CompileResult {
  files: CompiledFile[]; // every file to write, including the lock
  stale: string[]; // previously generated registry-skill files that must be removed
  staleDirs: string[]; // stale managed skill root directories to remove (including empty ones)
  lock: Record<string, unknown>;
  warnings: string[];
}

export class CompileError extends Error {}

export function compileStandards(registry: Registry, resolution: Resolution, options: CompileOptions): CompileResult {
  if (resolution.errors.length > 0) throw new CompileError(`cannot compile: ${resolution.errors.join('; ')}`);
  const warnings: string[] = [];
  const files: CompiledFile[] = [];
  const lockOutputs: { path: string; sha256: string }[] = [];

  // AGENTS.md (generated block merged into any existing hand-written content)
  const block = renderBlock(registry, resolution);
  const agentsPath = join(options.targetDir, 'AGENTS.md');
  const existing = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : null;
  const agentsMd = mergeBlock(existing, block);
  files.push({ path: 'AGENTS.md', content: agentsMd });
  lockOutputs.push({ path: 'AGENTS.md#aeos:standards', sha256: sha256Hex(block) });
  const bytes = Buffer.byteLength(agentsMd);
  if (bytes > AGENTS_MD_MAX_BYTES) throw new CompileError(`AGENTS.md would be ${bytes} bytes; Codex reads at most ${AGENTS_MD_MAX_BYTES} bytes of project docs`);
  const lines = agentsMd.split('\n').length;
  if (lines > AGENTS_MD_TARGET_LINES) warnings.push(`AGENTS.md has ${lines} lines; Claude Code recommends staying under ${AGENTS_MD_TARGET_LINES}`);

  // CLAUDE.md
  const claudePath = join(options.targetDir, 'CLAUDE.md');
  const claude = existsSync(claudePath) ? readFileSync(claudePath, 'utf8') : null;
  if (claude === null || claude === CLAUDE_MD) {
    files.push({ path: 'CLAUDE.md', content: CLAUDE_MD });
    lockOutputs.push({ path: 'CLAUDE.md', sha256: sha256Hex(CLAUDE_MD) });
  } else if (!/^@AGENTS\.md\s*$/m.test(claude)) {
    warnings.push('CLAUDE.md exists without an "@AGENTS.md" line: Claude Code will not load the generated standards');
  }

  // Skills for Claude Code and Codex
  for (const { skill } of resolution.skills) {
    const shipped = [skill.manifest.entrypoint, ...(skill.manifest.resources ?? [])];
    for (const root of SKILL_ROOTS) {
      for (const rel of shipped) {
        const content = readFileSync(join(skill.dir, rel), 'utf8');
        const path = `${root}/${skill.manifest.key}/${rel}`;
        files.push({ path, content });
        lockOutputs.push({ path, sha256: sha256Hex(content) });
      }
    }
  }

  const lock = {
    schema: 'aeos.standards-lock/v1',
    compiler: { ...COMPILER },
    registry: { version: registry.version, digest: registry.digest },
    golden_path: options.goldenPath ?? null,
    context: {
      technologies: resolution.context.technologies.map((t) => ({ name: t.name, version: t.version })),
      project_types: resolution.context.projectTypes,
      task_types: resolution.context.taskTypes,
      role: resolution.context.role,
      risk_level: resolution.context.riskLevel,
    },
    standards: resolution.standards.map(({ standard, reasons }) => ({ id: standard.id, version: standard.version, kind: standard.kind, reasons })),
    excluded: resolution.excluded,
    skills: resolution.skills.map(({ skill }) => ({ key: skill.manifest.key, version: skill.manifest.version, status: skill.manifest.status })),
    outputs: lockOutputs.sort((a, b) => (a.path < b.path ? -1 : 1)),
  };
  const lockErrors = check(SCHEMAS.lock, lock);
  if (lockErrors.length > 0) throw new CompileError(`generated lock is invalid: ${lockErrors.join('; ')}`);
  files.push({ path: LOCK_PATH, content: `${JSON.stringify(lock, null, 2)}\n` });

  // Registry skills that no longer apply (or were deleted from the registry
  // since the prior lock was written) leave their generated directories
  // behind; remove them so agents cannot read a skill that was withdrawn.
  // Only directories named after registry skills or previously locked skills
  // are touched, never a project's own skills.
  const emitted = new Set(resolution.skills.map(({ skill }) => skill.manifest.key));
  const managedKeys = new Set([
    ...registry.skills.map((skill) => skill.manifest.key),
    ...priorLockedSkillKeys(options.targetDir),
  ]);
  const stale: string[] = [];
  const staleDirs: string[] = [];
  for (const key of managedKeys) {
    if (emitted.has(key)) continue;
    for (const root of SKILL_ROOTS) {
      const dir = join(options.targetDir, root, key);
      if (existsSync(dir) && statSync(dir).isDirectory()) {
        staleDirs.push(relative(options.targetDir, dir));
        stale.push(...listFiles(dir).map((file) => relative(options.targetDir, file)));
      }
    }
  }

  return { files, stale: stale.sort(), staleDirs: staleDirs.sort(), lock, warnings };
}

export function writeCompiled(targetDir: string, result: CompileResult): void {
  for (const path of result.stale) rmSync(join(targetDir, path), { force: true });
  for (const dir of new Set([
    ...result.staleDirs.map((path) => join(targetDir, path)),
    ...result.stale.map((path) => dirname(join(targetDir, path))),
  ])) {
    rmSync(dir, { recursive: true, force: true });
  }
  for (const file of result.files) {
    const path = join(targetDir, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
  }
}

/** Paths whose on-disk content differs from the compiled result. */
export function driftedFiles(targetDir: string, result: CompileResult): string[] {
  const emptyStaleDirs = result.staleDirs.filter((dir) => !result.stale.some((file) => file.startsWith(`${dir}/`)));
  return result.files
    .filter((file) => {
      const path = join(targetDir, file.path);
      return !existsSync(path) || readFileSync(path, 'utf8') !== file.content;
    })
    .map((file) => file.path)
    .concat(result.stale, emptyStaleDirs);
}

function mergeBlock(existing: string | null, block: string): string {
  if (existing === null) {
    return `# AGENTS.md\n\nInstructions for AI coding agents working in this repository.\n\n${block}\n`;
  }
  const begin = existing.indexOf(BLOCK_BEGIN);
  const end = existing.indexOf(BLOCK_END);
  if (begin !== -1 && end > begin) {
    return existing.slice(0, begin) + block + existing.slice(end + BLOCK_END.length);
  }
  return `${existing.replace(/\s*$/, '')}\n\n${block}\n`;
}

function renderBlock(registry: Registry, resolution: Resolution): string {
  const { context } = resolution;
  const out: string[] = [BLOCK_BEGIN];
  out.push('<!-- Generated by @aeos/standards from the AEOS standards registry. Do not edit this block; change the registry and recompile. -->');
  out.push(`## Engineering standards`, '');
  const tech = context.technologies.map((t) => (t.version ? `${t.name} ${t.version}` : t.name)).join(', ') || 'none detected';
  out.push(`Registry ${registry.version} (\`${registry.digest.slice(0, 19)}…\`) · ${tech} · ${context.projectTypes.join(', ') || 'unclassified'} · risk ${context.riskLevel}.`);
  out.push('Policies are mandatory. Rules apply unless the task records an approved exception.', '');

  const policies = resolution.standards.filter((s) => s.standard.kind === 'policy');
  const rules = resolution.standards.filter((s) => s.standard.kind === 'rule');
  if (policies.length > 0) {
    out.push('### Policies');
    for (const { standard } of policies) out.push(...renderStandard(standard));
    out.push('');
  }
  if (rules.length > 0) {
    out.push('### Rules');
    for (const { standard } of rules) out.push(...renderStandard(standard));
    out.push('');
  }

  const gates = qualityGates(resolution);
  if (gates.length > 0) {
    out.push('### Quality gates (run before reporting completion)');
    for (const gate of gates) out.push(`- \`${gate}\``);
    out.push('');
  }

  if (resolution.skills.length > 0) {
    out.push('### Skills');
    for (const { skill } of resolution.skills) {
      out.push(`- \`${skill.manifest.key}\` ${skill.manifest.version} (${skill.manifest.status}) — ${skill.manifest.title}: .claude/skills/${skill.manifest.key}/SKILL.md, .agents/skills/${skill.manifest.key}/SKILL.md`);
    }
    out.push('');
  }
  out.push(BLOCK_END);
  return out.join('\n');
}

function renderStandard(standard: Standard): string[] {
  const enforcement = standard.verification_status === 'enforced'
    ? `enforced by \`${standard.quality_checks.filter((c) => c.runs_in_ci).map((c) => c.command).join('`, `')}\``
    : standard.verification_status;
  return [`- **${standard.id} ${standard.name}** (v${standard.version}; ${enforcement})`, ...standard.guidance.map((g) => `  - ${g}`)];
}

function qualityGates(resolution: Resolution): string[] {
  const gates: string[] = [];
  for (const { standard } of resolution.standards) {
    if (standard.verification_status !== 'enforced') continue;
    for (const check of standard.quality_checks) if (check.runs_in_ci && !gates.includes(check.command)) gates.push(check.command);
  }
  return gates;
}

function priorLockedSkillKeys(targetDir: string): string[] {
  const lockPath = join(targetDir, LOCK_PATH);
  if (!existsSync(lockPath)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !('skills' in parsed)) return [];
    const { skills } = parsed as { skills?: unknown };
    if (!Array.isArray(skills)) return [];
    const keys: string[] = [];
    for (const entry of skills) {
      if (entry && typeof entry === 'object' && 'key' in entry) {
        const { key } = entry as { key?: unknown };
        if (typeof key === 'string' && SKILL_KEY_PATTERN.test(key)) keys.push(key);
      }
    }
    return keys;
  } catch {
    return [];
  }
}
