import type { CheckpointContent, ContextPacket } from '@aeos/context-intelligence';
import { redactSecrets } from '@aeos/execution';
import type { EpisodeRecord } from './coreApi.ts';

/**
 * Prior-attempt checkpoint for a re-run Work Order (ADR-0033, ADR-0013 §6, C-9.6-01).
 *
 * A reviewer can send a Work Order back (`review → rework_required`) and re-queue it
 * (`enqueue`, counted against `max_rework_cycles`); a new execution request then starts a
 * new workflow, which used to receive nothing from the earlier attempt. The newest
 * episode recorded for the same Work Order, company and data origin is turned into a
 * short, deterministic summary built only from recorded facts (outcome, criterion
 * results, tool-produced checks that did not pass, the diff evidence) with links and
 * digests to the full records, and placed in the packet through `compactContextPacket`.
 * No transcript and no model text is copied; the full episode stays in core-api.
 */

const MAX_FAILING_CHECKS = 12;
const MAX_SUMMARY_CHARS = 6_000;
const MAX_TEXT_CHARS = 300;

/** The newest prior episode of this Work Order the run may learn from, or null. */
export function priorAttemptEpisode(
  episodes: ReadonlyArray<EpisodeRecord>,
  scope: { workOrderId: string; companyId: string; dataOrigin: string; engineerRunId: string },
): EpisodeRecord | null {
  const eligible = episodes.filter(
    (record) =>
      record.payload?.scope?.work_order_id === scope.workOrderId &&
      record.payload.scope.company_id === scope.companyId &&
      record.payload.data_origin === scope.dataOrigin &&
      // Never this workflow's own episode (an idempotent re-run with the same run ids).
      !record.payload.executions.some((execution) => execution.execution_id === scope.engineerRunId),
  );
  eligible.sort((a, b) => (a.payload.recorded_at < b.payload.recorded_at ? 1 : a.payload.recorded_at > b.payload.recorded_at ? -1 : a.id < b.id ? 1 : -1));
  return eligible[0] ?? null;
}

function clip(text: string, max = MAX_TEXT_CHARS): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

/** Deterministic summary and evidence links of a prior attempt (same episode → same text). */
export function priorAttemptCheckpoint(record: EpisodeRecord): { summary: string; preservedEvidenceRefs: string[] } {
  const episode = record.payload;
  const refs = [`core-api:experience/episodes/${record.id}@${record.digest}`];
  const lines = [
    `Previous attempt on this Work Order: experience episode ${episode.id} v${episode.provenance.version} (digest ${record.digest}), recorded ${episode.recorded_at}, outcome ${episode.outcome.status}.`,
  ];
  const criteria = episode.outcome.verification.map((v) => `${v.criterion_ref} ${v.result}`);
  lines.push(`Acceptance criteria then: ${criteria.length > 0 ? criteria.join('; ') : 'none recorded'}.`);
  const toolEvidence = episode.evidence.filter((e) => e.produced_by.type === 'tool');
  const failing = toolEvidence.filter((e) => e.exit_code !== null && e.exit_code !== 0).slice(0, MAX_FAILING_CHECKS);
  if (failing.length > 0) {
    lines.push('Checks that did not pass then:');
    for (const e of failing) {
      lines.push(`- ${clip(e.command ?? e.ref)} exited ${e.exit_code} (${e.kind}, output digest ${e.digest ?? 'none'})`);
      refs.push(e.digest ? `${e.ref}@${e.digest}` : e.ref);
    }
  } else {
    lines.push('No tool-run check exited non-zero then.');
  }
  for (const diff of toolEvidence.filter((e) => e.kind === 'diff')) {
    lines.push(`Change made then (not in this workspace): ${clip(diff.summary)} (patch digest ${diff.digest ?? 'none'}).`);
    refs.push(diff.digest ? `${diff.ref}@${diff.digest}` : diff.ref);
  }
  lines.push(`Regressions recorded then: ${episode.regressions.length}.`);
  const summary = redactSecrets(lines.join('\n'));
  return { summary: summary.length > MAX_SUMMARY_CHARS ? `${summary.slice(0, MAX_SUMMARY_CHARS - 1)}…` : summary, preservedEvidenceRefs: [...new Set(refs)] };
}

/** The checkpoint content a compacted packet pins, rebuilt from the packet's compaction record and the summary. */
export function checkpointContent(packet: ContextPacket, summary: string): CheckpointContent | null {
  if (!packet.compaction) return null;
  return {
    checkpoint_id: packet.compaction.checkpoint_id,
    compacted_at: packet.compaction.compacted_at,
    // Summary-only compaction: the earlier attempt is never placed in the packet as raw history.
    pruned_snapshot_ids: [],
    preserved_evidence_refs: [...packet.compaction.preserved_evidence_refs],
    summary,
  };
}

/** The core-api episode record id a compacted packet's first preserved ref names, or null. */
export function checkpointEpisodeId(packet: ContextPacket): string | null {
  const ref = packet.compaction?.preserved_evidence_refs[0] ?? '';
  return /^core-api:experience\/episodes\/([0-9a-f-]{36})@/.exec(ref)?.[1] ?? null;
}
