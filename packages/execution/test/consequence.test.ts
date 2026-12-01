import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkConsequenceChains, checkEpisode, type ConsequenceClaim } from '@aeos/contracts';
import {
  analyzeStaticDependencies,
  buildConsequenceChain,
  ClaudeBusinessAnalyst,
  consequenceClaims,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  dependencyPath,
  distillCandidateLessons,
  HostCommandSandbox,
  runSoftwareCompanyVerticalSlice,
  sealImpactPrediction,
  validateExperienceEpisode,
  withDisclosureCheck,
  type AgentSessionAdapter,
  type BusinessAnalystAgent,
  type ConsequenceLinkRecord,
  type ModelDisclosureStage,
  type SolutionArchitectAgent,
} from '../src/index.ts';
import { createAdvancingClock, createTempGitRepo, type TempGitRepo } from './helpers.ts';

/**
 * ADR-0031: consequence chains from tool-produced facts. A locally correct change to
 * component A (src/money.mjs, its own tests pass) breaks a check of component C
 * (src/report.mjs) that reaches A only through B (src/invoice.mjs).
 */

const MONEY = ['/** Formats integer cents as "$12.30". */', 'export function formatAmount(cents) {', '  return `$${(cents / 100).toFixed(2)}`;', '}', ''].join('\n');
const MONEY_GROUPED = [
  '/** Formats integer cents as "$1,234.56". */',
  'export function formatAmount(cents) {',
  "  const [whole, fraction] = (cents / 100).toFixed(2).split('.');",
  "  return `$${whole.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',')}.${fraction}`;",
  '}',
  '',
].join('\n');
const INVOICE = [
  "import { formatAmount } from './money.mjs';",
  '',
  '/** Printed invoice total. */',
  'export function invoiceTotal(lines) {',
  '  return formatAmount(lines.reduce((sum, line) => sum + line.cents, 0));',
  '}',
  '',
].join('\n');
const REPORT = [
  "import { invoiceTotal } from './invoice.mjs';",
  '',
  '/** Daily revenue in cents, read back from printed invoice totals ("$12.30"). */',
  'export function dailyRevenueCents(invoices) {',
  '  return invoices.reduce((sum, lines) => {',
  '    const printed = invoiceTotal(lines);',
  '    const match = /^\\$(\\d+)\\.(\\d{2})$/.exec(printed);',
  '    if (!match) throw new TypeError(`Unreadable total: ${printed}`);',
  '    return sum + Number(match[1]) * 100 + Number(match[2]);',
  '  }, 0);',
  '}',
  '',
].join('\n');
const MONEY_TEST = (grouped: boolean) =>
  [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { formatAmount } from '../src/money.mjs';",
    "test('formats cents', () => assert.equal(formatAmount(1230), '$12.30'));",
    ...(grouped ? ["test('groups thousands', () => assert.equal(formatAmount(123456), '$1,234.56'));"] : []),
    '',
  ].join('\n');
const REPORT_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { dailyRevenueCents } from '../src/report.mjs';",
  "test('daily revenue reads printed totals', () => assert.equal(dailyRevenueCents([[{ cents: 123456 }], [{ cents: 70 }]]), 123526));",
  '',
].join('\n');

function ledgerRepoFiles(): Record<string, string> {
  return {
    'package.json': JSON.stringify({ name: 'ledger-fixture', type: 'module' }),
    'src/money.mjs': MONEY,
    'src/invoice.mjs': INVOICE,
    'src/report.mjs': REPORT,
    'src/cart.mjs': 'export const cartSize = (items) => items.length;\n',
    'test/money.test.mjs': MONEY_TEST(false),
    'test/report.test.mjs': REPORT_TEST,
  };
}

