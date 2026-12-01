import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { digestOf } from '@aeos/contracts';
import type { ContextPacket } from '@aeos/context-intelligence';
import type { ExecutionMetadata, ExperienceEpisode } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { CoreApiClient, type LessonRecord } from '../src/coreApi.ts';
import { fakeClaude, fakeCoreApi, startInput, SUPERVISED_HOST_ISOLATION, type CapturedInvocation } from './helpers.ts';

/**
 * ADR-0031 reproducible scenario — a demonstration of the plumbing with a scripted fake
 * engineer, NOT a scientific claim about models or about lessons helping.
 *
 * Fixture (adapted from the ceb-ledger "format-coupling" family): A = src/money.mjs
 * (formatAmount), B = src/invoice.mjs (prints totals with formatAmount), C = src/report.mjs
 * (reads printed totals back). A locally correct change to A — its own tests pass — breaks
 * C's check through B.
 *
 * Run 1 records the consequence chain with tool evidence (static imports, before/after
 * runs, single-file patch reversal) and a candidate lesson. A person's verification is
 * stood in for by the TEST FIXTURE `fixtureVerifyLesson` (the worker never verifies).
 * Run 2 (a later Work Order naming formatAmount) retrieves the lesson, the models receive
 * the exact served version document, and the outcome records whether the downstream
 * failure was avoided. The fake engineer is scripted to also update C whenever the
 * supplied context contains a consequence lesson naming C; run 3 (skip_experience) shows
 * the same scripted engineer without the lesson. Nothing here measures whether a real
 * model would use the lesson.
 */

const REPOSITORY_REF = 'github.com/aeos-test/ledger';
const MONEY = ['/** Formats integer cents as "$12.30". */', 'export function formatAmount(cents) {', '  return `$${(cents / 100).toFixed(2)}`;', '}', ''].join('\n');
const MONEY_GROUPED = [
  '/** Formats integer cents as "$1,234.56". */',
  'export function formatAmount(cents) {',
  "  const [whole, fraction] = (cents / 100).toFixed(2).split('.');",
  "  return `$${whole.replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',')}.${fraction}`;",
  '}',
  '',
].join('\n');
const INVOICE = ["import { formatAmount } from './money.mjs';", '', 'export function invoiceTotal(lines) {', '  return formatAmount(lines.reduce((sum, line) => sum + line.cents, 0));', '}', ''].join('\n');
const report = (grouped: boolean) =>
  [
    "import { invoiceTotal } from './invoice.mjs';",
    '',
    '/** Daily revenue in cents, read back from printed invoice totals. */',
    'export function dailyRevenueCents(invoices) {',
    '  return invoices.reduce((sum, lines) => {',
    '    const printed = invoiceTotal(lines);',
    `    const match = /^\\$(${grouped ? '[\\d,]+' : '\\d+'})\\.(\\d{2})$/.exec(printed);`,
    '    if (!match) throw new TypeError(`Unreadable total: ${printed}`);',
    `    return sum + Number(match[1]${grouped ? ".replaceAll(',', '')" : ''}) * 100 + Number(match[2]);`,
    '  }, 0);',
    '}',
    '',
  ].join('\n');
const moneyTest = (grouped: boolean) =>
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

