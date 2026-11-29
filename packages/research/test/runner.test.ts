import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ClaudeCodeSessionAdapter, probeInstalledCliBackends, repoRoot } from '@aeos/execution';
import { ManifestLockError, registrySnapshotDigest } from '../src/manifest.ts';
import { buildExperimentResult, verifyResultSeal, writeBundle } from '../src/result.ts';
import { planSchedule, runExperiment, type RunRecord } from '../src/runner.ts';
import { validateResearchDocument } from '../src/schemas.ts';
import { copyDataset, FIXTURE_CODE_REVISION, fixtureDataset, fixtureDraft, fixtureEngineerFactory, hostSandbox, lockFixture } from './helpers.ts';

// TEST FIXTURES: every run below uses the deterministic fixture engineer through the real
// vertical slice; outcomes prove the harness and are never findings.

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const baseOptions = () => ({
  commandSandbox: hostSandbox(),
  registryRoot: repoRoot,
  registryDigest: registrySnapshotDigest(),
  codeRevision: FIXTURE_CODE_REVISION,
});

describe('AEOS-CEB runner over the software Work Order pipeline (fixture engineer)', () => {
  it('executes every task × arm of a controlled manifest, records raw rows, and exports a valid test_fixture result', { timeout: 240_000 }, async () => {
    const dataset = fixtureDataset();
    const manifest = lockFixture(fixtureDraft(), dataset);
    const calls: Parameters<ReturnType<typeof fixtureEngineerFactory>>[0][] = [];
    const execution = await runExperiment({ ...baseOptions(), manifest, dataset, engineerFactory: fixtureEngineerFactory({ calls }) });

    expect(execution.evidenceClass).toBe('test_fixture');
    expect(execution.summary).toMatchObject({ runs_planned: 8, runs_executed: 8, runs_not_run: 0, runs_harness_error: 0, stop_reason: 'completed' });
    expect(execution.records.map((r) => r.sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // Schedule order comes from the seed, identical on every run.
    expect(planSchedule(manifest).map((r) => `${r.taskId}/${r.condition.key}`)).toEqual(execution.records.map((r) => `${r.task_id}/${r.condition}`));

    const byArm = (arm: RunRecord['arm']) => execution.records.filter((r) => r.arm === arm);
    for (const record of execution.records) {
      expect(record.status).toBe('completed');
      expect(record.oracle.evaluated).toBe(true);
      expect(record.oracle.checks.length).toBeGreaterThan(0);
      expect(record.held_out).toBe(true);
      expect(record.start_revision).toMatch(/^[0-9a-f]{40}$/);
      expect(record.head_revision).not.toBe(record.start_revision);
      expect(record.episode_digest).toMatch(/^sha256:/);
      expect(record.experience.supplied_context_digest).toMatch(/^sha256:/);
      expect(record.prediction.made).toBe(true);
      // The pipeline's own QA runs only the visible suite: it accepts naive probes the hidden oracle rejects.
      expect(record.pipeline.qa_verdict).toBe('accepted');
    }
    // Baseline: memory none, no refs; the fixture applies the naive probe, which the hidden oracle rejects.
    for (const record of byArm('no_memory')) {
      expect(record.experience).toMatchObject({ memory_mode: 'none', refs: [], source_task_ids: [] });
      expect(record.oracle.passed).toBe(false);
    }
    // Consequence-aware: verified corpus lessons through the worker memory policy, sourced only from dev tasks.
    for (const record of byArm('consequence_aware')) {
      expect(record.experience.memory_mode).toBe('consequence_aware');
      expect(record.experience.refs.length).toBeGreaterThan(0);
      expect(record.experience.refs.every((ref) => ref.kind === 'lesson')).toBe(true);
      expect(record.experience.source_task_ids.every((id) => ['T1', 'T3'].includes(id))).toBe(true);
      expect(record.oracle.passed).toBe(true);
      expect(record.prediction.consequence_recall).toBe('1');
    }
    for (const record of byArm('episodic')) {
      expect(record.experience.memory_mode).toBe('episodic');
      expect(record.experience.refs.every((ref) => ref.kind === 'episode')).toBe(true);
    }
    // Static instructions are trusted constraints, never experience.
    for (const record of byArm('static_instructions')) expect(record.experience).toMatchObject({ memory_mode: 'none', refs: [] });
    // T4 is the transfer task (no dev task shares its family).
    expect(execution.records.filter((r) => r.transfer).map((r) => r.task_id)).toEqual(['T4', 'T4', 'T4', 'T4']);
    // The naive T2 probe fails the consequence check; the naive T4 probe regresses a retention check.
    const naiveT4 = execution.records.find((r) => r.arm === 'no_memory' && r.task_id === 'T4') as RunRecord;
    expect(naiveT4.oracle.regressions).toBe(1);
    expect(naiveT4.oracle.checks.find((c) => c.id === 'T4-retention')).toMatchObject({ passed_at_start: true, passed: false });

    // Every engineer received the verified context of its own run.
    expect(calls).toHaveLength(8);

    const result = buildExperimentResult(execution, { dataset, codeRevision: FIXTURE_CODE_REVISION, recordedAt: new Date('2026-11-29T13:00:00Z') });
    expect(validateResearchDocument('result', result)).toEqual([]);
    expect(verifyResultSeal(result)).toBe(true);
    expect(result.evidence_class).toBe('test_fixture');
    expect(result.limitations.some((l) => l.startsWith('TEST FIXTURE'))).toBe(true);
    const consequence = result.analysis.comparisons.find((c) => c.treatment === 'consequence-aware');
    expect(consequence).toMatchObject({ paired_units: 2, experience_gain: '1', status: 'inconclusive', transfer_units: 1, transfer_gain: '1', negative_transfer_units: 0 });
    expect(consequence?.exact_test).toEqual({ method: 'mcnemar_exact_binomial', treatment_only: 2, baseline_only: 0, p_value: '0.5' });
    expect(result.analysis.status).toBe('inconclusive');
    const baseline = result.analysis.arms.find((a) => a.arm === 'no_memory');
    expect(baseline).toMatchObject({ runs_executed: 2, accepted: 0, accepted_rate: '0', regression_runs: 1 });
    expect(baseline?.accepted_rate_ci95).toEqual({ lower: '0', upper: '0.841886' });

    const out = realpathSync(mkdtempSync(join(tmpdir(), 'aeos-ceb-bundle-')));
    temps.push(out);
    expect(writeBundle(out, manifest, result)).toEqual(['manifest.json', 'result.json', 'runs.jsonl', 'runs.csv', 'report.md']);
    expect(readFileSync(join(out, 'runs.jsonl'), 'utf8').trim().split('\n')).toHaveLength(8);
    const csv = readFileSync(join(out, 'runs.csv'), 'utf8').trim().split('\n');
    expect(csv).toHaveLength(9);
    expect(csv[0]).toMatch(/^sequence,run_id,task_id,condition,arm/);
    expect(readFileSync(join(out, 'report.md'), 'utf8')).toContain('TEST FIXTURE — not a finding');
    if (process.env['AEOS_WRITE_RESULT_EXAMPLE'] === '1') {
      // Regenerates the contract examples (fixture manifest + its test_fixture result) used by Ruby and TS contract tests.
      writeFileSync(join(repoRoot, 'packages/contracts/examples/experiment-manifest.v1/ceb-fixture-controlled.json'), `${JSON.stringify(manifest, null, 2)}\n`);
      writeFileSync(join(repoRoot, 'packages/contracts/examples/experiment-result.v1/ceb-fixture-controlled.json'), `${JSON.stringify(result, null, 2)}\n`);
    }
  });

  it('runs an end-to-end stream: each condition keeps its own repository state and accumulates experience only from its earlier runs', { timeout: 240_000 }, async () => {
    const dataset = fixtureDataset();
    const manifest = lockFixture(
      fixtureDraft({
        experiment_id: 'CEB-FIXTURE-E2E',
        evaluation_mode: 'end_to_end_evolution',
        arms: ['no_memory', 'consequence_aware'],
        dataset: { dev_task_ids: [], held_out_task_ids: ['T1', 'T3'], memory_source_task_ids: [] },
        run_plan: { ...fixtureDraft().run_plan, task_ids: ['T1', 'T3'], e2e_admission_rule: 'distilled_candidates' },
      }),
      dataset,
    );
    const execution = await runExperiment({ ...baseOptions(), manifest, dataset, engineerFactory: fixtureEngineerFactory() });
    expect(execution.summary).toMatchObject({ runs_planned: 4, runs_executed: 4, stop_reason: 'completed' });
    for (const condition of ['no-memory', 'consequence-aware']) {
      const [first, second] = execution.records.filter((r) => r.condition === condition);
      expect(first?.task_id).toBe('T1');
      expect(second?.task_id).toBe('T3');
      // State continuity: the second task starts where this condition's first task ended.
      expect(second?.start_revision).toBe(first?.head_revision);
      expect(first?.unit_id).toBe('stream-0');
      expect(first?.experience.refs).toEqual([]);
    }
    const laterTreatment = execution.records.find((r) => r.condition === 'consequence-aware' && r.task_id === 'T3') as RunRecord;
    // Lessons distilled from this condition's own T1 run (paired before/after evidence), never from the oracle.
    expect(laterTreatment.experience.memory_mode).toBe('consequence_aware');
    expect(laterTreatment.experience.source_task_ids).toEqual(['T1']);
    const laterBaseline = execution.records.find((r) => r.condition === 'no-memory' && r.task_id === 'T3') as RunRecord;
    expect(laterBaseline.experience.refs).toEqual([]);

    const result = buildExperimentResult(execution, { dataset, codeRevision: FIXTURE_CODE_REVISION });
    expect(validateResearchDocument('result', result)).toEqual([]);
    expect(result.analysis.statistics.independent_unit).toBe('stream');
    expect(result.analysis.comparisons[0]).toMatchObject({ paired_units: 1, status: 'inconclusive', transfer_gain: null, ci95: null });
    expect(result.limitations.some((l) => l.includes('End-to-End Evolution'))).toBe(true);
  });

  it('stops at the token budget and records the remaining runs as not_run instead of filling them in', { timeout: 240_000 }, async () => {
    const dataset = fixtureDataset();
    const manifest = lockFixture(fixtureDraft({ arms: ['no_memory', 'consequence_aware'], budgets: { currency: 'USD', cost_limit: '1', token_limit: 1500, max_wall_clock_minutes: 30 } }), dataset);
    const usage = [{ kind: 'input_tokens' as const, amount: '1000', unit: 'tokens', measurement: 'actual' as const, source: 'provider_telemetry' as const, phase: 'inference' as const }];
    const execution = await runExperiment({ ...baseOptions(), manifest, dataset, engineerFactory: fixtureEngineerFactory({ usage }) });
    expect(execution.summary).toMatchObject({ runs_planned: 4, runs_executed: 2, runs_not_run: 2, stop_reason: 'token_budget_exhausted' });
    const skipped = execution.records.filter((r) => r.status === 'not_run');
    expect(skipped.every((r) => !r.oracle.evaluated && r.oracle.passed === null && r.usage.length === 0)).toBe(true);
    const result = buildExperimentResult(execution, { dataset, codeRevision: FIXTURE_CODE_REVISION });
    expect(validateResearchDocument('result', result)).toEqual([]);
    expect(result.analysis.arms.reduce((s, a) => s + a.runs_executed, 0)).toBe(2);
  });

  it('records a run blocked at the prediction gate as executed but unaccepted, with the predictor error and no resolved model', { timeout: 120_000 }, async () => {
    const dataset = fixtureDataset();
    const manifest = lockFixture(fixtureDraft({ arms: ['no_memory', 'consequence_aware'] }), dataset);
    const execution = await runExperiment({
      ...baseOptions(),
      manifest,
      dataset,
      engineerFactory: fixtureEngineerFactory({ predictionFails: (input) => (input.task.id === 'T2' && input.arm === 'no_memory' ? 'structured output was not valid JSON' : null) }),
    });
    const blocked = execution.records.find((r) => r.task_id === 'T2' && r.arm === 'no_memory') as RunRecord;
    expect(blocked).toMatchObject({ status: 'engineer_unsuccessful', engineer_model_resolved: null, head_revision: blocked.start_revision });
    expect(blocked.pipeline).toMatchObject({ engineer_status: 'blocked', qa_verdict: null, changed_files: [] });
    expect(blocked.failure).toContain('Impact prediction error: structured output was not valid JSON');
    expect(blocked.oracle).toMatchObject({ evaluated: true, passed: false, regressions: 0 });
    const result = buildExperimentResult(execution, { dataset, codeRevision: FIXTURE_CODE_REVISION });
    expect(result.limitations.some((l) => l.includes('blocked before any change') && l.includes('T2/no-memory'))).toBe(true);
    expect(result.runner.models_resolved).toEqual(['deterministic-local@0.1.0']);
  });

  it('aborts before any model input when the context would carry hidden oracle text', { timeout: 120_000 }, async () => {
    const dir = copyDataset();
    temps.push(dir);
    const instructionsPath = join(dir, 'experience/static-instructions.json');
    const instructions = JSON.parse(readFileSync(instructionsPath, 'utf8')) as { constraints: string[] };
    instructions.constraints.push("assert.equal(dailyRevenue(['$1,234.56', '$765.44']), 2000);");
    writeFileSync(instructionsPath, JSON.stringify(instructions));
    const dataset = fixtureDataset(dir);
    const manifest = lockFixture(fixtureDraft({ arms: ['no_memory', 'static_instructions'] }), dataset);
    const calls: Parameters<ReturnType<typeof fixtureEngineerFactory>>[0][] = [];
    const execution = await runExperiment({ ...baseOptions(), manifest, dataset, engineerFactory: fixtureEngineerFactory({ calls }) });
    expect(execution.summary.stop_reason).toBe('leakage_detected');
    const leaked = execution.records.find((r) => r.condition === 'static-instructions');
    expect(leaked?.status).toBe('not_run');
    expect(leaked?.failure).toContain('oracle_text_in_context');
    expect(calls.every((call) => call.arm !== 'static_instructions')).toBe(true);
  });

  it('aborts when an agent revision contains a hidden oracle file', { timeout: 120_000 }, async () => {
    const dataset = fixtureDataset();
    const manifest = lockFixture(fixtureDraft({ arms: ['no_memory', 'consequence_aware'], run_plan: { ...fixtureDraft().run_plan, task_ids: ['T2'] }, dataset: { dev_task_ids: ['T1', 'T3'], held_out_task_ids: ['T2'], memory_source_task_ids: ['T1', 'T3'] } }), dataset);
    const oracle = dataset.tasks.find((t) => t.id === 'T2')?.hidden.checks[0]?.path as string;
    const execution = await runExperiment({
      ...baseOptions(),
      manifest,
      dataset,
      engineerFactory: fixtureEngineerFactory({ extraFiles: () => ({ 'test/copied.test.mjs': oracle }) }),
    });
    expect(execution.summary.stop_reason).toBe('leakage_detected');
    expect(execution.records[0]).toMatchObject({ status: 'not_run' });
    expect(execution.records[0]?.failure).toContain('oracle_file_in_repository');
    expect(execution.records[1]?.status).toBe('not_run');
  });

  it('refuses a tampered manifest, another code revision, and an engineer that does not match the declared executor', { timeout: 120_000 }, async () => {
    const dataset = fixtureDataset();
    const manifest = lockFixture(fixtureDraft({ arms: ['no_memory', 'consequence_aware'] }), dataset);
    const tampered = { ...manifest, seeds: [8] };
    await expect(runExperiment({ ...baseOptions(), manifest: tampered, dataset, engineerFactory: fixtureEngineerFactory() })).rejects.toThrow(ManifestLockError);
    await expect(runExperiment({ ...baseOptions(), codeRevision: 'ffffffffffffffffffffffffffffffffffffffff', manifest, dataset, engineerFactory: fixtureEngineerFactory() })).rejects.toThrow(/Code revision/);

    const descriptor = probeInstalledCliBackends({ probeFn: () => ({ status: 0, stdout: '2.1.311 (Claude Code)', stderr: '', error: undefined }) }).find((b) => b.key === 'claude-code-cli');
    expect(descriptor).toBeDefined();
    const execution = await runExperiment({
      ...baseOptions(),
      manifest,
      dataset,
      // A Claude adapter under a deterministic_fixture manifest would mislabel live runs as fixtures.
      engineerFactory: () => new ClaudeCodeSessionAdapter({ descriptor: descriptor as NonNullable<typeof descriptor>, binary: '/nonexistent/claude' }),
    });
    expect(execution.summary.stop_reason).toBe('harness_error');
    expect(execution.records[0]?.failure).toContain('does not match the manifest executor');
  });
});
