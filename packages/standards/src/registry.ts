import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { digestOf, sha256Hex } from './canonical.ts';
import { repoRoot } from './paths.ts';
import { check, SCHEMAS } from './schemas.ts';
import type {
  FileDigest,
  GoldenPath,
  GoldenPathManifest,
  Registry,
  RegistrySnapshot,
  Skill,
  SkillManifest,
  SnapshotItem,
  StandardsRegistry,
} from './types.ts';

export class RegistryError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid standards registry:\n- ${problems.join('\n- ')}`);
    this.name = 'RegistryError';
    this.problems = problems;
  }
}

const REGISTRY_FILE = 'governance/standards/registry.v1.yaml';
const SKILLS_DIR = 'skills';
const GOLDEN_PATHS_DIR = 'governance/golden-paths';

/**
 * Loads and validates the canonical registry (standards, skills, golden paths)
 * from a repository root and computes its content digest. Pure read: never
 * writes.
 */
export function loadRegistry(root: string = repoRoot): Registry {
  const problems: string[] = [];
  const registry = readYaml<StandardsRegistry>(join(root, REGISTRY_FILE));
  problems.push(...check(SCHEMAS.registry, registry).map((p) => `${REGISTRY_FILE}: ${p}`));

  const skills = loadSkills(root, problems);
  const goldenPaths = loadGoldenPaths(root, problems);
  if (problems.length === 0) problems.push(...crossCheck(registry, skills, goldenPaths));
  if (problems.length > 0) throw new RegistryError(problems);

  const snapshot = buildSnapshot(registry, skills, goldenPaths);
  return {
    root,
    version: registry.version,
    digest: snapshot.digest,
    standards: registry.standards,
    skills,
    goldenPaths,
    snapshot,
  };
}

function loadSkills(root: string, problems: string[]): Skill[] {
  const base = join(root, SKILLS_DIR);
  if (!existsSync(base)) return [];
  return listDirs(base).flatMap((dirName) => {
    const dir = join(base, dirName);
    const manifestPath = join(dir, 'skill.yaml');
    const where = `${SKILLS_DIR}/${dirName}`;
    if (!existsSync(manifestPath)) {
      problems.push(`${where}: missing skill.yaml`);
      return [];
    }
    const manifest = readYaml<SkillManifest>(manifestPath);
    const errors = check(SCHEMAS.skill, manifest);
    if (errors.length > 0) {
      problems.push(...errors.map((e) => `${where}/skill.yaml: ${e}`));
      return [];
    }
    if (manifest.key !== dirName) problems.push(`${where}: key "${manifest.key}" must equal the directory name`);

    const skillMdPath = join(dir, manifest.entrypoint);
    if (!existsSync(skillMdPath)) {
      problems.push(`${where}: missing ${manifest.entrypoint}`);
      return [];
    }
    const skillMd = readFileSync(skillMdPath, 'utf8');
    problems.push(...checkSkillFrontmatter(skillMd, manifest).map((p) => `${where}/SKILL.md: ${p}`));

    const referenced = [manifest.entrypoint, ...(manifest.resources ?? []), ...manifest.evaluation.cases.map((c) => c.input)];
    for (const path of referenced) {
      if (!isInside(dir, path) || !existsSync(join(dir, path))) problems.push(`${where}: referenced file "${path}" not found`);
    }
    const files = [...new Set(referenced)].filter((p) => existsSync(join(dir, p))).sort().map((p) => fileDigest(dir, p));
    return [{ manifest, dir, skillMd, files }];
  });
}

/**
 * SKILL.md frontmatter must carry exactly the Agent Skills fields we emit
 * (`name`, `description`) and match the manifest, so the manifest stays the
 * single source of truth (verified format: agentskills.io/specification).
 */
function checkSkillFrontmatter(skillMd: string, manifest: SkillManifest): string[] {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(skillMd);
  if (!match?.[1]) return ['must start with YAML frontmatter delimited by ---'];
  const frontmatter = parseYaml(match[1]) as Record<string, unknown>;
  const problems: string[] = [];
  const keys = Object.keys(frontmatter).sort();
  if (keys.join(',') !== 'description,name') problems.push(`frontmatter must contain exactly name and description (found: ${keys.join(', ')})`);
  if (frontmatter['name'] !== manifest.key) problems.push('frontmatter name must equal the manifest key');
  if (frontmatter['description'] !== manifest.description) problems.push('frontmatter description must equal the manifest description');
  if (skillMd.split('\n').length > 500) problems.push('SKILL.md must stay under 500 lines');
  return problems;
}

function loadGoldenPaths(root: string, problems: string[]): GoldenPath[] {
  const base = join(root, GOLDEN_PATHS_DIR);
  if (!existsSync(base)) return [];
  return listDirs(base).flatMap((dirName) => {
    const dir = join(base, dirName);
    const where = `${GOLDEN_PATHS_DIR}/${dirName}`;
    const manifestPath = join(dir, 'golden-path.yaml');
    if (!existsSync(manifestPath)) {
      problems.push(`${where}: missing golden-path.yaml`);
      return [];
    }
    const manifest = readYaml<GoldenPathManifest>(manifestPath);
    const errors = check(SCHEMAS.goldenPath, manifest);
    if (errors.length > 0) {
      problems.push(...errors.map((e) => `${where}/golden-path.yaml: ${e}`));
      return [];
    }
    if (manifest.key !== dirName) problems.push(`${where}: key "${manifest.key}" must equal the directory name`);
    const files: FileDigest[] = [];
    for (const step of manifest.steps) {
      if (step.kind !== 'template') continue;
      const from = join(dir, step.from);
      if (!isInside(dir, step.from) || !existsSync(from)) {
        problems.push(`${where}: template directory "${step.from}" not found`);
        continue;
      }
      files.push(...listFiles(from).map((abs) => fileDigest(dir, relative(dir, abs))));
    }
    for (const variable of manifest.variables) {
      try {
        new RegExp(variable.pattern);
      } catch {
        problems.push(`${where}: variable ${variable.name} has an invalid pattern`);
      }
      if (!variable.pattern.startsWith('^') || !variable.pattern.endsWith('$')) {
        problems.push(`${where}: variable ${variable.name} pattern must be anchored with ^ and $`);
      }
    }
    return [{ manifest, dir, files: files.sort((a, b) => a.path.localeCompare(b.path)) }];
  });
}

function crossCheck(registry: StandardsRegistry, skills: Skill[], goldenPaths: GoldenPath[]): string[] {
  const problems: string[] = [];
  const ids = registry.standards.map((s) => s.id);
  for (const id of duplicates(ids)) problems.push(`duplicate standard id ${id}`);
  const known = new Set(ids);
  for (const standard of registry.standards) {
    for (const dep of standard.dependencies ?? []) if (!known.has(dep)) problems.push(`${standard.id} depends on unknown ${dep}`);
    if (standard.superseded_by && !known.has(standard.superseded_by)) problems.push(`${standard.id} superseded by unknown ${standard.superseded_by}`);
  }
  for (const key of duplicates(skills.map((s) => s.manifest.key))) problems.push(`duplicate skill key ${key}`);
  for (const path of goldenPaths) {
    for (const id of path.manifest.standards) if (!known.has(id)) problems.push(`golden path ${path.manifest.key} references unknown ${id}`);
  }
  return problems;
}

export function buildSnapshot(registry: StandardsRegistry, skills: Skill[], goldenPaths: GoldenPath[]): RegistrySnapshot {
  const items: SnapshotItem[] = [
    ...registry.standards.map((standard) => item('standard', standard.id, standard.version, standard.verification_status, { ...standard })),
    ...skills.map((skill) =>
      item('skill', skill.manifest.key, skill.manifest.version, skill.manifest.status, {
        manifest: skill.manifest,
        skill_md: skill.skillMd,
        files: skill.files,
      }),
    ),
    ...goldenPaths.map((path) =>
      item('golden_path', path.manifest.key, path.manifest.version, path.manifest.status, {
        manifest: path.manifest,
        files: path.files,
      }),
    ),
  ].sort((a, b) => (a.type === b.type ? compareAscii(a.key, b.key) : compareAscii(a.type, b.type)));

  return { schema: 'aeos.registry-snapshot/v1', registry_version: registry.version, digest: digestOf(items), items };
}

function item(type: SnapshotItem['type'], key: string, version: string, status: string, content: Record<string, unknown>): SnapshotItem {
  return { type, key, version, status, digest: digestOf(content), content };
}

// ------------------------------------------------------------------ helpers

function readYaml<T>(path: string): T {
  return parseYaml(readFileSync(path, 'utf8')) as T;
}

function listDirs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(compareAscii);
}

export function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return listFiles(path);
      return statSync(path).isFile() ? [path] : [];
    })
    .sort(compareAscii);
}

function fileDigest(base: string, path: string): FileDigest {
  return { path: path.split(sep).join('/'), sha256: sha256Hex(readFileSync(join(base, path))) };
}

function isInside(base: string, path: string): boolean {
  const target = resolve(base, path);
  return target === resolve(base) || target.startsWith(resolve(base) + sep);
}

function duplicates(values: string[]): string[] {
  return [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
}

export function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