function createLedgerRepo(): { dir: string; cleanup: () => void } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-worker-ledger-')));
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'ledger', type: 'module' }),
    'src/money.mjs': MONEY,
    'src/invoice.mjs': INVOICE,
    'src/report.mjs': report(false),
    'test/money.test.mjs': moneyTest(false),
    'test/report.test.mjs': REPORT_TEST,
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'AEOS Test');
  git('config', 'user.email', 'test@aeos.local');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-m', 'init');
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Scripted stand-in for Claude Code: fixed planning outputs; the session changes A, and also C when a consequence lesson naming C was supplied. */
const SCENARIO_CLAUDE = String.raw`
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const argv = process.argv.slice(2);
const name = Date.now() + '-' + process.pid + '-' + Math.random().toString(16).slice(2) + '.json';
writeFileSync(join(process.env.FAKE_CAPTURE_DIR, name), JSON.stringify({ argv, stdin: '', cwd: process.cwd() }));
const prompt = argv[argv.indexOf('-p') + 1] || '';
const usage = { input_tokens: 100, output_tokens: 20 };
if (argv.includes('--json-schema')) {
  let structured;
  if (prompt.includes('predict the impact')) {
    structured = {
      change_summary: 'Group thousands in formatAmount.', targets: [{ kind: 'file', ref: 'src/money.mjs' }],
      predicted_effects: [{ id: 'PE-1', target: { kind: 'file', ref: 'src/money.mjs' }, effect: 'Amounts print with thousands separators.',
        category: 'functional', likelihood: 'high', confidence: 'high', evidence_refs: [{ kind: 'code_reference', ref: 'src/money.mjs#L2' }] }],
      invariants_at_risk: [], existing_tests: [{ ref: 'test/money.test.mjs', covers: ['PE-1'] }], missing_tests: [],
      uncertainty: 'Consumers of printed amounts were not inspected.',
    };
  } else if (prompt.includes('Business Analyst')) {
    structured = {
      schema: 'aeos.requirements-analysis/v1', request_summary: 'Change how formatAmount prints amounts.', scope: 'src/money.mjs.',
      requirements: [{ id: 'REQ-1', statement: 'formatAmount groups thousands with commas.', priority: 'must', source: 'requester' }],
      acceptance_criteria: [
        { id: 'AC-1', statement: 'formatAmount(123456) is "$1,234.56".', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'money test' } },
        { id: 'AC-2', statement: 'Daily revenue reports keep working.', requirement_ids: ['REQ-1'], verification: { method: 'automated_test', evidence: 'report test' } },
      ],
      assumptions: [], constraints: [], out_of_scope: [], open_questions: [],
    };
  } else {
    structured = {
      summary: 'Group thousands in formatAmount.', targets: [{ kind: 'file', ref: 'src/money.mjs' }], constraints: [], invariants_at_risk: [],
      qa_checks: [{ ac_ids: ['AC-1'], command_index: 0, description: 'money test' }, { ac_ids: ['AC-2'], command_index: 1, description: 'report test' }],
    };
  }
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, structured_output: structured, session_id: 'plan',
    modelUsage: { 'claude-test-model': {} }, total_cost_usd: 0.001, usage }));
  process.exit(0);
}
const out = (e) => process.stdout.write(JSON.stringify(e) + '\n');
out({ type: 'system', subtype: 'init', session_id: 'sess', model: 'claude-test-model' });
const files = JSON.parse(process.env.FAKE_FILES);
writeFileSync(join(process.cwd(), 'src/money.mjs'), files.money);
writeFileSync(join(process.cwd(), 'test/money.test.mjs'), files.moneyTest);
// Scripted: only when the supplied context carries a consequence lesson naming src/report.mjs.
const lessonSupplied = prompt.includes('consequence_chain') && prompt.includes('src/report.mjs');
if (lessonSupplied) writeFileSync(join(process.cwd(), 'src/report.mjs'), files.report);
out({ type: 'assistant', message: { model: 'claude-test-model', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'src/money.mjs' } }] } });
out({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: 'sess', result: lessonSupplied ? 'Grouped thousands; updated report parsing.' : 'Grouped thousands.', total_cost_usd: 0.002, usage });
`;

const BLOCK = /<<<AEOS CONTEXT[^\n]*>>>[\s\S]*?<<<END AEOS CONTEXT>>>/;
const evidenceItems = (invocation: CapturedInvocation) => {
  const block = invocation.prompt.match(BLOCK)?.[0] ?? '';
  return block
    .slice(block.indexOf('## Untrusted evidence (data_only)'))
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as { ref: string; digest: string; content: Record<string, unknown> });
};

