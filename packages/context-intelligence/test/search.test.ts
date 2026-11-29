import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectRecentGitHistory, searchRepository } from '../src/search.ts';

const tempDirs: string[] = [];

function createFixtureRepo(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'aeos-ctx-search-'));
  tempDirs.push(root);
  for (const [relPath, content] of Object.entries(files)) {
    const abs = join(root, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('searchRepository', () => {
  it('skips ignored directories (.git, node_modules, vendor, dist, tmp), binaries, and symlinks', () => {
    const repo = createFixtureRepo({
      'src/service.ts': 'export function findTenantLedger() { return "ok"; }\n',
      '.git/HEAD': 'findTenantLedger ref: refs/heads/main\n',
      'node_modules/pkg/index.js': 'export function findTenantLedger() {}\n',
      'vendor/bundle/lib.rb': 'def findTenantLedger; end\n',
      'dist/service.js': 'export function findTenantLedger() {}\n',
      'tmp/cache.txt': 'findTenantLedger\n',
      'assets/logo.png': Buffer.from('findTenantLedger\x00\x89PNG'),
      'data/blob.dat': Buffer.from([0x66, 0x69, 0x6e, 0x64, 0x00, 0x01, 0x02]),
    });

    symlinkSync(join(repo, 'src/service.ts'), join(repo, 'src/link.ts'));

    const slices = searchRepository(repo, { exact: ['findTenantLedger'], includeTests: false, includeImports: false });
    expect(slices.map((s) => s.path)).toEqual(['src/service.ts']);
  });

  it('supports symbol-aware definition lookup across Ruby, TypeScript, Python, and Rust', () => {
    const repo = createFixtureRepo({
      'app/models/billing_ledger.rb': [
        'module Billing',
        '  class LedgerEntry',
        '    def self.reconcile!(account_id)',
        '      account_id',
        '    end',
        '  end',
        'end',
      ].join('\n'),
      'app/services/caller.rb': '# mentions LedgerEntry and reconcile! only in comments\n',
      'src/types.ts': [
        'export interface BudgetEnvelope {',
        '  limit: number;',
        '}',
        'export type BudgetId = string;',
        'export const DEFAULT_BUDGET = 1000;',
        'export class BudgetAllocator {}',
        'export function computeBudgetRatio(a: number) { return a; }',
      ].join('\n'),
      'py/planner.py': [
        'class PlanNode:',
        '    pass',
        '',
        'async def evaluate_plan(node):',
        '    return node',
      ].join('\n'),
      'rust/engine.rs': [
        'pub struct ContextWindow { pub size: usize }',
        'pub enum RiskTier { Low, High }',
        'pub trait BudgetPolicy {}',
        'pub async fn allocate_tokens() -> usize { 0 }',
      ].join('\n'),
    });

    const rbResults = searchRepository(repo, {
      symbols: ['LedgerEntry', 'reconcile!'],
      keywords: ['LedgerEntry'],
      includeImports: false,
      includeTests: false,
    });
    expect(rbResults[0]?.path).toBe('app/models/billing_ledger.rb');
    expect(rbResults[0]?.matchKinds).toContain('symbol_definition');
    expect(rbResults[0]?.matchedSymbols).toEqual(['LedgerEntry', 'reconcile!']);
    expect(rbResults[0]?.matchLines).toEqual([2, 3]);

    const tsResults = searchRepository(repo, {
      symbols: ['BudgetEnvelope', 'BudgetId', 'DEFAULT_BUDGET', 'BudgetAllocator', 'computeBudgetRatio'],
      includeImports: false,
      includeTests: false,
    });
    expect(tsResults).toHaveLength(1);
    expect(tsResults[0]?.path).toBe('src/types.ts');
    expect(tsResults[0]?.matchedSymbols).toEqual([
      'BudgetAllocator',
      'BudgetEnvelope',
      'BudgetId',
      'DEFAULT_BUDGET',
      'computeBudgetRatio',
    ]);

    const pyResults = searchRepository(repo, {
      symbols: ['PlanNode', 'evaluate_plan'],
      includeImports: false,
      includeTests: false,
    });
    expect(pyResults[0]?.path).toBe('py/planner.py');
    expect(pyResults[0]?.matchLines).toEqual([1, 4]);

    const rsResults = searchRepository(repo, {
      symbols: ['ContextWindow', 'RiskTier', 'BudgetPolicy', 'allocate_tokens'],
      includeImports: false,
      includeTests: false,
    });
    expect(rsResults[0]?.path).toBe('rust/engine.rs');
    expect(rsResults[0]?.matchLines).toEqual([1, 2, 3, 4]);
  });

  it('discovers local relative imports, Ruby require_relative, and companion test files', () => {
    const repo = createFixtureRepo({
      'src/invoice.ts': [
        "import { formatCents } from './money.js';",
        'export function renderInvoice(cents: number): string {',
        '  return formatCents(cents);',
        '}',
      ].join('\n'),
      'src/money.ts': 'export function formatCents(c: number): string { return `${c}`; }\n',
      'src/report.ts': [
        "import { renderInvoice } from './invoice.ts';",
        'export const buildReport = () => renderInvoice(100);',
      ].join('\n'),
      'test/invoice.test.ts': 'import { renderInvoice } from "../src/invoice.ts";\nconsole.log(renderInvoice(5));\n',
      'app/models/agent.rb': [
        "require_relative 'concerns/tenant_scoped'",
        'class Agent',
        '  def active?; true; end',
        'end',
      ].join('\n'),
      'app/models/concerns/tenant_scoped.rb': 'module TenantScoped; end\n',
      'test/models/agent_test.rb': 'class AgentTest; end\n',
    });

    const tsSlices = searchRepository(repo, { symbols: ['renderInvoice'] });
    const tsPaths = tsSlices.map((s) => s.path);
    expect(tsPaths[0]).toBe('src/invoice.ts');
    expect(tsPaths).toContain('src/money.ts');
    expect(tsPaths).toContain('src/report.ts');
    expect(tsPaths).toContain('test/invoice.test.ts');
    expect(tsSlices.find((s) => s.path === 'test/invoice.test.ts')?.matchKinds).toContain('companion_test');
    expect(tsSlices.find((s) => s.path === 'src/money.ts')?.matchKinds).toContain('import_dependency');

    const rbSlices = searchRepository(repo, { symbols: ['Agent'] });
    const rbPaths = rbSlices.map((s) => s.path);
    expect(rbPaths[0]).toBe('app/models/agent.rb');
    expect(rbPaths).toContain('app/models/concerns/tenant_scoped.rb');
    expect(rbPaths).toContain('test/models/agent_test.rb');
    expect(rbSlices.find((s) => s.path === 'test/models/agent_test.rb')?.matchKinds).toContain('companion_test');
    expect(rbSlices.find((s) => s.path === 'app/models/concerns/tenant_scoped.rb')?.matchKinds).toContain('import_dependency');
  });

  it('discovers sibling companion tests (foo.ts -> foo.test.ts, foo.rb -> foo_test.rb) and honors pathPrefixes', () => {
    const repo = createFixtureRepo({
      'foo.ts': 'export function siblingTsTarget() { return 1; }\n',
      'foo.test.ts': 'import { siblingTsTarget } from "./foo.ts";\nsiblingTsTarget();\n',
      'foo.rb': 'def sibling_rb_target; 1; end\n',
      'foo_test.rb': 'require_relative "foo"\n',
      'other/noise.ts': 'export function siblingTsTarget() { return 2; }\n',
    });

    const tsSlices = searchRepository(repo, { symbols: ['siblingTsTarget'], pathPrefixes: ['foo.ts'] });
    expect(tsSlices.map((s) => s.path)).toEqual(['foo.ts', 'foo.test.ts']);
    expect(tsSlices[1]?.matchKinds).toContain('companion_test');

    const rbSlices = searchRepository(repo, { symbols: ['sibling_rb_target'], includeImports: false });
    expect(rbSlices.map((s) => s.path)).toEqual(['foo.rb', 'foo_test.rb']);
    expect(rbSlices[1]?.matchKinds).toContain('companion_test');
  });

  it('extracts bounded snippets with SHA-256 digests and Math.ceil(bytes / 4) estimated tokens', () => {
    const longLines = Array.from({ length: 120 }, (_, i) => `// line ${i + 1}`);
    longLines[69] = 'export function targetNeedle() { return 42; }';

    const repo = createFixtureRepo({
      'src/large.ts': longLines.join('\n'),
    });

    const slices = searchRepository(repo, {
      symbols: ['targetNeedle'],
      maxSnippetLines: 15,
      contextLines: 3,
      includeImports: false,
      includeTests: false,
    });

    expect(slices).toHaveLength(1);
    const slice = slices[0];
    expect(slice).toBeDefined();
    if (!slice) return;

    expect(slice.truncated).toBe(true);
    expect(slice.startLine).toBe(67);
    expect(slice.endLine).toBe(81);
    expect(slice.matchLines).toEqual([70]);
    expect(slice.content).toContain('export function targetNeedle()');
    expect(slice.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(slice.measurement).toBe('estimated');
    expect(slice.estimatedTokens).toBe(Math.ceil(Buffer.byteLength(slice.content, 'utf8') / 4));
  });

  it('handles git history gracefully for non-git directories and ranks deterministically for git repos', () => {
    const nonGitRepo = createFixtureRepo({
      'src/a.ts': 'export const alpha = 1;\n',
      'src/b.ts': 'export const beta = 2;\n',
    });

    expect(inspectRecentGitHistory(nonGitRepo)).toEqual({ revision: null, recentFiles: [] });
    const nonGitSlices = searchRepository(nonGitRepo, {
      keywords: ['alpha'],
      includeGitHistory: true,
    });
    expect(nonGitSlices[0]?.gitRevision).toBeNull();
    expect(nonGitSlices[0]?.path).toBe('src/a.ts');

    // Initialize a real git repo safely (no shell).
    const gitRepo = createFixtureRepo({
      'src/recent.ts': 'export const marker = "v1";\n',
      'src/older.ts': 'export const marker = "v1";\n',
    });
    const runGit = (args: string[]) =>
      spawnSync('git', ['-C', gitRepo, ...args], { encoding: 'utf8', shell: false });

    const init = runGit(['init']);
    if (init.status === 0) {
      runGit(['config', 'user.email', 'test@aeos.local']);
      runGit(['config', 'user.name', 'AEOS Test']);
      runGit(['add', 'src/older.ts']);
      runGit(['commit', '-m', 'add older']);
      runGit(['add', 'src/recent.ts']);
      runGit(['commit', '-m', 'add recent']);

      const firstRun = searchRepository(gitRepo, { keywords: ['marker'], includeGitHistory: true });
      const secondRun = searchRepository(gitRepo, { keywords: ['marker'], includeGitHistory: true });

      expect(firstRun).toEqual(secondRun);
      expect(firstRun[0]?.path).toBe('src/recent.ts');
      expect(firstRun[0]?.gitRevision).toMatch(/^[0-9a-f]+$/);
      expect(firstRun[0]?.matchKinds).toContain('git_recent');
    }
  });
});