describe('static dependency analysis', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
  });

  function tree(files: Record<string, string>): string {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-deps-')));
    dirs.push(dir);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    return dir;
  }

  it('resolves relative imports, re-exports, dynamic imports, require and require_relative, and records exports', () => {
    const dir = tree({
      'src/a.mjs': 'export function alpha() {}\nexport const beta = 1;\nexport { gamma as delta };\nconst gamma = 2;\n',
      'src/b.ts': "import { alpha } from './a.mjs';\nimport type { T } from './types';\nexport * from './c.js';\nconst lazy = () => import('./d');\n",
      'src/types.ts': 'export interface T { x: number }\n',
      'src/c.ts': "const fs = require('node:fs');\nconst e = require('./e.cjs');\nimport x from 'lodash';\nexport class Gamma {}\n",
      'src/d/index.js': 'export default 1;\n',
      'src/e.cjs': 'module.exports = {};\n',
      'lib/f.rb': "require_relative 'g'\nrequire 'json'\nmodule Billing\n  class Totals; end\nend\n",
      'lib/g.rb': 'class Gamma; end\n',
      'node_modules/pkg/index.js': "import './../../src/a.mjs';\n",
      '.hidden/h.js': "import '../src/a.mjs';\n",
      'src/outside.mjs': "import '../../escape.mjs';\n",
    });
    const analysis = analyzeStaticDependencies(dir, 'a'.repeat(40));
    expect(analysis.edges).toEqual([
      { dependent: 'lib/f.rb', dependency: 'lib/g.rb' },
      { dependent: 'src/b.ts', dependency: 'src/a.mjs' },
      { dependent: 'src/b.ts', dependency: 'src/c.ts' },
      { dependent: 'src/b.ts', dependency: 'src/d/index.js' },
      { dependent: 'src/b.ts', dependency: 'src/types.ts' },
      { dependent: 'src/c.ts', dependency: 'src/e.cjs' },
    ]);
    expect(analysis.exports['src/a.mjs']).toEqual(['alpha', 'beta', 'delta']);
    expect(analysis.exports['src/c.ts']).toEqual(['Gamma']);
    expect(analysis.exports['lib/f.rb']).toEqual(['Billing', 'Totals']);
    expect(analysis.files).toBe(9); // node_modules and dot directories are not scanned
    expect(analysis.truncated).toBe(false);
    expect(analyzeStaticDependencies(dir, 'a'.repeat(40)).digest).toBe(analysis.digest);
    expect(dependencyPath(analysis.edges, 'src/b.ts', ['src/e.cjs'])).toEqual(['src/b.ts', 'src/c.ts', 'src/e.cjs']);
    expect(dependencyPath(analysis.edges, 'src/a.mjs', ['src/e.cjs'])).toBeNull();
  });
});

