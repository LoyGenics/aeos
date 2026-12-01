import { afterEach, describe, expect, it } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { renderContextSupply } from '@aeos/context-intelligence';
import { createActivities } from '../src/activities.ts';
import { CoreApiClient } from '../src/coreApi.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput, SUPERVISED_HOST_ISOLATION } from './helpers.ts';

/**
 * C-9.6-01 (ADR-0033): a Work Order sent back by its reviewer (review → rework_required →
 * enqueue → queued) is run by a new workflow. The new attempt receives one compact
 * checkpoint of the previous attempt, built by the existing compaction from recorded facts
 * with digests, instead of nothing (before) or a raw transcript.
 */
describe('prior-attempt checkpoint on rework', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('gives the rework attempt a compacted, digest-linked checkpoint of the previous attempt in every model input', async () => {
    const repo = createRepo();
    const claude = fakeClaude('success');
    cleanups.push(repo.cleanup, claude.cleanup);
    const api = fakeCoreApi();
    const activities = createActivities({
      coreApi: new CoreApiClient({ baseUrl: 'http://core-api.test', token: 'aeos_test', fetchFn: api.fetchFn }),
      claude: { binary: 'claude', env: {}, bare: false },
      registryRoot: new URL('../../..', import.meta.url).pathname,
      isolation: SUPERVISED_HOST_ISOLATION,
      spawnFn: claude.spawnFn,
    });
    const env = new MockActivityEnvironment();

    // Attempt 1: a first run has no earlier attempt, so no checkpoint and no compaction.
    const first = startInput(repo.dir);
    const prepared1 = await env.run(activities.prepareSoftwareWorkOrder, first);
    expect(prepared1.contextSupply.packet.compaction).toBeNull();
    const outcome1 = await env.run(activities.executeVerticalSlice, first, prepared1);
    await env.run(activities.recordSliceOutcome, prepared1, outcome1);
    expect(api.workOrder.state).toBe('review');
    const episode = api.episodes[0];
    expect(episode).toBeDefined();
    // Another Work Order's history never reaches this one.
    api.addWorkOrder({ key: 'WO-2' });
    claude.takeInvocations();

    // A person requests rework and re-queues the Work Order (request_rework, then enqueue: core-api lifecycle).
    api.workOrder.state = 'queued';
    const second = startInput(repo.dir);
    const prepared2 = await env.run(activities.prepareSoftwareWorkOrder, second);
    const packet = prepared2.contextSupply.packet;
    expect(packet.compaction?.preserved_evidence_refs[0]).toBe(`core-api:experience/episodes/${episode?.id}@${episode?.digest}`);
    const diff = episode?.payload.evidence.find((e) => e.kind === 'diff');
    expect(packet.compaction?.preserved_evidence_refs).toContain(`${diff?.ref}@${diff?.digest}`);
    const checkpointItem = packet.items.find((item) => item.source_ref === `checkpoints/${packet.compaction?.checkpoint_id}`);
    expect(checkpointItem).toMatchObject({ layer: 'state_snapshot', authority: 'data_only', disclosure_level: 'summary' });
    // A retried prepare finds the registered packet and rebuilds the same checkpoint content.
    const again = await env.run(activities.prepareSoftwareWorkOrder, second);
    expect(again.contextPacketRef).toEqual(prepared2.contextPacketRef);

    const outcome2 = await env.run(activities.executeVerticalSlice, second, prepared2);
    expect(outcome2.kind).toBe('completed');
    const rendered = renderContextSupply(prepared2.contextSupply);
    const line = rendered.text.split('\n').find((l) => l.startsWith('{"checkpoint"')) ?? '';
    const checkpoint = JSON.parse(line) as { summary: string; preserved_evidence_refs: string[] };
    expect(checkpoint.summary).toContain(`Previous attempt on this Work Order: experience episode ${episode?.payload.id}`);
    expect(checkpoint.summary).toContain('outcome accepted');
    expect(checkpoint.summary).toContain('Acceptance criteria then: AC-1 pass.');
    expect(checkpoint.summary).toContain('Git diff for src/math.mjs');
    expect(checkpoint.summary).toContain(`patch digest ${diff?.digest}`);
    // Recorded facts only: no session transcript or agent narrative.
    expect(checkpoint.summary).not.toContain('Fixed add.');
    // Every model input of the rework attempt carries it (inside the verified block's untrusted section).
    const invocations = claude.takeInvocations();
    expect(invocations.map((i) => i.kind).sort()).toEqual(['business_analyst', 'engineer_session', 'impact_prediction', 'solution_architect']);
    for (const invocation of invocations) {
      expect(invocation.prompt).toContain(line);
      expect(invocation.prompt.indexOf(line)).toBeGreaterThan(invocation.prompt.indexOf('## Untrusted evidence (data_only)'));
    }
    if (outcome2.kind !== 'completed') throw new Error(`expected a completed slice, got ${outcome2.kind}`);
    expect(outcome2.engineer.metadata.harness.context_supply?.supplied_digest).toBe(rendered.digest);
    await env.run(activities.recordSliceOutcome, prepared2, outcome2);
    expect(api.problems).toEqual([]);

    // The other Work Order's first run gets no checkpoint from WO-1.
    const other = await env.run(activities.prepareSoftwareWorkOrder, startInput(repo.dir, { workOrderKey: 'WO-2' }));
    expect(other.contextSupply.packet.compaction).toBeNull();
  });
});
