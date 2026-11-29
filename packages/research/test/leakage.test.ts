import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { repoRoot } from '@aeos/execution';
import { corpusPools, prepareArmContext } from '../src/arms.ts';
import { commitFiles, createSandboxRepository, taskById } from '../src/dataset.ts';
import { prepareRunContext } from '../src/execute.ts';
import { checkContextForLeakage, checkControlledExperienceSources, checkRepositoryForLeakage, checkStreamExperienceSources } from '../src/leakage.ts';
import { registrySnapshotDigest, type Arm } from '../src/manifest.ts';
import { FIXTURE_TENANT, fixtureDataset } from './helpers.ts';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe('leakage checks', () => {
  const dataset = fixtureDataset();

  it('passes the rendered context of every held-out task × arm and finds no hidden text in it', { timeout: 120_000 }, () => {
    const pools = corpusPools(dataset, FIXTURE_TENANT, ['T1', 'T3']);
    const repo = createSandboxRepository(dataset, ['T1']);
    temps.push(repo.dir);
    for (const taskId of ['T2', 'T4']) {
      for (const arm of ['no_memory', 'static_instructions', 'episodic', 'consequence_aware'] as Arm[]) {
        const task = taskById(dataset, taskId);
        const armContext = prepareArmContext({ arm, dataset, task, tenant: FIXTURE_TENANT, repositoryRef: dataset.repository.ref, pools });
        const context = prepareRunContext({
          dataset,
          task,
          tenant: FIXTURE_TENANT,
          armContext,
          repoDir: repo.dir,
          workOrderId: randomUUID(),
          executionId: randomUUID(),
          registryRoot: repoRoot,
          registryDigest: registrySnapshotDigest(),
        });
        expect(checkContextForLeakage(dataset, [context.supplied.text])).toEqual([]);
        expect(context.supplied.text).toContain(task.visible.title);
        if (arm === 'consequence_aware') expect(context.supplied.experience_refs.length).toBeGreaterThan(0);
        if (arm === 'static_instructions') expect(context.supplied.text).toContain(dataset.experience.staticInstructions.constraints[0]);
        if (arm === 'no_memory') expect(context.supplied.experience_refs).toEqual([]);
      }
    }
  });

  it('flags hidden oracle text, oracle check ids and hidden paths in a model input', () => {
    const oracleLine = readFileSync(taskById(dataset, 'T2').hidden.checks[1]?.path as string, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('assert.equal(dailyRevenue')) as string;
    expect(checkContextForLeakage(dataset, [`notes\n${oracleLine}`]).map((p) => p.code)).toContain('oracle_text_in_context');
    expect(checkContextForLeakage(dataset, ['see T2-retention']).map((p) => p.code)).toEqual(['oracle_text_in_context']);
    expect(checkContextForLeakage(dataset, [`read ${dataset.root}/hidden/T2`]).map((p) => p.code)).toContain('hidden_path_in_context');
    expect(checkContextForLeakage(dataset, ['formatAmount groups thousands with commas'])).toEqual([]);
  });

  it('flags a revision that contains a hidden oracle, by path or by identical bytes', { timeout: 60_000 }, () => {
    const repo = createSandboxRepository(dataset, ['T1']);
    temps.push(repo.dir);
    const oracle = taskById(dataset, 'T2').hidden.checks[0]?.path as string;
    const copied = commitFiles(repo.dir, { 'test/sneaky.test.mjs': oracle }, 'copy');
    expect(checkRepositoryForLeakage(dataset, repo.dir, [copied]).map((p) => p.code)).toEqual(['oracle_file_in_repository']);
    const underOracleDir = commitFiles(repo.dir, { '.aeos-oracle/x.mjs': oracle }, 'oracle dir');
    expect(checkRepositoryForLeakage(dataset, repo.dir, [underOracleDir]).length).toBeGreaterThan(0);
  });

  it('rejects controlled experience derived from held-out or unlisted tasks', () => {
    const base = { devTaskIds: ['T1', 'T3'], heldOutTaskIds: ['T2', 'T4'], memorySourceTaskIds: ['T1'] };
    expect(checkControlledExperienceSources({ ...base, injectedSourceTaskIds: ['T1'] })).toEqual([]);
    expect(checkControlledExperienceSources({ ...base, injectedSourceTaskIds: ['T2'] }).map((p) => p.code)).toEqual(['experience_from_held_out_task', 'experience_from_unlisted_task']);
    expect(checkControlledExperienceSources({ ...base, injectedSourceTaskIds: ['T3'] }).map((p) => p.code)).toEqual(['experience_from_unlisted_task']);
    expect(checkControlledExperienceSources({ ...base, devTaskIds: ['T1', 'T2'], injectedSourceTaskIds: [] }).map((p) => p.code)).toEqual(['split_overlap']);
  });

  it('rejects stream experience from the current or a later task', () => {
    const streamOrder = ['T1', 'T3', 'T2'];
    expect(checkStreamExperienceSources({ streamOrder, currentTaskId: 'T2', injectedSourceTaskIds: ['T1', 'T3'] })).toEqual([]);
    expect(checkStreamExperienceSources({ streamOrder, currentTaskId: 'T3', injectedSourceTaskIds: ['T3'] }).map((p) => p.code)).toEqual(['experience_not_from_earlier_task']);
    expect(checkStreamExperienceSources({ streamOrder, currentTaskId: 'T1', injectedSourceTaskIds: ['T2'] }).length).toBe(1);
  });

  it('restricts the controlled corpus to memory-source tasks', () => {
    const pools = corpusPools(dataset, FIXTURE_TENANT, ['T1']);
    expect(pools.lessons.map((l) => l.sourceTaskIds)).toEqual([['T1']]);
    expect(pools.episodes.map((e) => e.sourceTaskIds)).toEqual([['T1']]);
  });
});