describe('consequence chain in the vertical slice (A changed, C broke through B)', () => {
  const repos: TempGitRepo[] = [];
  afterEach(() => {
    while (repos.length > 0) repos.pop()?.cleanup();
  });

  const node = process.execPath;
  const MONEY_CHECK = [node, '--test', 'test/money.test.mjs'];
  const REPORT_CHECK = [node, '--test', 'test/report.test.mjs'];

  function participants(clock: () => Date) {
    const identity = (handle: string) => ({ handle, agentId: randomUUID(), roleKey: handle.split('.').pop() as string });
    const businessAnalyst: BusinessAnalystAgent = {
      identity: identity('software.product.business-analyst'),
      analyze: () => ({
        schema: 'aeos.requirements-analysis/v1',
        request_summary: 'Group thousands in formatted amounts.',
        scope: 'formatAmount in src/money.mjs.',
        requirements: [{ id: 'REQ-1', statement: 'formatAmount groups thousands with commas.', priority: 'must', source: 'requester' }],
        acceptance_criteria: [
          { id: 'AC-1', statement: 'formatAmount(123456) is "$1,234.56".', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'money test' } },
          { id: 'AC-2', statement: 'Daily revenue reports still work.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'report test' } },
        ],
        assumptions: [],
        constraints: [],
        out_of_scope: [],
        open_questions: [],
      }),
    };
    const solutionArchitect: SolutionArchitectAgent = {
      identity: identity('software.architecture.solution-architect'),
      design: () => ({
        summary: 'Group thousands in formatAmount.',
        targets: [{ kind: 'file', ref: 'src/money.mjs' }],
        constraints: [],
        invariantsAtRisk: [],
        engineerVerificationCommands: [MONEY_CHECK],
        qaVerificationCommands: [
          { acIds: ['AC-1'], command: MONEY_CHECK, description: 'money' },
          { acIds: ['AC-2'], command: REPORT_CHECK, description: 'report' },
        ],
      }),
    };
    const adapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      preparePrediction: ({ request, baseRevision }) =>
        sealImpactPrediction({
          schema: 'aeos.impact-prediction/v1',
          id: randomUUID(),
          scope: { enterprise_id: request.scope.enterprise_id, company_id: request.scope.company_id, company_key: request.scope.company_key, work_order_id: request.scope.work_order_id, execution_id: request.execution_id },
          recorded_at: clock().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          recorded_by: { handle: request.scope.agent_handle, agent_id: request.scope.agent_id },
          risk_level: request.governing_risk,
          depth: 'standard',
          change_summary: 'Group thousands in formatAmount.',
          repository_revision: baseRevision,
          targets: [{ kind: 'file', ref: 'src/money.mjs' }],
          predicted_effects: [
            { id: 'PE-1', target: { kind: 'file', ref: 'src/money.mjs' }, effect: 'Amounts print with grouping.', category: 'functional', likelihood: 'high', confidence: 'high', evidence_refs: [{ kind: 'code_reference', ref: 'src/money.mjs#L2' }] },
          ],
          invariants_at_risk: [],
          existing_tests: [],
          missing_tests: [],
          uncertainty: 'Consumers of printed amounts were not inspected.',
          supersedes: null,
        }),
      async execute({ workspaceDir }) {
        writeFileSync(join(workspaceDir, 'src/money.mjs'), MONEY_GROUPED);
        writeFileSync(join(workspaceDir, 'test/money.test.mjs'), MONEY_TEST(true));
        writeFileSync(join(workspaceDir, 'src/cart.mjs'), 'export const cartSize = (items) => items.length; // unrelated edit\n');
        return {
          status: 'completed',
          verifiedSummary: 'Grouped thousands in formatAmount; money tests pass.',
          decisions: [],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic-local', resolved: 'deterministic-local@0.1.0', pinned: true },
          toolCalls: 3,
          commitMessage: 'Group thousands in formatAmount',
        };
      },
    };
    return {
      businessAnalyst,
      solutionArchitect,
      engineer: { identity: identity('software.backend.backend-engineer'), adapter },
      qa: { identity: identity('software.quality.qa-engineer') },
      commandSandbox: new HostCommandSandbox({ reason: 'Unit test: checks use the host node binary.' }),
    };
  }

  it('records observed dependencies, an experimentally supported downstream effect, an inferred mechanism and a consequence candidate', async () => {
    const repo = createTempGitRepo(ledgerRepoFiles());
    repos.push(repo);
    const clock = createAdvancingClock('2026-12-01T10:00:00Z', 2);
    const slice = await runSoftwareCompanyVerticalSlice({
      scope: { enterpriseId: randomUUID(), companyId: randomUUID(), companyKey: 'software', projectKey: 'ledger', workOrderId: randomUUID(), repositoryRef: 'github.com/aeos-test/ledger', repoDir: repo.dir },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Group thousands in formatted amounts.',
      standardsLockDigest: `sha256:${'1'.repeat(64)}`,
      ...participants(clock),
      clock,
    });

    const { episode } = slice;
    expect(validateExperienceEpisode(episode)).toEqual([]);
    expect(checkEpisode(episode, slice.episodeContext)).toEqual([]);
    expect(slice.regressionReport.regressionsDetected).toBe(1);
    const [chain] = episode.consequence_chains ?? [];
    if (!chain) throw new Error('no consequence chain');
    expect(checkConsequenceChains({ chains: [chain], evidence: episode.evidence, steps: episode.timeline, candidateLessons: episode.candidate_lessons })).toEqual([]);
    expect(chain.action).toMatchObject({ step_ref: 'S-1', components: ['src/cart.mjs', 'src/money.mjs', 'test/money.test.mjs'], symbols: ['cartSize', 'formatAmount'] });
    const reportCheck = REPORT_CHECK.join(' ');
    expect(chain.initial_conditions.checks.map((c) => [c.check, c.result])).toEqual(
      expect.arrayContaining([[reportCheck, 'pass'], [MONEY_CHECK.join(' '), 'pass']]),
    );

    const byKind = (kind: ConsequenceLinkRecord['kind']) => chain.links.filter((link) => link.kind === kind);
    const evidence = (id: string) => episode.evidence.find((item) => item.id === id);
    // Dependency edges from the tool scan: B imports A, C imports B (observed).
    const dependencies = byKind('dependency');
    expect(dependencies.map((link) => [link.from, link.to, link.epistemic_status])).toEqual([
      ['src/invoice.mjs', 'src/money.mjs', 'observed'],
      ['src/report.mjs', 'src/invoice.mjs', 'observed'],
    ]);
    expect(evidence(dependencies[0]?.evidence_refs[0] as string)).toMatchObject({ kind: 'dependency_analysis', produced_by: { type: 'tool', tool: 'aeos-dependency-scanner' } });
    // Observed check results: the report check went pass → fail, the money check stayed green.
    expect(byKind('observation').map((link) => [link.check, link.before, link.after, link.effect])).toEqual(
      expect.arrayContaining([[reportCheck, 'pass', 'fail', 'regressed'], [MONEY_CHECK.join(' '), 'pass', 'pass', 'unaffected']]),
    );
    // The downstream effect on C is experimentally supported: reverting src/money.mjs alone restored the check.
    const [effect] = byKind('effect');
    expect(effect).toMatchObject({
      from: 'action', to: 'src/report.mjs', check: reportCheck, effect: 'regressed', consequence: 'indirect',
      via: dependencies.map((link) => link.id), epistemic_status: 'experimentally_supported',
    });
    expect(effect?.alternative_explanations.length).toBeGreaterThan(0);
    const reversal = episode.evidence.find((item) => item.kind === 'patch_reversal');
    expect(reversal).toMatchObject({ produced_by: { type: 'tool', tool: 'aeos-patch-reversal' } });
    expect(effect?.evidence_refs).toContain(reversal?.id);
    expect(reversal?.paired_runs?.map((run) => [run.revision === chain.action.head_revision, run.exit_code === 0])).toEqual([[true, false], [false, true]]);
    expect(reversal?.summary).toContain('With only src/money.mjs reverted');
    // Reverting the other changed files alone did not restore the check: recorded as plain test runs, never as reversal support.
    const notRestored = episode.evidence.filter((item) => item.summary.includes('did not restore the check'));
    expect(notRestored.map((item) => item.summary.match(/only (\S+) reverted/)?.[1])).toEqual(['src/cart.mjs', 'test/money.test.mjs']);
    expect(notRestored.every((item) => item.kind === 'test_run')).toBe(true);
    // Propagation through B is an inferred mechanism, never more.
    expect(byKind('mechanism')).toEqual([
      expect.objectContaining({ to: 'src/report.mjs', via: dependencies.map((link) => link.id), consequence: 'indirect', epistemic_status: 'inferred_mechanism' }),
    ]);
    expect(chain.predicted_effects).toEqual([{ ref: `${episode.predictions[0]?.prediction_id}#PE-1`, target: 'src/money.mjs', assessment: 'not_materialized' }]);
    expect(episode.known_limitations.join(' ')).toContain('restored 1 of 1 regressed check(s)');

    // The deterministic distiller turns the chain into an actionable candidate (a hypothesis with evidence links).
    const candidate = episode.candidate_lessons.find((lesson) => lesson.consequence_chain);
    expect(candidate).toMatchObject({
      evidence_level: 'hypothesis',
      recommendation: { action: 'require', subject: `running "${reportCheck}" when changing src/money.mjs` },
      consequence_chain: {
        chain_ref: 'CC-1', action_components: ['src/money.mjs'], affected_components: ['src/report.mjs'], via_components: ['src/invoice.mjs'],
        checks: [reportCheck], effect: 'regressed', epistemic_status: 'experimentally_supported', link_refs: [effect?.id as string],
      } satisfies Partial<ConsequenceClaim>,
    });
    expect(candidate?.statement).toContain('When changing src/money.mjs, also run');
    expect(candidate?.evidence_refs).toEqual(expect.arrayContaining([reversal?.id, dependencies[0]?.evidence_refs[0]]));
    // The generic regression candidate is not duplicated for a check the chain explains.
    expect(episode.candidate_lessons.filter((lesson) => lesson.statement.includes('was followed by') && !lesson.consequence_chain)).toEqual([]);
    expect(execFileSync('git', ['for-each-ref', '--format=%(refname)', 'refs/aeos/runs/'], { cwd: repo.dir, encoding: 'utf8' })).toMatch(/refs\/aeos\/runs\/reversal-/);
  }, 60_000);
});

