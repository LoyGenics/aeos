#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compileStandards, driftedFiles, LOCK_PATH, writeCompiled } from './compile.ts';
import { detectRepository } from './detect.ts';
import { GoldenPathError, initGoldenPath, verifyGoldenPathProject } from './goldenPath.ts';
import { snapshotPath } from './paths.ts';
import { loadRegistry, RegistryError } from './registry.ts';
import { resolveStandards } from './resolve.ts';
import { evaluateSkillCases } from './skillEval.ts';
import { RISK_LEVELS, type ResolveContext, type RiskLevel } from './types.ts';

const USAGE = `aeos-standards — AEOS Standards & Skills OS

Usage:
  aeos-standards registry summary
  aeos-standards registry snapshot [--write | --check]
  aeos-standards detect <dir>
  aeos-standards resolve <dir> [context options] [--json]
  aeos-standards compile <dir> [context options] [--check]
  aeos-standards golden-path list
  aeos-standards golden-path init <key> <target-dir> [--var name=value]...
  aeos-standards golden-path verify <project-dir>
  aeos-standards skills eval [key]

Context options:
  --task-type <type>   repeatable (default: repository-wide)
  --role <role-key>    agent role (default: any)
  --risk <level>       low | medium | high | critical (default: low)
  --include <STD-ID>   repeatable; force-include a standard
  --exclude <STD-ID>   repeatable; exclude a rule (policies cannot be excluded)
`;

interface LockContextDefaults {
  task_types?: string[];
  role?: string | null;
  risk_level?: RiskLevel;
}

interface ExistingLock {
  golden_path: { key: string; version: string } | null;
  context?: LockContextDefaults;
}