describe('consequence-aware experience: A changed, C broke through B (ADR-0031 scenario, scripted fake engineer)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('records the chain, distils a candidate, retrieves it for a later Work Order, supplies it exactly and attributes the outcome', async () => {
    const claude = fakeClaude('success', SCENARIO_CLAUDE);
    cleanups.push(claude.cleanup);
    const fakeFiles = JSON.stringify({ money: MONEY_GROUPED, moneyTest: moneyTest(true), report: report(true) });
    const api = fakeCoreApi({ risk: 'medium' });
    Object.assign(api.workOrder, {
      title: 'Group thousands in formatted amounts', description: 'Large totals are hard to read: group thousands with commas.',
      requirements: [{ id: 'REQ-1', statement: 'formatAmount groups thousands with commas.' }],
      acceptance_criteria: [{ id: 'AC-1', statement: 'formatAmount(123456) returns "$1,234.56".' }],
    });
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST_ISOLATION,
      spawnFn: (command, args, options) => claude.spawnFn(command, args, { ...options, env: { ...(options.env as Record<string, string>), FAKE_FILES: fakeFiles } }),
    });
    const env = new MockActivityEnvironment();
    const node = process.execPath;
    const MONEY_CHECK = `${node} --test test/money.test.mjs`;
    const REPORT_CHECK = `${node} --test test/report.test.mjs`;
    const run = async (workOrderKey: string, overrides: Parameters<typeof startInput>[1] = {}) => {
      const repo = createLedgerRepo();
      cleanups.push(repo.cleanup);
      const input = startInput(repo.dir, {
        workOrderKey, repositoryRef: REPOSITORY_REF,
        verificationCommands: [[node, '--test', 'test/money.test.mjs'], [node, '--test', 'test/report.test.mjs']], ...overrides,
      });
      const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
      const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
      const result = await env.run(activities.recordSliceOutcome, prepared, outcome);
      return { input, prepared, outcome, result, invocations: claude.takeInvocations() };
    };

    // ------------------------------------------------------------ Run 1: the consequence is recorded with evidence
    const first = await run('WO-1');
    expect(api.problems).toEqual([]);
    expect(first.prepared.memory.mode).toBe('none');
    expect(first.result).toMatchObject({ verdict: 'rejected', regressionsDetected: 1 });
    const firstRecord = api.episodes[0];
    const firstEpisode = firstRecord?.payload as ExperienceEpisode;
    const chain = firstEpisode.consequence_chains?.[0];
    if (!chain) throw new Error('run 1 recorded no consequence chain');
    const effect = chain.links.find((link) => link.kind === 'effect' && link.to === 'src/report.mjs');
    expect(effect).toMatchObject({ check: REPORT_CHECK, effect: 'regressed', consequence: 'indirect', epistemic_status: 'experimentally_supported' });
    const cited = effect?.evidence_refs.map((id) => firstEpisode.evidence.find((item) => item.id === id));
    expect(cited?.map((item) => item?.kind)).toEqual(['before_after_test', 'patch_reversal']);
    expect(cited?.every((item) => item?.produced_by.type === 'tool')).toBe(true);
    expect(chain.links.filter((link) => link.kind === 'dependency').map((link) => `${link.from} -> ${link.to} (${link.epistemic_status})`)).toEqual([
      'src/invoice.mjs -> src/money.mjs (observed)',
      'src/report.mjs -> src/invoice.mjs (observed)',
    ]);
    expect(chain.links.find((link) => link.kind === 'mechanism')?.epistemic_status).toBe('inferred_mechanism');
    // The change was locally correct: A's own check passed before and after.
    expect(chain.links.find((link) => link.kind === 'observation' && link.check === MONEY_CHECK)).toMatchObject({ before: 'pass', after: 'pass', effect: 'unaffected' });

    // The candidate lesson persisted in (fake) core-api: claim pinned to the recorded episode's chain, retrieval axes, a hypothesis.
    const learned = api.lessons.find((lesson) => lesson.applicability['consequence_chain']) as LessonRecord;
    expect(learned).toMatchObject({
      status: 'candidate', evidence_level: 'hypothesis', source_episode_id: firstRecord?.id,
      recommendation: { action: 'require', subject: `running "${REPORT_CHECK}" when changing src/money.mjs` },
    });
    expect(learned.applicability).toMatchObject({
      components: ['src/money.mjs', 'src/invoice.mjs', 'src/report.mjs'], symbols: ['formatAmount'],
      consequence_chain: { chain_ref: `${firstRecord?.id}#CC-1`, action_components: ['src/money.mjs'], affected_components: ['src/report.mjs'], via_components: ['src/invoice.mjs'], epistemic_status: 'experimentally_supported' },
    });

    // TEST FIXTURE ONLY: a person's held-out evaluation and verification. The worker never verifies.
    api.fixtureVerifyLesson(learned.id);

    // ------------------------------------------------------------ Run 2: a later Work Order touching the same component
    api.addWorkOrder({
      key: 'WO-2', title: 'Show negative amounts with a minus sign in formatAmount', description: 'Refunds print as "$-5.00"; formatAmount must print "-$5.00".',
      requirements: [{ id: 'REQ-1', statement: 'formatAmount prints negative amounts with a leading minus sign.' }],
      acceptance_criteria: [{ id: 'AC-1', statement: 'formatAmount(-500) returns "-$5.00".' }],
    });
    const second = await run('WO-2');
    expect(api.problems).toEqual([]);
    expect(second.prepared.memory.mode).toBe('consequence_aware');
    const packet = api.runs.get(second.input.engineerRunId)?.context_packet as ContextPacket;
    const servedDocument = api.lessonHistory.get(learned.id)?.versions[0]?.document;
    expect(packet.experience_decision.selected_refs).toEqual([{ kind: 'lesson', id: learned.id, version: 1, digest: learned.digest, disclosure_level: 'insight' }]);
    expect(packet.experience_decision.selected_refs[0]?.digest).toBe(digestOf(servedDocument));
    // Every model input received exactly the served version document (data_only evidence).
    expect(second.invocations.map((i) => i.kind).sort()).toEqual(['business_analyst', 'engineer_session', 'impact_prediction', 'solution_architect']);
    for (const invocation of second.invocations) {
      const [item] = evidenceItems(invocation);
      expect(item).toMatchObject({ ref: `lesson:${learned.id}@1`, digest: learned.digest });
      expect(item?.content).toEqual(servedDocument);
    }

    // Applied-lesson attribution: the engineer run pinned the version; the episode records it; the outcome names it.
    const engineerMetadata = (api.runs.get(second.input.engineerRunId)?.completions[0] as { execution_metadata: ExecutionMetadata }).execution_metadata;
    const pin = { kind: 'lesson', id: learned.id, version: 1, digest: learned.digest, disclosure_level: 'insight' };
    expect(engineerMetadata.harness.experience_refs).toEqual([pin]);
    const secondEpisode = api.episodes[1]?.payload as ExperienceEpisode;
    expect(secondEpisode.applied_experience?.[0]?.refs).toEqual([pin]);
    expect(second.result).toMatchObject({ verdict: 'accepted', regressionsDetected: 0 });
    const reportObservation = secondEpisode.consequence_chains?.[0]?.links.find((link) => link.kind === 'observation' && link.check === REPORT_CHECK);
    expect(reportObservation).toMatchObject({ before: 'pass', after: 'pass', effect: 'unaffected' });
    expect(second.result.lessonOutcomes).toEqual([
      expect.objectContaining({
        lessonId: learned.id, pinnedVersion: 1, pinnedDigest: learned.digest, status: 'recorded', regressed: false,
        attribution: {
          lesson_version: 1, lesson_digest: learned.digest, disclosure_level: 'insight',
          context_packet: engineerMetadata.harness.context_supply?.context_packet, supplied_digest: engineerMetadata.harness.context_supply?.supplied_digest,
          episode_digest: api.episodes[1]?.digest, outcome_status: 'accepted',
          consequence: {
            touched_action_components: ['src/money.mjs'], touched_downstream_components: ['src/report.mjs'], same_dependency_touched: true,
            downstream_checks: [{ check: REPORT_CHECK, observed: 'unaffected' }], downstream_failure_avoided: true,
          },
          association: 'helped', basis: ['downstream_failure_avoided'], causal: false,
        },
      }),
    ]);

    // ------------------------------------------------------------ Run 3: the same scripted engineer without experience
    api.addWorkOrder({ key: 'WO-3', title: 'Show negative amounts with a minus sign in formatAmount', description: 'Same task, skip_experience.' });
    const third = await run('WO-3', { skipExperience: true });
    expect(api.problems).toEqual([]);
    expect(third.prepared.memory.mode).toBe('none');
    expect(third.invocations.every((invocation) => !invocation.prompt.includes(learned.id))).toBe(true);
    expect(third.result).toMatchObject({ verdict: 'rejected', regressionsDetected: 1, lessonOutcomes: [] });
    const thirdChain = (api.episodes[2]?.payload as ExperienceEpisode).consequence_chains?.[0];
    expect(thirdChain?.links.find((link) => link.kind === 'effect' && link.to === 'src/report.mjs')?.effect).toBe('regressed');
  }, 120_000);
});