describe('chain building without a regression', () => {
  it('records an unaffected indirect dependent as an observed effect and distils a claim without a recommendation', () => {
    const analysis = {
      revision: 'b'.repeat(40), files: 5, truncated: false, exports: { 'src/money.mjs': ['formatAmount'] }, digest: `sha256:${'d'.repeat(64)}`,
      edges: [
        { dependent: 'src/invoice.mjs', dependency: 'src/money.mjs' },
        { dependent: 'src/report.mjs', dependency: 'src/invoice.mjs' },
        { dependent: 'test/report.test.mjs', dependency: 'src/report.mjs' },
      ],
    };
    const check = 'node --test test/report.test.mjs';
    const chain = buildConsequenceChain({
      chainId: 'CC-1', repositoryRef: 'github.com/aeos-test/ledger', baseRevision: 'a'.repeat(40), headRevision: 'b'.repeat(40), actionStepId: 'S-1', diffEvidenceId: 'EV-1',
      changedFiles: ['src/money.mjs'],
      comparisons: [{ command: check, argv: ['node', '--test', 'test/report.test.mjs'], outcome: 'stable_pass', basePassed: true, headPassed: true, evidenceIds: ['EV-2'] }],
      analysis, analysisEvidenceId: 'EV-3', reversals: [], predictedEffects: [], environmentalAssumptions: ['Node.js'],
    });
    const evidence = [
      { id: 'EV-1', kind: 'diff', digest: `sha256:${'1'.repeat(64)}`, produced_by: { type: 'tool', execution_id: null, tool: 'git diff' } },
      { id: 'EV-2', kind: 'test_run', digest: `sha256:${'2'.repeat(64)}`, produced_by: { type: 'tool', execution_id: null, tool: 'node' } },
      { id: 'EV-3', kind: 'dependency_analysis', digest: analysis.digest, produced_by: { type: 'tool', execution_id: null, tool: 'aeos-dependency-scanner' } },
    ];
    const claims = consequenceClaims(chain, 'github.com/aeos-test/ledger');
    expect(claims).toEqual([
      expect.objectContaining({ effect: 'unaffected', epistemic_status: 'observed', affected_components: ['src/report.mjs'], via_components: ['src/invoice.mjs'], action_components: ['src/money.mjs'] }),
    ]);
    expect(chain.links.find((link) => link.kind === 'effect')).toMatchObject({ effect: 'unaffected', consequence: 'indirect', epistemic_status: 'observed' });
    expect(chain.links.some((link) => link.kind === 'mechanism')).toBe(false); // nothing propagated: no mechanism is inferred
    const [candidate] = distillCandidateLessons({
      repositoryRef: 'github.com/aeos-test/ledger', baseRevision: 'a'.repeat(40), headRevision: 'b'.repeat(40), problemStatement: 'Change formatAmount.', technologies: [],
      governingRisk: 'low', verdict: 'accepted', changedFiles: ['src/money.mjs'], criteria: [{ acId: 'AC-1', status: 'pass' }],
      comparisons: [{ command: check, outcome: 'stable_pass', baseExitCode: 0, headExitCode: 0, evidenceIds: ['EV-2'], relationIds: [] }],
      qaEvidence: [], diffEvidenceId: 'EV-1', prediction: null, consequence: { chain, claims },
    });
    expect(candidate).toMatchObject({ consequence_chain: { effect: 'unaffected' }, evidence_level: 'hypothesis' });
    expect(candidate?.recommendation).toBeUndefined();
    const steps = [{ id: 'S-1', kind: 'action' }];
    expect(checkConsequenceChains({ chains: [chain], evidence, steps, candidateLessons: candidate ? [candidate] : [] })).toEqual([]);
  });
});