export function main(rawArgv: string[]): number {
  // `pnpm run cli -- <args>` forwards the separator; without stripping it,
  // parseArgs would silently treat every following flag (e.g. --check) as a
  // positional and skip the check.
  const argv = rawArgv[0] === '--' ? rawArgv.slice(1) : rawArgv;
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'task-type': { type: 'string', multiple: true },
      role: { type: 'string' },
      risk: { type: 'string' },
      include: { type: 'string', multiple: true },
      exclude: { type: 'string', multiple: true },
      var: { type: 'string', multiple: true },
      json: { type: 'boolean' },
      check: { type: 'boolean' },
      write: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const stray = positionals.filter((p) => p.startsWith('-'));
  if (stray.length > 0) throw new Error(`unexpected option-like arguments after "--": ${stray.join(' ')}`);
  const [command, sub, ...rest] = positionals;
  if (values.help || !command) {
    process.stdout.write(USAGE);
    return command ? 0 : 1;
  }

  const registry = loadRegistry();
  const contextFor = (dir: string, defaults?: LockContextDefaults): ResolveContext => {
    const facts = detectRepository(dir);
    const risk = (values.risk ?? defaults?.risk_level ?? 'low') as RiskLevel;
    if (!RISK_LEVELS.includes(risk)) throw new Error(`--risk must be one of ${RISK_LEVELS.join(', ')}`);
    return {
      technologies: facts.technologies,
      projectTypes: facts.projectTypes,
      taskTypes: values['task-type'] ?? defaults?.task_types ?? [],
      role: values.role ?? defaults?.role ?? null,
      riskLevel: risk,
      include: values.include ?? [],
      exclude: values.exclude ?? [],
    };
  };

  switch (command) {
    case 'registry': {
      if (sub === 'snapshot') {
        const json = `${JSON.stringify(registry.snapshot, null, 2)}\n`;
        if (values.check) {
          const current = existsSync(snapshotPath) ? readFileSync(snapshotPath, 'utf8') : '';
          if (current !== json) {
            process.stderr.write(`governance/registry.snapshot.json is out of date. Run: pnpm --filter @aeos/standards snapshot\n`);
            return 1;
          }
          process.stdout.write(`registry snapshot is up to date (${registry.digest})\n`);
          return 0;
        }
        if (values.write) {
          writeFileSync(snapshotPath, json);
          process.stdout.write(`wrote ${snapshotPath} (${registry.digest})\n`);
          return 0;
        }
        process.stdout.write(json);
        return 0;
      }
      const count = (status: string) => registry.standards.filter((s) => s.verification_status === status).length;
      process.stdout.write(
        `registry ${registry.version} ${registry.digest}\n` +
          `standards ${registry.standards.length} (enforced ${count('enforced')}, documented ${count('documented')}, proposed ${count('proposed')})\n` +
          `skills ${registry.skills.map((s) => `${s.manifest.key}@${s.manifest.version} [${s.manifest.status}]`).join(', ')}\n` +
          `golden paths ${registry.goldenPaths.map((p) => `${p.manifest.key}@${p.manifest.version} [${p.manifest.status}]`).join(', ')}\n`,
      );
      return 0;
    }
    case 'detect': {
      process.stdout.write(`${JSON.stringify(detectRepository(resolve(required(sub, 'dir'))), null, 2)}\n`);
      return 0;
    }
    case 'resolve': {
      const resolution = resolveStandards(registry, contextFor(resolve(required(sub, 'dir'))));
      if (values.json) {
        process.stdout.write(`${JSON.stringify({
          standards: resolution.standards.map((s) => ({ id: s.standard.id, version: s.standard.version, kind: s.standard.kind, reasons: s.reasons })),
          excluded: resolution.excluded,
          skills: resolution.skills.map((s) => ({ key: s.skill.manifest.key, reasons: s.reasons })),
          skipped_skills: resolution.skippedSkills,
          errors: resolution.errors,
        }, null, 2)}\n`);
      } else {
        for (const { standard, reasons } of resolution.standards) process.stdout.write(`+ ${standard.id} ${standard.name} — ${reasons.join('; ')}\n`);
        for (const { id, reason } of resolution.excluded) process.stdout.write(`- ${id} — ${reason}\n`);
        for (const { skill, reasons } of resolution.skills) process.stdout.write(`+ skill ${skill.manifest.key} — ${reasons.join('; ')}\n`);
        for (const error of resolution.errors) process.stderr.write(`error: ${error}\n`);
      }
      return resolution.errors.length > 0 ? 1 : 0;
    }
    case 'compile': {
      const dir = resolve(required(sub, 'dir'));
      const lock = readExistingLock(resolve(dir, LOCK_PATH));
      const result = compileStandards(registry, resolveStandards(registry, contextFor(dir, lock?.context)), {
        targetDir: dir,
        goldenPath: lock?.golden_path ?? null,
      });
      for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
      if (values.check) {
        const drift = driftedFiles(dir, result);
        if (drift.length > 0) {
          process.stderr.write(`compiled standards drifted:\n${drift.map((p) => `  ${p}`).join('\n')}\nRun: aeos-standards compile ${sub}\n`);
          return 1;
        }
        process.stdout.write('compiled standards are up to date\n');
        return 0;
      }
      writeCompiled(dir, result);
      process.stdout.write(`wrote ${result.files.length} files (${result.files.map((f) => f.path).join(', ')})\n`);
      return 0;
    }
    case 'golden-path': {
      if (sub === 'list') {
        for (const p of registry.goldenPaths) process.stdout.write(`${p.manifest.key}@${p.manifest.version} [${p.manifest.status}] — ${p.manifest.title}\n`);
        return 0;
      }
      if (sub === 'init') {
        const [key, target] = rest;
        const variables = Object.fromEntries((values.var ?? []).map((pair) => {
          const index = pair.indexOf('=');
          if (index < 1) throw new Error(`--var expects name=value, got ${pair}`);
          return [pair.slice(0, index), pair.slice(index + 1)];
        }));
        const result = initGoldenPath(registry, required(key, 'key'), required(target, 'target-dir'), { variables, log: (l) => process.stdout.write(`${l}\n`) });
        for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
        process.stdout.write(`initialized ${result.target}\nnext: aeos-standards golden-path verify ${target}\n`);
        return 0;
      }
      if (sub === 'verify') {
        const result = verifyGoldenPathProject(registry, required(rest[0], 'project-dir'), { log: (l) => process.stdout.write(`${l}\n`) });
        for (const run of result.runs) if (run.exitCode !== 0) process.stderr.write(`FAILED ${run.command.join(' ')} (exit ${run.exitCode})\n${run.outputTail}\n`);
        if (result.drift.length > 0) process.stderr.write(`drifted: ${result.drift.join(', ')}\n`);
        process.stdout.write(result.passed ? 'golden path verification passed\n' : 'golden path verification FAILED\n');
        return result.passed ? 0 : 1;
      }
      break;
    }
    case 'skills': {
      if (sub === 'eval') {
        const skills = registry.skills.filter((s) => !rest[0] || s.manifest.key === rest[0]);
        if (skills.length === 0) throw new Error(`unknown skill ${rest[0]}`);
        let ok = true;
        for (const skill of skills) {
          for (const result of evaluateSkillCases(skill)) {
            ok &&= result.correct;
            process.stdout.write(`${result.correct ? 'ok  ' : 'FAIL'} ${skill.manifest.key}/${result.id}: expected ${result.expected}, got ${result.actual}${result.findings.length ? ` (${result.findings.join('; ')})` : ''}\n`);
          }
        }
        return ok ? 0 : 1;
      }
      break;
    }
  }
  process.stderr.write(USAGE);
  return 1;
}

function readExistingLock(lockPath: string): ExistingLock | null {
  if (!existsSync(lockPath)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;

  let goldenPath: { key: string; version: string } | null = null;
  const rawGoldenPath = record['golden_path'];
  if (rawGoldenPath && typeof rawGoldenPath === 'object' && !Array.isArray(rawGoldenPath)) {
    const gp = rawGoldenPath as Record<string, unknown>;
    if (typeof gp['key'] === 'string' && typeof gp['version'] === 'string') {
      goldenPath = { key: gp['key'], version: gp['version'] };
    }
  }

  let context: LockContextDefaults | undefined;
  const rawContext = record['context'];
  if (rawContext && typeof rawContext === 'object' && !Array.isArray(rawContext)) {
    const ctx = rawContext as Record<string, unknown>;
    context = {};
    if (Array.isArray(ctx['task_types']) && ctx['task_types'].every((t): t is string => typeof t === 'string')) {
      context.task_types = ctx['task_types'];
    }
    if (typeof ctx['role'] === 'string' || ctx['role'] === null) {
      context.role = ctx['role'];
    }
    if (typeof ctx['risk_level'] === 'string' && RISK_LEVELS.includes(ctx['risk_level'] as RiskLevel)) {
      context.risk_level = ctx['risk_level'] as RiskLevel;
    }
  }

  return { golden_path: goldenPath, context };
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`missing <${name}>`);
  return value;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('/cli.ts')) run();

function run(): void {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    handle(error);
  }
}

function handle(error: unknown): void {
  if (error instanceof RegistryError || error instanceof GoldenPathError || error instanceof Error) {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
