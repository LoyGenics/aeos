import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotPath, repoRoot } from '../src/paths.ts';
import { loadRegistry, RegistryError } from '../src/registry.ts';
import { check, SCHEMAS } from '../src/schemas.ts';
import { registry, tempDir } from './helpers.ts';

function copyRegistry(): string {
  const root = tempDir();
  for (const dir of ['governance', 'skills']) cpSync(join(repoRoot, dir), join(root, dir), { recursive: true });
  return root;
}

describe('registry', () => {
  it('loads standards, skills and golden paths and validates the snapshot contract', () => {
    expect(registry.standards.length).toBeGreaterThanOrEqual(20);
    expect(registry.skills.map((s) => s.manifest.key)).toEqual(['impact-analysis', 'independent-verification', 'requirements-analysis']);
    expect(registry.goldenPaths.map((p) => p.manifest.key)).toEqual(['rails-api-postgresql']);
    expect(check(SCHEMAS.snapshot, registry.snapshot)).toEqual([]);
    expect(registry.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('computes a stable digest', () => {
    expect(loadRegistry().digest).toBe(registry.digest);
  });

  it('matches the committed snapshot (run `pnpm --filter @aeos/standards snapshot` after editing the registry)', () => {
    expect(readFileSync(snapshotPath, 'utf8')).toBe(`${JSON.stringify(registry.snapshot, null, 2)}\n`);
  });

  it('changes the digest when any skill resource changes', () => {
    const root = copyRegistry();
    const example = join(root, 'skills/requirements-analysis/references/output-example.json');
    writeFileSync(example, readFileSync(example, 'utf8').replace('CSV', 'TSV'));
    expect(loadRegistry(root).digest).not.toBe(registry.digest);
  });

  it('rejects SKILL.md frontmatter that drifts from the manifest', () => {
    const root = copyRegistry();
    const skillMd = join(root, 'skills/requirements-analysis/SKILL.md');
    writeFileSync(skillMd, readFileSync(skillMd, 'utf8').replace('name: requirements-analysis', 'name: requirements'));
    expect(() => loadRegistry(root)).toThrow(RegistryError);
  });

  it('rejects skill names the Agent Skills spec forbids', () => {
    const root = copyRegistry();
    const manifest = join(root, 'skills/requirements-analysis/skill.yaml');
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('key: requirements-analysis', 'key: claude-requirements'));
    expect(() => loadRegistry(root)).toThrow(/key/);
  });

  it('rejects a verified skill without passing evidence', () => {
    const root = copyRegistry();
    const manifest = join(root, 'skills/requirements-analysis/skill.yaml');
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('status: candidate', 'status: verified'));
    expect(() => loadRegistry(root)).toThrow(/evidence/);
  });

  it('rejects enforced standards without a CI check and golden paths referencing unknown standards', () => {
    const root = copyRegistry();
    const path = join(root, 'governance/golden-paths/rails-api-postgresql/golden-path.yaml');
    writeFileSync(path, readFileSync(path, 'utf8').replace('standards: [STD-RAILS-001', 'standards: [STD-NOPE-001'));
    expect(() => loadRegistry(root)).toThrow(/unknown STD-NOPE-001/);
  });
});
