import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { sha256Hex } from './canonical.ts';
import { compileStandards, driftedFiles, LOCK_PATH, writeCompiled } from './compile.ts';
import { detectRepository } from './detect.ts';
import { listFiles } from './registry.ts';
import { resolveStandards } from './resolve.ts';
import type { GoldenPath, Registry } from './types.ts';

/** Result of running one external command (kept as verification evidence). */
export interface CommandRun {
  command: string[];
  cwd: string;
  env?: Record<string, string>;
  exitCode: number | null;
  durationMs: number;
  outputTail: string;
  outputSha256: string;
  timedOut: boolean;
}

/** Executes a program without a shell. Injected in tests. */
export type Runner = (command: string[], cwd: string, timeoutSeconds: number, env?: Record<string, string>) => CommandRun;

export const defaultRunner: Runner = (command, cwd, timeoutSeconds, env = {}) => {
  const [program, ...args] = command as [string, ...string[]];
  const started = Date.now();
  const result = spawnSync(program, args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutSeconds * 1000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`;
  return {
    command,
    cwd,
    env,
    exitCode: result.status,
    durationMs: Date.now() - started,
    outputTail: output.slice(-4000),
    outputSha256: sha256Hex(output),
    timedOut: result.error !== undefined && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT',
  };
};

export class GoldenPathError extends Error {
  readonly runs: CommandRun[];

  constructor(message: string, runs: CommandRun[] = []) {
    super(message);
    this.name = 'GoldenPathError';
    this.runs = runs;
  }
}

export interface InitOptions {
  variables?: Record<string, string>;
  runner?: Runner;
  log?: (line: string) => void;
}

export interface InitResult {
  target: string;
  runs: CommandRun[];
  warnings: string[];
}

/**
 * Initializes a new project from a golden path. Commands come only from the
 * reviewed registry; user-supplied variables must match the path's anchored
 * patterns before they are substituted into arguments, and nothing runs
 * through a shell.
 */
export function initGoldenPath(registry: Registry, key: string, targetPath: string, options: InitOptions = {}): InitResult {
  const path = findGoldenPath(registry, key);
  const runner = options.runner ?? defaultRunner;
  const log = options.log ?? (() => undefined);
  const target = resolve(targetPath);
  const parent = dirname(target);
  if (existsSync(target) && readdirSync(target).length > 0) throw new GoldenPathError(`target ${target} already exists and is not empty`);
  if (!existsSync(parent)) throw new GoldenPathError(`parent directory ${parent} does not exist`);

  const variables = validateVariables(path, { project_name: basename(target), ...options.variables });
  if (variables['project_name'] !== basename(target)) {
    throw new GoldenPathError(`project_name "${variables['project_name']}" must equal the target directory name "${basename(target)}"`);
  }

  const runs: CommandRun[] = [];
  for (const requirement of path.manifest.requirements) {
    log(`preflight: ${requirement.description}`);
    const run = runner(requirement.command, parent, 60);
    runs.push(run);
    if (run.exitCode !== 0 || !run.outputTail.includes(requirement.expect)) {
      throw new GoldenPathError(`preflight failed: ${requirement.description} (expected output containing "${requirement.expect}")`, runs);
    }
  }

  let warnings: string[] = [];
  for (const step of path.manifest.steps) {
    if (step.description) log(step.description);
    if (step.kind === 'command') {
      const argv = step.run.map((arg) => substitute(arg, variables));
      const run = runner(argv, step.cwd === 'parent' ? parent : target, step.timeout_seconds ?? 600, step.env);
      runs.push(run);
      if (run.exitCode !== 0) throw new GoldenPathError(`step failed (exit ${run.exitCode}): ${argv.join(' ')}\n${run.outputTail}`, runs);
    } else if (step.kind === 'template') {
      copyTemplate(join(path.dir, step.from), target, variables);
    } else {
      const facts = detectRepository(target);
      const resolution = resolveStandards(registry, {
        technologies: facts.technologies,
        projectTypes: facts.projectTypes.length > 0 ? facts.projectTypes : [path.manifest.project_type],
        taskTypes: step.task_types,
        role: null,
        riskLevel: step.risk_level ?? 'low',
      });
      const compiled = compileStandards(registry, resolution, {
        targetDir: target,
        goldenPath: { key: path.manifest.key, version: path.manifest.version },
      });
      writeCompiled(target, compiled);
      warnings = compiled.warnings;
    }
  }
  return { target, runs, warnings };
}

export interface VerifyResult {
  goldenPath: { key: string; version: string };
  runs: CommandRun[];
  drift: string[];
  passed: boolean;
}

/**
 * Runs a golden path's verification commands inside an initialized project and
 * checks that compiled standards have not drifted. All results are returned as
 * evidence; nothing is reported as passing unless every command exited 0.
 */
export function verifyGoldenPathProject(registry: Registry, targetPath: string, options: { runner?: Runner; log?: (line: string) => void } = {}): VerifyResult {
  const target = resolve(targetPath);
  const lockPath = join(target, LOCK_PATH);
  if (!existsSync(lockPath)) throw new GoldenPathError(`${relative(process.cwd(), lockPath)} not found: not initialized from a golden path`);
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as {
    golden_path: { key: string; version: string } | null;
    context: { task_types: string[]; role: string | null; risk_level: 'low' | 'medium' | 'high' | 'critical'; project_types: string[] };
  };
  if (!lock.golden_path) throw new GoldenPathError('standards lock does not reference a golden path');
  const path = findGoldenPath(registry, lock.golden_path.key);
  const runner = options.runner ?? defaultRunner;

  const runs: CommandRun[] = [];
  for (const check of path.manifest.verification) {
    options.log?.(`verify: ${check.description}`);
    const run = runner(check.command, target, check.timeout_seconds ?? 600, check.env);
    runs.push(run);
    options.log?.(`  exit ${run.exitCode} in ${run.durationMs} ms`);
  }

  const facts = detectRepository(target);
  const resolution = resolveStandards(registry, {
    technologies: facts.technologies,
    projectTypes: lock.context.project_types,
    taskTypes: lock.context.task_types,
    role: lock.context.role,
    riskLevel: lock.context.risk_level,
  });
  const drift = driftedFiles(target, compileStandards(registry, resolution, { targetDir: target, goldenPath: lock.golden_path }));
  return { goldenPath: lock.golden_path, runs, drift, passed: drift.length === 0 && runs.every((r) => r.exitCode === 0) };
}

export function findGoldenPath(registry: Registry, key: string): GoldenPath {
  const path = registry.goldenPaths.find((p) => p.manifest.key === key);
  if (!path) throw new GoldenPathError(`unknown golden path "${key}" (available: ${registry.goldenPaths.map((p) => p.manifest.key).join(', ') || 'none'})`);
  if (path.manifest.status === 'deprecated') throw new GoldenPathError(`golden path "${key}" is deprecated`);
  return path;
}

export function validateVariables(path: GoldenPath, provided: Record<string, string>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const variable of path.manifest.variables) {
    const value = provided[variable.name];
    if (value === undefined) throw new GoldenPathError(`missing variable ${variable.name}: ${variable.description}`);
    if (!new RegExp(variable.pattern).test(value)) {
      throw new GoldenPathError(`variable ${variable.name}=${JSON.stringify(value)} does not match ${variable.pattern}`);
    }
    values[variable.name] = value;
  }
  for (const name of Object.keys(provided)) {
    if (!(name in values)) throw new GoldenPathError(`unknown variable ${name}`);
  }
  return values;
}

function substitute(text: string, variables: Record<string, string>): string {
  return text.replace(/\{\{([a-z_]+)\}\}/g, (match, name: string) => {
    const value = variables[name];
    if (value === undefined) throw new GoldenPathError(`unknown placeholder ${match}`);
    return value;
  });
}

function copyTemplate(from: string, target: string, variables: Record<string, string>): void {
  for (const source of listFiles(from)) {
    const destination = join(target, relative(from, source));
    mkdirSync(dirname(destination), { recursive: true });
    const raw = readFileSync(source);
    if (raw.includes(0)) copyFileSync(source, destination); // binary: copy verbatim
    else writeFileSync(destination, substitute(raw.toString('utf8'), variables));
  }
}
