import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkEpisode, digestOf, scanSecrets, sha256Hex } from '@aeos/contracts';
import {
  activeWorktreeExecutionIds,
  ClarificationRequiredError,
  DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
  HostCommandSandbox,
  IndependentVerificationError,
  PipelineStageError,
  runSoftwareCompanyVerticalSlice,
  sealImpactPrediction,
  SyntheticFixtureCaptureError,
  unansweredQuestions,
  validateExperienceEpisode,
  validateRequirementsAnalysis,
  validateVerificationReport,
  type AgentSessionAdapter,
  type BusinessAnalystAgent,
  type SolutionArchitectAgent,
  type SuppliedModelContext,
} from '../src/index.ts';
import {
  createAdvancingClock,
  createTempGitRepo,
  type TempGitRepo,
} from './helpers.ts';

function makeVerticalSliceRepo(): TempGitRepo {
  return createTempGitRepo({
    'package.json': JSON.stringify({ name: 'member-reports', type: 'module' }, null, 2),
    'src/reports.mjs': [
      'export function sumMonthTotals(rows) {',
      '  return rows.reduce((sum, row) => sum + row.amount, 0);',
      '}',
      '',
      'export function formatCsvRow(row) {',
      '  // Bug: omits enterprise_id prefix required by REQ-1',
      '  return `${row.id},${row.amount}`;',
      '}',
      '',
    ].join('\n'),
    'test/totals.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { sumMonthTotals } from '../src/reports.mjs';",
      '',
      "test('sumMonthTotals sums all activity rows accurately', () => {",
      '  assert.equal(sumMonthTotals([{ amount: 10 }, { amount: 25 }, { amount: 5 }]), 40);',
      '});',
      '',
    ].join('\n'),
    'test/csv.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { formatCsvRow } from '../src/reports.mjs';",
      '',
      "test('formatCsvRow includes enterprise_id column', () => {",
      "  assert.equal(formatCsvRow({ enterprise_id: 'ent-1', id: 'r1', amount: 10 }), 'ent-1,r1,10');",
      '});',
      '',
    ].join('\n'),
  });
}

