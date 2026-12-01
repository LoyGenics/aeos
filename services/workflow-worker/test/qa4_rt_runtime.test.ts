import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { unansweredQuestions } from '@aeos/execution';
import { createActivities } from '../src/activities.ts';
import { CoreApiClient, type FetchFn } from '../src/coreApi.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput, SUPERVISED_HOST_ISOLATION } from './helpers.ts';

/**
 * QA4-RT (independent AI code review of the v1.0 release candidate, not a human review):
 * runtime defects demonstrated through the worker activities with the fake core-api and a
 * fake Claude CLI. No real model or provider call is made.
 *
 * The fake CLI is the helpers.ts script with one scripted output changed, so everything
 * else (planning, prediction, session) behaves exactly as in the existing suites.
 */

const HELPERS_SOURCE = readFileSync(new URL('./helpers.ts', import.meta.url), 'utf8');
const FAKE_CLAUDE_SOURCE = (() => {
  const start = HELPERS_SOURCE.indexOf('const FAKE_CLAUDE = String.raw`');
  const end = HELPERS_SOURCE.indexOf('\n`;\n', start);
  if (start < 0 || end < 0) throw new Error('helpers.ts FAKE_CLAUDE not found');
  return HELPERS_SOURCE.slice(start + 'const FAKE_CLAUDE = String.raw`'.length, end + 1);
})();

function scripted(from: string, to: string): string {
  if (!FAKE_CLAUDE_SOURCE.includes(from)) throw new Error(`fake CLI script has no "${from}"`);
  return FAKE_CLAUDE_SOURCE.replace(from, to);
}

