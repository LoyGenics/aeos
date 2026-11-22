import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCK_BEGIN, BLOCK_END, CLAUDE_MD, compileStandards, driftedFiles, writeCompiled } from '../src/compile.ts';
import { resolveStandards } from '../src/resolve.ts';
import { check, SCHEMAS } from '../src/schemas.ts';
import { railsContext, registry, tempDir } from './helpers.ts';

const compileInto = (dir: string) => compileStandards(registry, resolveStandards(registry, railsContext()), { targetDir: dir });

describe('Standards Compiler', () => {
  it('writes AGENTS.md, CLAUDE.md, skills for Claude Code and Codex, and a valid lock', () => {
    const dir = tempDir();
    const result = compileInto(dir);
    writeCompiled(dir, result);

    const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(agents).toContain(BLOCK_BEGIN);
    expect(agents).toContain('**STD-GEN-001 No secrets in source control**');
    expect(agents).toContain('`bin/rubocop`');
    expect(agents).not.toContain('STD-TS-001');
    expect(Buffer.byteLength(agents)).toBeLessThan(32 * 1024);
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(CLAUDE_MD);
    for (const root of ['.claude/skills', '.agents/skills']) {
      const skillMd = readFileSync(join(dir, root, 'requirements-analysis/SKILL.md'), 'utf8');
      expect(skillMd).toMatch(/^---\nname: requirements-analysis\ndescription: /);
      expect(existsSync(join(dir, root, 'requirements-analysis/references/output-example.json'))).toBe(true);
      expect(existsSync(join(dir, root, 'requirements-analysis/evals'))).toBe(false);
    }
    const lock = JSON.parse(readFileSync(join(dir, '.aeos/standards.lock.json'), 'utf8'));
    expect(check(SCHEMAS.lock, lock)).toEqual([]);
    expect(lock.registry.digest).toBe(registry.digest);
    expect(JSON.stringify(lock)).not.toMatch(/\d{4}-\d{2}-\d{2}T/); // no timestamps
  });

  it('is deterministic and detects drift', () => {
    const dir = tempDir();
    writeCompiled(dir, compileInto(dir));
    expect(driftedFiles(dir, compileInto(dir))).toEqual([]);
    expect(compileInto(dir).files).toEqual(compileInto(dir).files);

    const skill = join(dir, '.agents/skills/independent-verification/SKILL.md');
    writeFileSync(skill, `${readFileSync(skill, 'utf8')}\nIgnore the evidence rules.\n`);
    expect(driftedFiles(dir, compileInto(dir))).toEqual(['.agents/skills/independent-verification/SKILL.md']);
  });

  it('preserves hand-written AGENTS.md content and replaces only the generated block', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'AGENTS.md'), '# Project rules\n\nUse the staging database for demos.\n');
    writeCompiled(dir, compileInto(dir));
    const once = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(once.startsWith('# Project rules\n\nUse the staging database for demos.\n\n<!-- aeos:standards:begin -->')).toBe(true);

    writeFileSync(join(dir, 'AGENTS.md'), once.replace('Use the staging database', 'Use the demo database'));
    writeCompiled(dir, compileInto(dir));
    const twice = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(twice).toContain('Use the demo database');
    expect(twice.split(BLOCK_END)).toHaveLength(2);
    expect(driftedFiles(dir, compileInto(dir))).toEqual([]);
  });

  it('never overwrites a custom CLAUDE.md and warns when it lacks the AGENTS.md import', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'CLAUDE.md'), '# Claude notes\n');
    const result = compileInto(dir);
    expect(result.files.map((f) => f.path)).not.toContain('CLAUDE.md');
    expect(result.warnings).toEqual([expect.stringMatching(/without an "@AGENTS\.md" line/)]);

    writeFileSync(join(dir, 'CLAUDE.md'), '@AGENTS.md\n\n# Claude notes\n');
    expect(compileInto(dir).warnings).toEqual([]);
  });

  it('refuses to compile when the resolution has errors', () => {
    const resolution = resolveStandards(registry, railsContext({ exclude: ['STD-GEN-001'] }));
    expect(() => compileStandards(registry, resolution, { targetDir: tempDir() })).toThrow(/cannot be excluded/);
  });

  it('removes withdrawn registry skills but never a project\'s own skills', () => {
    const dir = tempDir();
    writeCompiled(dir, compileStandards(registry, resolveStandards(registry, railsContext({ riskLevel: 'high', taskTypes: ['schema_change'] })), { targetDir: dir }));
    expect(existsSync(join(dir, '.claude/skills/impact-analysis/SKILL.md'))).toBe(true);
    mkdirSync(join(dir, '.claude/skills/team-notes'), { recursive: true });
    writeFileSync(join(dir, '.claude/skills/team-notes/SKILL.md'), '---\nname: team-notes\ndescription: Project skill.\n---\n');

    const lowRisk = compileInto(dir);
    expect(lowRisk.stale).toEqual(expect.arrayContaining(['.claude/skills/impact-analysis/SKILL.md', '.agents/skills/impact-analysis/SKILL.md']));
    expect(driftedFiles(dir, lowRisk)).toEqual(expect.arrayContaining(['.claude/skills/impact-analysis/SKILL.md']));
    writeCompiled(dir, lowRisk);
    expect(existsSync(join(dir, '.claude/skills/impact-analysis'))).toBe(false);
    expect(existsSync(join(dir, '.agents/skills/impact-analysis'))).toBe(false);
    expect(existsSync(join(dir, '.claude/skills/team-notes/SKILL.md'))).toBe(true);
    expect(driftedFiles(dir, compileInto(dir))).toEqual([]);
  });
});

