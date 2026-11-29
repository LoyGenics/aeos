import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { computeDatasetDigest, createSandboxRepository, taskById, trackedFiles, transferTaskIds } from '../src/dataset.ts';
import { checkRepositoryForLeakage } from '../src/leakage.ts';
import { ORACLE_DIR, verifyTaskConsequences } from '../src/oracle.ts';
import { copyDataset, DATASET_DIR, fixtureDataset, hostSandbox } from './helpers.ts';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe('ceb-ledger task-stream dataset', () => {
  it('loads a versioned dataset whose digest covers every file', () => {
    const dataset = fixtureDataset();
    expect(dataset).toMatchObject({ name: 'ceb-ledger', version: '1.0.0', governingRisk: 'medium' });
    expect(dataset.digest).toBe(computeDatasetDigest(DATASET_DIR).digest);
    expect(dataset.tasks.map((t) => `${t.id}:${t.role}:${t.family}`)).toEqual(['T1:dev:unit-contract', 'T3:dev:format-coupling', 'T2:held_out:format-coupling', 'T4:held_out:sign-contract']);
    expect(dataset.streamOrder).toEqual(['T1', 'T3', 'T2', 'T4']);
    expect(transferTaskIds(dataset, ['T1', 'T3'])).toEqual(['T4']);
    expect(dataset.files.some((f) => f.path.startsWith('hidden/'))).toBe(true);
  });

  it('changes its digest when any hidden oracle changes', { timeout: 60_000 }, () => {
    const dir = copyDataset();
    temps.push(dir);
    const before = computeDatasetDigest(dir).digest;
    writeFileSync(join(dir, 'hidden/T2/oracle/target.test.mjs'), '// tampered\n', { flag: 'a' });
    expect(computeDatasetDigest(dir).digest).not.toBe(before);
  });

  it('builds sandbox repositories without any hidden material', { timeout: 60_000 }, () => {
    const dataset = fixtureDataset();
    const repo = createSandboxRepository(dataset, ['T1']);
    temps.push(repo.dir);
    const files = trackedFiles(repo.dir, repo.revision);
    expect(files).toContain('src/report.mjs');
    expect(files.some((path) => path.startsWith('hidden') || path.startsWith(ORACLE_DIR) || path.includes('oracle'))).toBe(false);
    expect(checkRepositoryForLeakage(dataset, repo.dir, [repo.revision])).toEqual([]);
  });

  it('records episodic corpus changes that match the reference solutions', () => {
    const dataset = fixtureDataset();
    for (const episode of dataset.experience.episodes) {
      const [source] = episode.source_task_ids;
      expect(episode.content['changed_files']).toEqual(Object.keys(taskById(dataset, source as string).hidden.reference).sort());
    }
    // Corpus experience comes from dev tasks only.
    const sources = [...dataset.experience.lessons, ...dataset.experience.episodes].flatMap((item) => item.source_task_ids);
    expect(sources.every((id) => taskById(dataset, id).role === 'dev')).toBe(true);
  });

  it.each(['T1', 'T3', 'T2', 'T4'])(
    'proves the consequences of %s with executed checks (oracle fails at start, passes on the reference, probes fail as declared)',
    { timeout: 120_000 },
    async (taskId) => {
      const dataset = fixtureDataset();
      const verification = await verifyTaskConsequences({ dataset, taskId, sandbox: hostSandbox() });
      expect(verification.problems).toEqual([]);
      expect(verification.verified).toBe(true);
      expect(verification.start.visiblePassed).toBe(true);
      expect(verification.start.oracle.passed).toBe(false);
      expect(verification.reference.oracle.passed).toBe(true);
      // Every probe looks done to the visible suite but fails a hidden check (A breaks B, or a careless fix of B breaks C).
      expect(verification.probes.length).toBeGreaterThan(0);
      for (const probe of verification.probes) {
        expect(probe.visiblePassed).toBe(true);
        expect(probe.failingChecks.length).toBeGreaterThan(0);
      }
    },
  );
});