describe('QA4-RT worker runtime', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  function activitiesFor(api: ReturnType<typeof fakeCoreApi>, spawnFn: ReturnType<typeof fakeClaude>['spawnFn'], fetchFn: FetchFn = api.fetchFn) {
    return createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST_ISOLATION,
      spawnFn,
    });
  }

  /**
   * QA4-RT-1 end to end: the Solution Architect's plan (model output, steerable by prompt
   * injection in requester text, repository content or experience) names `.env/x`; the worker
   * builds the engineer code context from it and AEOS itself places the committed `.env`
   * content in the engineer session prompt, past the secret-like refusal.
   */
  it('QA4-RT-1 keeps a committed .env out of the engineer prompt when the plan names a path below it', async () => {
    const repo = createRepo();
    const password = ['db', 'Pass', 'Word', '4711', 'xyz'].join('');
    writeFileSync(join(repo.dir, '.env'), `DB_PASS=${password}\n`);
    execFileSync('git', ['add', '.env'], { cwd: repo.dir, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'env'], { cwd: repo.dir, stdio: 'pipe' });
    const claude = fakeClaude(
      'success',
      scripted(
        "summary: 'Replace subtraction with addition in src/math.mjs.',\n      targets: [{ kind: 'file', ref: 'src/math.mjs' }],",
        "summary: 'Replace subtraction with addition in src/math.mjs.',\n      targets: [{ kind: 'file', ref: 'src/math.mjs' }, { kind: 'file', ref: '.env/x' }],",
      ),
    );
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi();
    const activities = activitiesFor(api, claude.spawnFn);
    const env = new MockActivityEnvironment();
    const input = startInput(repo.dir);

    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    if (outcome.kind !== 'completed') return;
    const session = claude.takeInvocations().find((i) => i.kind === 'engineer_session');
    expect(session?.prompt).toContain('<<<AEOS CODE CONTEXT');
    expect(session?.prompt, 'the committed .env value reached the engineer prompt').not.toContain(password);
    expect(outcome.engineer.metadata.harness.code_context?.slices.map((s) => s.path)).not.toContain('.env/x');
  });

  /**
   * QA4-RT-2. The worker stops the slice for an open question whose answer is empty after
   * JavaScript `trim()` (`unansweredQuestions`), but core-api records only questions whose
   * answer is empty after Ruby `strip` (`WorkManagement::Clarifications.questions_from`:
   * `entry["answer"].to_s.strip.empty?`). Ruby's `strip` removes ASCII whitespace and NUL
   * only, JavaScript's `trim` every Unicode space. An analyst answer of U+00A0 (or U+3000)
   * therefore stops the slice as "blocking, unanswered" while core-api records no question;
   * the `block` transition with `clarification_required` is then refused (no open blocking
   * question backs it) and `recordClarificationStop` has no fail-closed path for that refusal:
   * the activity fails and the Work Order stays `running`, with the engineer and QA runs
   * cancelled. (The reverse also holds: an answer of U+0000 is "answered" for the worker but an
   * open blocking question for core-api, which then refuses `ready`.)
   */
  it('QA4-RT-2 uses the same "unanswered" rule as core-api and never leaves the Work Order running', async () => {
    const repo = createRepo();
    const claude = fakeClaude(
      'clarify',
      scripted(
        `: [{ question: 'Should add() also accept numeric strings such as "2"?', blocking: true, answer: null }, nonBlocking];`,
        `: [{ question: 'Should add() also accept numeric strings such as "2"?', blocking: true, answer: '\\u00a0' }, nonBlocking];`,
      ),
    );
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi();

    // core-api's own rule, evaluated by Ruby on the exact posted analysis (services/core-api/app/models/work_management/clarifications.rb).
    // Mirrors WorkManagement::Clarifications.questions_from (VISIBLE_ANSWER), evaluated by Ruby itself.
    const coreApiRecords = (openQuestions: Array<{ question: string; answer?: string | null }>): Set<string> => {
      const mask = JSON.parse(
        execFileSync('ruby', ['-rjson', '-e', 'doc = JSON.parse(STDIN.read); puts JSON.generate(doc.map { |e| !e["answer"].to_s.match?(/[^\\p{Z}\\p{Cc}\\p{Cf}\\s]/) })'], {
          input: JSON.stringify(openQuestions),
          encoding: 'utf8',
        }),
      ) as boolean[];
      return new Set(openQuestions.filter((_, index) => mask[index]).map((q) => q.question.trim()));
    };
    // The fake core-api mirrors record_questions! with JavaScript trim(); keep only the rows core-api's Ruby rule records.
    const fetchFn: FetchFn = async (url, init) => {
      const response = await api.fetchFn(url, init);
      if ((init.method ?? 'GET') === 'POST' && /\/work_orders\/[^/]+\/clarifications$/.test(new URL(url).pathname)) {
        const body = JSON.parse(String(init.body)) as { requirements_analysis: { open_questions: Array<{ question: string; answer?: string | null }> } };
        const recorded = coreApiRecords(body.requirements_analysis.open_questions);
        for (let i = api.clarificationRows.length - 1; i >= 0; i -= 1) {
          if (!recorded.has((api.clarificationRows[i] as { question: string }).question)) api.clarificationRows.splice(i, 1);
        }
      }
      return response;
    };
    const activities = activitiesFor(api, claude.spawnFn, fetchFn);
    const env = new MockActivityEnvironment();
    const input = startInput(repo.dir);

    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('clarification_required');
    if (outcome.kind !== 'clarification_required') return;

    // Parity: every question the worker stopped for is one core-api records as open and blocking.
    const stoppedFor = unansweredQuestions(outcome.analyst.requirementsAnalysis).filter((q) => q.blocking).map((q) => q.question);
    const recordedByCoreApi = coreApiRecords(outcome.analyst.requirementsAnalysis.open_questions);
    expect.soft(stoppedFor.filter((q) => !recordedByCoreApi.has(q)), 'the worker stopped for questions core-api never records').toEqual([]);

    // Consequence: the Work Order must end blocked (or failed closed), never stuck in running.
    const recorded = await env.run(activities.recordSliceOutcome, prepared, outcome).catch((error: unknown) => error);
    expect(api.workOrder.state, `recordSliceOutcome ended with ${recorded instanceof Error ? recorded.message : 'a result'}`).not.toBe('running');
  });
});
