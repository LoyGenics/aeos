import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { digestOf } from '@aeos/contracts';
import { registrySnapshotDigest, verifyManifestForRun } from '../src/manifest.ts';
import { validateResearchDocument } from '../src/schemas.ts';
import { copyDataset, FIXTURE_CODE_REVISION, fixtureDataset, fixtureDraft, lockFixture } from './helpers.ts';

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe('manifest locking', () => {
  const dataset = fixtureDataset();
  const verify = (manifest: ReturnType<typeof lockFixture>, overrides: Partial<Parameters<typeof verifyManifestForRun>[1]> = {}) =>
    verifyManifestForRun(manifest, { dataset, registryDigest: registrySnapshotDigest(), codeRevision: FIXTURE_CODE_REVISION, ...overrides });

  it('pins dataset digest, code revision, registry and protocol under a canonical seal', () => {
    const manifest = lockFixture(fixtureDraft(), dataset);
    expect(validateResearchDocument('manifest', manifest)).toEqual([]);
    const { seal, ...body } = manifest;
    expect(seal.digest).toBe(digestOf(body));
    expect(manifest.dataset).toMatchObject({ name: 'ceb-ledger', version: '1.0.0', digest: dataset.digest, transfer_task_ids: ['T4'] });
    expect(manifest).toMatchObject({ code_revision: FIXTURE_CODE_REVISION, registry_digest: registrySnapshotDigest(), locked_at: '2026-11-29T12:00:00Z' });
    expect(manifest.run_plan).toMatchObject({ harness: '@aeos/research', executor: 'deterministic_fixture' });
    expect(() => verify(manifest)).not.toThrow();
  });

  it('refuses drafts that break the protocol', () => {
    const lock = (draft: ReturnType<typeof fixtureDraft>) => () => lockFixture(draft, dataset);
    expect(lock(fixtureDraft({ dataset: { dev_task_ids: ['T1', 'T3'], held_out_task_ids: ['T2', 'T4'], memory_source_task_ids: ['T1', 'T2'] } }))).toThrow(/memorySource∩heldOut=\[T2\]/);
    expect(lock(fixtureDraft({ arms: ['episodic', 'consequence_aware'] }))).toThrow(/no_memory baseline/);
    expect(lock(fixtureDraft({ run_plan: { ...fixtureDraft().run_plan, task_ids: ['T1'] } }))).toThrow(/held-out tasks only/);
    expect(lock(fixtureDraft({ run_plan: { ...fixtureDraft().run_plan, executor: 'claude_code_cli' } }))).toThrow(/container/);
    expect(lock(fixtureDraft({ run_plan: { ...fixtureDraft().run_plan, command_isolation: 'container', container_image: null } }))).toThrow(/container_image/);
    const mislabelled = fixtureDraft();
    mislabelled.conditions = mislabelled.conditions.map((c) => (c.arm === 'episodic' ? { ...c, memory_mode: 'consequence_aware' } : c));
    expect(lock(mislabelled)).toThrow(/memory_mode episodic/);
    expect(
      lock(
        fixtureDraft({
          evaluation_mode: 'end_to_end_evolution',
          dataset: { dev_task_ids: [], held_out_task_ids: ['T3', 'T1'], memory_source_task_ids: [] },
          run_plan: { ...fixtureDraft().run_plan, task_ids: ['T3', 'T1'], e2e_admission_rule: 'distilled_candidates' },
        }),
      ),
    ).toThrow(/stream_order/);
    expect(
      lock(
        fixtureDraft({
          evaluation_mode: 'end_to_end_evolution',
          dataset: { dev_task_ids: [], held_out_task_ids: ['T1', 'T3'], memory_source_task_ids: [] },
          run_plan: { ...fixtureDraft().run_plan, task_ids: ['T1', 'T3'] },
        }),
      ),
    ).toThrow(/e2e_admission_rule/);
  });

  it('refuses to run a manifest after any change to it, the dataset, the registry or the code', { timeout: 60_000 }, () => {
    const manifest = lockFixture(fixtureDraft(), dataset);
    expect(() => verify({ ...manifest, research_question: 'Tampered research question after locking.' })).toThrow(/seal does not match/);
    expect(() => verify(manifest, { registryDigest: `sha256:${'0'.repeat(64)}` })).toThrow(/Standards registry/);
    expect(() => verify(manifest, { codeRevision: 'abcdef0abcdef0abcdef0abcdef0abcdef0abcd' })).toThrow(/Code revision/);

    const dir = copyDataset();
    temps.push(dir);
    writeFileSync(join(dir, 'hidden/T4/oracle/retention.test.mjs'), '// edited after locking\n', { flag: 'a' });
    expect(() => verify(manifest, { dataset: fixtureDataset(dir) })).toThrow(/Dataset digest/);
  });
});