describe('disclosure checks before model calls (ADR-0031)', () => {
  it('runs the check immediately before the prediction call and the session start, and a rejection stops the call', async () => {
    const calls: string[] = [];
    const inner: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      preparePrediction: () => {
        calls.push('predict');
        return null;
      },
      execute: async () => {
        calls.push('execute');
        throw new Error('not reached in this test');
      },
      describeEnforcement: () => {
        calls.push('describe');
        return { kind: 'none' } as never;
      },
    };
    let allow = true;
    const stages: ModelDisclosureStage[] = [];
    const guarded = withDisclosureCheck(inner, async (stage) => {
      stages.push(stage);
      if (!allow) throw new Error('lesson revoked');
    });
    await guarded.preparePrediction?.({ request: {} as never, workspaceDir: '/tmp', baseRevision: 'a', signal: new AbortController().signal });
    guarded.describeEnforcement?.({} as never);
    allow = false;
    await expect(guarded.execute({} as never)).rejects.toThrow('lesson revoked');
    expect(stages).toEqual(['impact_prediction', 'engineer_session']);
    expect(calls).toEqual(['predict', 'describe']); // the session never started

    const noPrediction = withDisclosureCheck({ contract: 'agent_session', descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR, execute: inner.execute }, async () => {});
    expect(noPrediction.preparePrediction).toBeUndefined();
  });

  it('runs the planning agent check before its structured call', async () => {
    const prompts: string[] = [];
    const caller = async <T>(prompt: string) => {
      prompts.push(prompt);
      return { output: {} as T, resolvedModel: 'm', requestedModel: 'm', usage: [], startedAt: '', endedAt: '', durationMs: 0 } as never;
    };
    const ba = new ClaudeBusinessAnalyst(
      { handle: 'software.product.business-analyst', agentId: randomUUID(), roleKey: 'business-analyst' },
      { key: 'WO-1', title: 'T', description: null, requirements: [], acceptanceCriteria: [] },
      { cwd: '/tmp' },
      { caller, beforeModelCall: async (stage) => { if (stage === 'business_analyst') throw new Error('lesson expired'); } },
    );
    await expect(ba.analyze({ workOrderId: 'WO-1', problemStatement: 'p', repositoryRef: 'r', constraints: [] })).rejects.toThrow('lesson expired');
    expect(prompts).toEqual([]);
  });
});