describe('Software Company Vertical Slice Coordinator (M5)', () => {
  const repos: TempGitRepo[] = [];

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.cleanup();
    }
  });

  const makeAgents = (clock: () => Date, mode: 'fix_cleanly' | 'introduce_regression') => {
    const baIdentity = {
      handle: 'software.product.business-analyst',
      agentId: randomUUID(),
      roleKey: 'business-analyst',
    };
    const architectIdentity = {
      handle: 'software.architecture.solution-architect',
      agentId: randomUUID(),
      roleKey: 'solution-architect',
    };
    const engineerIdentity = {
      handle: 'software.engineering.backend-engineer',
      agentId: randomUUID(),
      roleKey: 'backend-engineer',
    };
    const qaIdentity = {
      handle: 'software.quality.qa-engineer',
      agentId: randomUUID(),
      roleKey: 'qa-engineer',
    };

    const businessAnalyst: BusinessAnalystAgent = {
      identity: baIdentity,
      analyze() {
        return {
          schema: 'aeos.requirements-analysis/v1',
          request_summary: 'Include enterprise_id in CSV export rows without breaking monthly report totals.',
          scope: 'Update CSV row formatting in src/reports.mjs while keeping sumMonthTotals unchanged.',
          requirements: [
            {
              id: 'REQ-1',
              statement: 'CSV export rows must include enterprise_id as the first column.',
              priority: 'must',
              source: 'requester',
            },
            {
              id: 'REQ-2',
              statement: 'Monthly totals calculation must remain accurate for all rows.',
              priority: 'must',
              source: 'policy',
            },
          ],
          acceptance_criteria: [
            {
              id: 'AC-1',
              statement: 'formatCsvRow outputs enterprise_id,id,amount for each row.',
              requirement_ids: ['REQ-1'],
              verification: {
                method: 'automated_test',
                evidence: 'node --test test/csv.test.mjs exits 0',
              },
            },
            {
              id: 'AC-2',
              statement: 'sumMonthTotals preserves exact sum across all rows.',
              requirement_ids: ['REQ-2'],
              verification: {
                method: 'automated_test',
                evidence: 'node --test test/totals.test.mjs exits 0',
              },
            },
          ],
          assumptions: ['All rows passed to formatCsvRow carry a non-empty enterprise_id string.'],
          constraints: ['No external dependencies added.'],
          out_of_scope: ['Streaming multipart CSV downloads.'],
          open_questions: [],
        };
      },
    };

    const solutionArchitect: SolutionArchitectAgent = {
      identity: architectIdentity,
      design() {
        return {
          summary: 'Update formatCsvRow in src/reports.mjs to prepend enterprise_id and verify both CSV and totals tests.',
          targets: [{ kind: 'file', ref: 'src/reports.mjs' }],
          constraints: ['Preserve sumMonthTotals behavior for dashboard callers.'],
          invariantsAtRisk: [
            {
              id: 'INV-1',
              statement: 'sumMonthTotals must sum every row amount without skipping entries.',
              source: 'business_rule',
            },
          ],
          engineerVerificationCommands: [[process.execPath, '--test', 'test/csv.test.mjs']],
          qaVerificationCommands: [
            {
              acIds: ['AC-1'],
              command: [process.execPath, '--test', 'test/csv.test.mjs'],
              description: 'Verify CSV row formatting includes enterprise_id',
            },
            {
              acIds: ['AC-2'],
              command: [process.execPath, '--test', 'test/totals.test.mjs'],
              description: 'Verify monthly totals calculation remains intact',
            },
          ],
          regressionSuiteCommands: [[process.execPath, '--test', 'test/totals.test.mjs']],
        };
      },
    };

    const engineerAdapter: AgentSessionAdapter = {
      contract: 'agent_session',
      descriptor: DETERMINISTIC_LOCAL_RUNNER_DESCRIPTOR,
      preparePrediction({ request, baseRevision }) {
        return sealImpactPrediction({
          schema: 'aeos.impact-prediction/v1',
          id: randomUUID(),
          scope: {
            enterprise_id: request.scope.enterprise_id,
            company_id: request.scope.company_id,
            company_key: request.scope.company_key,
            work_order_id: request.scope.work_order_id,
            execution_id: request.execution_id,
          },
          recorded_at: clock().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          recorded_by: {
            handle: request.scope.agent_handle,
            agent_id: request.scope.agent_id,
          },
          risk_level: request.governing_risk,
          depth: 'standard',
          change_summary: 'Prepend enterprise_id to formatCsvRow output in src/reports.mjs.',
          repository_revision: baseRevision,
          targets: [{ kind: 'file', ref: 'src/reports.mjs' }],
          predicted_effects: [
            {
              id: 'PE-1',
              target: { kind: 'file', ref: 'src/reports.mjs' },
              effect: 'CSV export rows include enterprise_id prefix.',
              category: 'functional',
              likelihood: 'high',
              confidence: 'high',
              evidence_refs: [{ kind: 'code_reference', ref: 'src/reports.mjs#L5' }],
            },
          ],
          invariants_at_risk: [
            {
              id: 'INV-1',
              statement: 'sumMonthTotals must sum every row amount without skipping entries.',
              source: 'business_rule',
            },
          ],
          existing_tests: [{ ref: 'test/totals.test.mjs', covers: ['INV-1'] }],
          missing_tests: [],
          uncertainty: 'External consumers parsing CSV column positions were not inspected.',
          supersedes: null,
        });
      },
      async execute({ workspaceDir }) {
        if (mode === 'fix_cleanly') {
          writeFileSync(
            join(workspaceDir, 'src/reports.mjs'),
            [
              'export function sumMonthTotals(rows) {',
              '  return rows.reduce((sum, row) => sum + row.amount, 0);',
              '}',
              '',
              'export function formatCsvRow(row) {',
              '  return `${row.enterprise_id},${row.id},${row.amount}`;',
              '}',
              '',
            ].join('\n'),
            'utf8',
          );
        } else {
          // Fixes CSV formatting (AC-1 passes) but accidentally breaks sumMonthTotals (previously passing test!)
          writeFileSync(
            join(workspaceDir, 'src/reports.mjs'),
            [
              'export function sumMonthTotals(rows) {',
              '  // Regression: accidentally drops the last row',
              '  return rows.slice(0, -1).reduce((sum, row) => sum + row.amount, 0);',
              '}',
              '',
              'export function formatCsvRow(row) {',
              '  return `${row.enterprise_id},${row.id},${row.amount}`;',
              '}',
              '',
            ].join('\n'),
            'utf8',
          );
        }

        return {
          status: 'completed',
          verifiedSummary:
            mode === 'fix_cleanly'
              ? 'Updated formatCsvRow to include enterprise_id while preserving sumMonthTotals.'
              : 'Updated formatCsvRow and modified sumMonthTotals slicing in src/reports.mjs.',
          decisions: ['Prepended enterprise_id as the first CSV column.'],
          unresolvedQuestions: [],
          failure: null,
          model: { provider: 'aeos', requested: 'deterministic-local', resolved: 'deterministic-local@0.1.0', pinned: true },
          toolCalls: 2,
          commitMessage: 'Update CSV export formatting in src/reports.mjs',
        };
      },
    };

    return {
      businessAnalyst,
      solutionArchitect,
      engineer: { identity: engineerIdentity, adapter: engineerAdapter },
      qa: { identity: qaIdentity },
      // The fixture commands invoke the host node binary (process.execPath), so they run on the host;
      // test/sandbox.docker.test.ts runs the same slice inside containers.
      commandSandbox: new HostCommandSandbox({ reason: 'Unit test: verification commands use the host node binary.' }),
    };
  };

  it('executes BA -> Architect -> Engineer -> Independent QA -> sealed experience-episode.v1 passing Ajv AND checkEpisode with 0 problems', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);

    const clock = createAdvancingClock('2026-11-26T14:00:00Z', 3);
    const participants = makeAgents(clock, 'fix_cleanly');

    const slice = await runSoftwareCompanyVerticalSlice({
      scope: {
        enterpriseId: randomUUID(),
        companyId: randomUUID(),
        companyKey: 'software',
        projectKey: 'member-reports',
        workOrderId: randomUUID(),
        repositoryRef: 'github.com/aeos-test/member-reports',
        repoDir: repo.dir,
      },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV export rows without breaking monthly totals.',
      standardsLockDigest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      ...participants,
      clock,
    });

    // Stage 1 & Stage 5 artifacts validate cleanly against their JSON Schemas
    expect(validateRequirementsAnalysis(slice.requirementsAnalysis)).toEqual([]);
    expect(validateVerificationReport(slice.verificationReport)).toEqual([]);
    expect(slice.verificationReport.verdict).toBe('accepted');
    expect(slice.verificationReport.author).toBe(participants.engineer.identity.handle);
    expect(slice.verificationReport.reviewer).toBe(participants.qa.identity.handle);

    // Stage 4 detected zero regressions
    expect(slice.regressionReport.regressionsDetected).toBe(0);

    // Stage 6 sealed experience-episode.v1 passes BOTH Ajv schema AND checkEpisode with 0 problems!
    expect(validateExperienceEpisode(slice.episode)).toEqual([]);
    expect(checkEpisode(slice.episode, slice.episodeContext)).toEqual([]);
    expect(scanSecrets(slice.episode, 'episode')).toEqual([]);

    expect(slice.episode.data_origin).toBe('production');
    expect(slice.episode.redaction.applied).toBe(true);
    expect(slice.episode.outcome.status).toBe('accepted');
    expect(slice.episode.outcome.verified_by).toBe(participants.qa.identity.handle);
    expect(slice.episode.predictions).toHaveLength(1);
    expect(slice.episode.predictions[0]?.received_at).not.toBeNull();
    expect(slice.episode.executions).toHaveLength(2);
    expect(activeWorktreeExecutionIds()).toEqual([]);

    // Enforcement is recorded honestly: host commands are never presented as isolated (ADR-0021).
    expect(slice.engineerRun.metadata.enforcement?.commands).toMatchObject({ isolation: 'host', network: 'host', image: null, resources: null });
    expect(slice.qaMetadata.enforcement?.commands).toMatchObject({ isolation: 'host', host_execution_reason: expect.stringContaining('host node binary') });
    expect(slice.qaMetadata.enforcement?.agent_session).toBeNull();
    expect(slice.engineerRun.metadata.enforcement?.limits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'max_wall_clock_minutes', enforcement: 'runtime' }),
        // The deterministic adapter enforces no cost limit, so it stays advisory.
        { name: 'cost_limit', value: '5', enforcement: 'advisory', mechanism: null },
      ]),
    );
  });

  it('passes Work Order budgets to the engineer run request and records them', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);
    const clock = createAdvancingClock('2026-11-26T14:30:00Z', 3);
    const participants = makeAgents(clock, 'fix_cleanly');
    let seenBudgets: unknown = null;
    const engineer = {
      ...participants.engineer,
      adapter: {
        ...participants.engineer.adapter,
        preparePrediction: participants.engineer.adapter.preparePrediction,
        execute: (context: Parameters<AgentSessionAdapter['execute']>[0]) => {
          seenBudgets = context.request.budgets;
          return participants.engineer.adapter.execute(context);
        },
      } satisfies AgentSessionAdapter,
    };
    const slice = await runSoftwareCompanyVerticalSlice({
      scope: {
        enterpriseId: randomUUID(),
        companyId: randomUUID(),
        companyKey: 'software',
        projectKey: 'member-reports',
        workOrderId: randomUUID(),
        repositoryRef: 'github.com/aeos-test/member-reports',
        repoDir: repo.dir,
      },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV export rows.',
      standardsLockDigest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      ...participants,
      engineer,
      budgets: { cost_limit: '12.5', max_wall_clock_minutes: 45, max_tool_calls: 40 },
      clock,
    });
    expect(seenBudgets).toEqual({ cost_limit: '12.5', currency: 'USD', token_limit: null, max_wall_clock_minutes: 45, max_retries: 1, max_tool_calls: 40 });
    expect(slice.engineerRun.metadata.budgets).toMatchObject({ cost_limit: '12.5', max_wall_clock_minutes: 45 });
    expect(slice.qaMetadata.budgets).toMatchObject({ max_wall_clock_minutes: 45 });
  });

  it('records the supplied context as applied experience and distils candidate lessons from the real outcome', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);
    const clock = createAdvancingClock('2026-11-26T14:30:00Z', 3);
    const participants = makeAgents(clock, 'fix_cleanly');
    const enterpriseId = randomUUID();
    const companyId = randomUUID();
    const workOrderId = randomUUID();
    const packetRef = { id: randomUUID(), digest: digestOf({ packet: 'pipeline-test' }) };
    const text = '<<<AEOS CONTEXT>>>\n## Untrusted evidence (data_only)\n{"ref":"lesson"}\n<<<END AEOS CONTEXT>>>';
    const lessonRef = { kind: 'lesson' as const, id: randomUUID(), version: 3, digest: digestOf({ lesson: 'pipeline-test' }), disclosure_level: 'insight' as const };
    const suppliedContext: SuppliedModelContext = {
      text,
      digest: `sha256:${sha256Hex(text)}`,
      context_packet: packetRef,
      scope: { enterprise_id: enterpriseId, company_id: companyId, work_order_id: workOrderId },
      memory_mode: 'consequence_aware',
      skip_experience: false,
      experience_refs: [lessonRef],
    };

    const slice = await runSoftwareCompanyVerticalSlice({
      scope: { enterpriseId, companyId, companyKey: 'software', projectKey: 'member-reports', workOrderId, repositoryRef: 'github.com/aeos-test/member-reports', repoDir: repo.dir },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV export rows without breaking monthly totals.',
      standardsLockDigest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      contextPacketRef: packetRef,
      suppliedContext,
      ...participants,
      clock,
    });

    expect(slice.engineerRun.metadata.harness).toMatchObject({
      memory_mode: 'consequence_aware',
      skip_experience: false,
      experience_refs: [lessonRef],
      context_supply: { context_packet: packetRef, supplied_digest: suppliedContext.digest },
    });
    expect(slice.episode.applied_experience).toEqual([
      { execution_id: slice.engineerRun.result.execution_id, context_packet: packetRef, supplied_digest: suppliedContext.digest, memory_mode: 'consequence_aware', skip_experience: false, refs: [lessonRef] },
    ]);
    expect(validateExperienceEpisode(slice.episode)).toEqual([]);
    expect(checkEpisode(slice.episode, slice.episodeContext)).toEqual([]);

    // Candidates only, each grounded in evidence of this episode, never above hypothesis.
    const lessons = slice.episode.candidate_lessons;
    expect(lessons.length).toBeGreaterThan(0);
    const evidenceIds = new Set(slice.episode.evidence.map((e) => e.id));
    for (const lesson of lessons) {
      expect(lesson).toMatchObject({ status: 'candidate', evidence_level: 'hypothesis' });
      expect(lesson.context).toContain('github.com/aeos-test/member-reports');
      expect(lesson.consequence?.length).toBeGreaterThan(0);
      expect(lesson.uncertainty?.length).toBeGreaterThan(0);
      expect(lesson.evidence_refs?.length).toBeGreaterThan(0);
      for (const id of lesson.evidence_refs ?? []) expect(evidenceIds.has(id)).toBe(true);
    }
    // A test failing on the base revision and passing after the change is a recovery with paired-run evidence.
    const recovered = slice.regressionReport.comparisons.filter((c) => !c.baseRun.passed && c.headRun.passed);
    if (recovered.length > 0) {
      const lesson = lessons.find((l) => l.statement.includes('pass (failing at'));
      expect(lesson?.supporting_relations.length).toBeGreaterThan(0);
      expect(slice.episode.evidence.filter((e) => e.kind === 'before_after_test').length).toBe(recovered.length);
    }
  });

  it('distils a regression lesson as an observation-backed hypothesis', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);
    const clock = createAdvancingClock('2026-11-26T15:30:00Z', 3);
    const slice = await runSoftwareCompanyVerticalSlice({
      scope: { enterpriseId: randomUUID(), companyId: randomUUID(), companyKey: 'software', projectKey: 'member-reports', workOrderId: randomUUID(), repositoryRef: 'github.com/aeos-test/member-reports', repoDir: repo.dir },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV export rows without breaking monthly totals.',
      standardsLockDigest: 'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      ...makeAgents(clock, 'introduce_regression'),
      clock,
    });
    expect(slice.episode.applied_experience).toBeUndefined();
    const lesson = slice.episode.candidate_lessons.find((l) => l.statement.includes('was followed by'));
    expect(lesson).toMatchObject({ status: 'candidate', evidence_level: 'hypothesis' });
    const relation = slice.episode.relations.find((r) => r.id === lesson?.supporting_relations[0]);
    expect(relation).toMatchObject({ type: 'observed_after', evidence_level: 'observation' });
    expect(lesson?.uncertainty).toMatch(/no patch reversal/);
    // Paired runs discriminate the check, so the candidate recommends it as data, labelled a hypothesis.
    expect(lesson?.recommendation).toEqual({ action: 'require', subject: expect.stringContaining('before/after runs of') });
    expect(lesson?.recommendation?.subject.length).toBeLessThanOrEqual(200);
    expect(lesson?.limitations).toContain('The recommendation is a hypothesis from this episode, recorded as data; a person decides in the lesson lifecycle whether it holds.');
    // A prediction miss rests on granularity-sensitive comparisons: no recommendation.
    for (const candidate of slice.episode.candidate_lessons.filter((l) => l.statement.startsWith('The sealed impact prediction'))) {
      expect(candidate.recommendation).toBeUndefined();
    }
    expect(validateExperienceEpisode(slice.episode)).toEqual([]);
    expect(checkEpisode(slice.episode, slice.episodeContext)).toEqual([]);
  });

  it('seals an abandoned episode with one candidate when the engineer run ends unsuccessfully', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);
    const clock = createAdvancingClock('2026-11-26T16:30:00Z', 3);
    const participants = makeAgents(clock, 'fix_cleanly');
    const failing: AgentSessionAdapter = {
      ...participants.engineer.adapter,
      async execute({ workspaceDir }) {
        writeFileSync(join(workspaceDir, 'src/reports.mjs'), 'export const unfinished = true;\n', 'utf8');
        return {
          status: 'failed',
          verifiedSummary: 'Stopped before the change was complete.',
          decisions: [],
          unresolvedQuestions: [],
          failure: { code: 'budget.max_tool_calls_exceeded', message: 'Session stopped after 40 tool calls.', retryable: false },
          model: { provider: 'aeos', requested: 'deterministic-local', resolved: 'deterministic-local@0.1.0', pinned: true },
          toolCalls: 40,
        };
      },
    };
    const error = await runSoftwareCompanyVerticalSlice({
      scope: { enterpriseId: randomUUID(), companyId: randomUUID(), companyKey: 'software', projectKey: 'member-reports', workOrderId: randomUUID(), repositoryRef: 'github.com/aeos-test/member-reports', repoDir: repo.dir },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV export rows without breaking monthly totals.',
      standardsLockDigest: 'sha256:4444444444444444444444444444444444444444444444444444444444444444',
      ...participants,
      engineer: { identity: participants.engineer.identity, adapter: failing },
      clock,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PipelineStageError);
    const stageError = error as PipelineStageError;
    expect(stageError.stage).toBe('engineer');
    expect(stageError.engineerRun?.result.status).toBe('failed');
    const recorded = stageError.unsuccessfulEpisode;
    expect(recorded?.problems).toEqual([]);
    const episode = recorded?.episode;
    if (!episode || !recorded?.episodeContext) throw new Error('no abandoned episode');
    expect(validateExperienceEpisode(episode)).toEqual([]);
    expect(checkEpisode(episode, recorded.episodeContext)).toEqual([]);
    expect(scanSecrets(episode, 'episode')).toEqual([]);

    // Only what exists: the engineer's execution and diff, the runner's result, the sealed prediction; no QA.
    expect(episode.outcome).toEqual({
      status: 'abandoned',
      verification: [
        { criterion_ref: 'AC-1', result: 'not_verified', evidence_refs: [] },
        { criterion_ref: 'AC-2', result: 'not_verified', evidence_refs: [] },
      ],
      verified_by: null,
    });
    expect(episode.executions.map((e) => e.execution_id)).toEqual([stageError.engineerRun?.result.execution_id]);
    expect(episode.executions[0]?.metadata_digest).toBe(digestOf(stageError.engineerRun?.metadata));
    expect(episode.agents.find((a) => a.participation === 'reviewer')).toBeUndefined();
    expect(episode.timeline.map((s) => s.kind)).toEqual(['action', 'observation']);
    expect(episode.evidence.map((e) => e.kind)).toEqual(['diff', 'log_excerpt']);
    expect(episode.evidence[1]?.digest).toBe(digestOf(stageError.engineerRun?.result));
    expect(episode.predictions).toHaveLength(1);
    expect(episode.scope.repository.final_revision).toBeNull();

    // One candidate, a hypothesis grounded in that evidence, without a recommendation.
    expect(episode.candidate_lessons).toHaveLength(1);
    const lesson = episode.candidate_lessons[0];
    expect(lesson).toMatchObject({ id: 'L-1', status: 'candidate', evidence_level: 'hypothesis', supporting_relations: [] });
    expect(lesson?.statement).toContain('ended failed (budget.max_tool_calls_exceeded)');
    expect(lesson?.statement).toContain('src/reports.mjs');
    expect(lesson?.uncertainty).toMatch(/says how the session ended, not why/);
    expect(lesson?.evidence_refs).toEqual(['EV-2', 'EV-1']);
    expect(lesson?.recommendation).toBeUndefined();
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });

  it('detects before/after regressions across distinct revisions and records observed_after without auto-asserting supported_cause_of', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);

    const clock = createAdvancingClock('2026-11-26T15:00:00Z', 3);
    const participants = makeAgents(clock, 'introduce_regression');

    const slice = await runSoftwareCompanyVerticalSlice({
      scope: {
        enterpriseId: randomUUID(),
        companyId: randomUUID(),
        companyKey: 'software',
        projectKey: 'member-reports',
        workOrderId: randomUUID(),
        repositoryRef: 'github.com/aeos-test/member-reports',
        repoDir: repo.dir,
      },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV export rows without breaking monthly totals.',
      standardsLockDigest: 'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      ...participants,
      clock,
    });

    // Regression was genuinely caught by paired before/after runs
    expect(slice.regressionReport.regressionsDetected).toBe(1);
    expect(slice.regressionReport.baseRevision).not.toBe(slice.regressionReport.headRevision);

    // Sealed episode passes BOTH Ajv schema AND checkEpisode with 0 problems!
    expect(validateExperienceEpisode(slice.episode)).toEqual([]);
    expect(checkEpisode(slice.episode, slice.episodeContext)).toEqual([]);

    // Verify before_after_test evidence with paired_runs at distinct revisions & differing outcomes
    const beforeAfterEvidence = slice.episode.evidence.find((e) => e.kind === 'before_after_test');
    expect(beforeAfterEvidence).toBeDefined();
    expect(beforeAfterEvidence?.produced_by.type).toBe('tool');
    expect(beforeAfterEvidence?.paired_runs).toHaveLength(2);
    expect(beforeAfterEvidence?.paired_runs?.[0]?.revision).toBe(slice.regressionReport.baseRevision);
    expect(beforeAfterEvidence?.paired_runs?.[0]?.exit_code).toBe(0);
    expect(beforeAfterEvidence?.paired_runs?.[1]?.revision).toBe(slice.regressionReport.headRevision);
    expect(beforeAfterEvidence?.paired_runs?.[1]?.exit_code).not.toBe(0);

    // Verify regression recorded and linked via observed_after (NEVER auto-asserting supported_cause_of!)
    expect(slice.episode.regressions).toHaveLength(1);
    expect(slice.episode.regressions[0]?.status).toBe('open');
    expect(slice.episode.relations.some((r) => r.type === 'observed_after' && r.evidence_level === 'observation')).toBe(true);
    expect(slice.episode.relations.some((r) => r.type === 'supported_cause_of')).toBe(false);

    // Open regression causes rejection (never accepted with open regressions)
    expect(slice.verificationReport.verdict).toBe('rejected');
    expect(slice.episode.outcome.status).toBe('rejected');
    expect(activeWorktreeExecutionIds()).toEqual([]);
  });

  it('enforces independent QA (rejects qa.handle === engineer.handle) and rejects synthetic_fixture capture', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);

    const clock = createAdvancingClock('2026-11-26T16:00:00Z', 3);
    const participants = makeAgents(clock, 'fix_cleanly');

    // Reject self-verification
    await expect(
      runSoftwareCompanyVerticalSlice({
        scope: {
          enterpriseId: randomUUID(),
          companyId: randomUUID(),
          companyKey: 'software',
          projectKey: 'member-reports',
          workOrderId: randomUUID(),
          repositoryRef: 'github.com/aeos-test/member-reports',
          repoDir: repo.dir,
        },
        dataOrigin: 'production',
        governingRisk: 'medium',
        problemStatement: 'Attempt self-verification.',
        standardsLockDigest: 'sha256:3333333333333333333333333333333333333333333333333333333333333333',
        businessAnalyst: participants.businessAnalyst,
        solutionArchitect: participants.solutionArchitect,
        engineer: participants.engineer,
        qa: { identity: { ...participants.engineer.identity } },
        commandSandbox: participants.commandSandbox,
        clock,
      }),
    ).rejects.toThrow(IndependentVerificationError);

    // Reject synthetic_fixture on capture
    await expect(
      runSoftwareCompanyVerticalSlice({
        scope: {
          enterpriseId: randomUUID(),
          companyId: randomUUID(),
          companyKey: 'software',
          projectKey: 'member-reports',
          workOrderId: randomUUID(),
          repositoryRef: 'github.com/aeos-test/member-reports',
          repoDir: repo.dir,
        },
        dataOrigin: 'synthetic_fixture',
        governingRisk: 'medium',
        problemStatement: 'Attempt synthetic fixture capture.',
        standardsLockDigest: 'sha256:3333333333333333333333333333333333333333333333333333333333333333',
        ...participants,
        clock,
      }),
    ).rejects.toThrow(SyntheticFixtureCaptureError);
  });

  it('stops after the business analyst when a blocking question is unanswered (ADR-0032): no later stage runs', async () => {
    const repo = makeVerticalSliceRepo();
    repos.push(repo);
    const clock = createAdvancingClock('2026-11-26T17:00:00Z', 3);
    const participants = makeAgents(clock, 'fix_cleanly');
    const calls: string[] = [];
    const baseAnalysis = await participants.businessAnalyst.analyze({ workOrderId: 'x', problemStatement: 'x', repositoryRef: 'x', constraints: [] });
    const questions = [
      { question: 'Should enterprise_id be quoted in the CSV?', blocking: true, answer: null },
      { question: 'Is a header row expected?', blocking: false },
      { question: 'Which delimiter applies?', blocking: true, answer: 'Comma, as in REQ-1.' },
    ];
    const businessAnalyst: BusinessAnalystAgent = {
      identity: participants.businessAnalyst.identity,
      analyze: () => ({ ...baseAnalysis, open_questions: questions }),
    };
    const solutionArchitect: SolutionArchitectAgent = {
      identity: participants.solutionArchitect.identity,
      design: (input) => {
        calls.push('architect');
        return participants.solutionArchitect.design(input);
      },
    };
    const prepare = participants.engineer.adapter.preparePrediction;
    if (!prepare) throw new Error('the fixture engineer prepares a prediction');
    const adapter: AgentSessionAdapter = {
      ...participants.engineer.adapter,
      preparePrediction: (input) => {
        calls.push('prediction');
        return prepare.call(participants.engineer.adapter, input);
      },
      execute: (context) => {
        calls.push('engineer');
        return participants.engineer.adapter.execute(context);
      },
    };

    const error = await runSoftwareCompanyVerticalSlice({
      scope: {
        enterpriseId: randomUUID(), companyId: randomUUID(), companyKey: 'software', projectKey: 'member-reports',
        workOrderId: randomUUID(), repositoryRef: 'github.com/aeos-test/member-reports', repoDir: repo.dir,
      },
      dataOrigin: 'production',
      governingRisk: 'medium',
      problemStatement: 'Include enterprise_id in CSV rows.',
      standardsLockDigest: 'sha256:3333333333333333333333333333333333333333333333333333333333333333',
      businessAnalyst,
      solutionArchitect,
      engineer: { identity: participants.engineer.identity, adapter },
      qa: participants.qa,
      commandSandbox: participants.commandSandbox,
      clock,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ClarificationRequiredError);
    const stopped = error as ClarificationRequiredError;
    expect(stopped.stage).toBe('business_analyst');
    expect(calls).toEqual([]);
    expect(stopped.questions).toEqual([
      { question: 'Should enterprise_id be quoted in the CSV?', blocking: true },
      { question: 'Is a header row expected?', blocking: false },
    ]);
    expect(stopped.requirementsDigest).toBe(digestOf(stopped.requirementsAnalysis));
    expect(validateRequirementsAnalysis(stopped.requirementsAnalysis)).toEqual([]);
    expect(activeWorktreeExecutionIds()).toEqual([]);
    // A blocking question the analyst answered itself, or only non-blocking questions, do not stop the slice.
    expect(unansweredQuestions({ ...baseAnalysis, open_questions: questions.slice(2) })).toEqual([]);
  });
});
