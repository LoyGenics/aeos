import { CoreApiError, type CoreApiClient, type ScheduleOccurrenceRecord } from './coreApi.ts';
import type { TechnologyRadarScan } from './radar/scan.ts';

/**
 * Scheduled operations (ADR-0023): fires the schedule occurrences core-api
 * leases to this worker.
 *
 * Why a dispatcher and not Temporal Schedules: core-api is the system of record
 * for schedules. Pause, resume, cancel, budget, overlap and owner authorization
 * all live there and take effect on the next claim; mirroring them into Temporal
 * Schedules would create a second source of truth that must be reconciled.
 * The scheduler needs no Temporal server at all.
 *
 * Exactly once, crash-safe: core-api materializes each due run time or event as
 * an occurrence with a key unique per schedule (`at:<UTC time>`, `event:<id>`,
 * `manual:<uuid>`), so it exists once; `claim` leases it to one worker with a
 * fencing attempt number. The effects are idempotent on the occurrence: the
 * Work Order carries the idempotency key `schedule:<schedule id>:<occurrence key>`
 * and a radar scan is recorded at most once per occurrence, in the same
 * transaction that completes it. A worker that crashes mid-run simply lets its
 * lease expire; core-api retries the occurrence with backoff (or fails it after
 * max_attempts), and a late report from the stale attempt is refused with 422.
 */

export interface SchedulerDeps {
  coreApi: CoreApiClient;
  /** Builds the technology-radar-scan.v1 document of a leased radar occurrence. */
  scanRadar: (occurrence: ScheduleOccurrenceRecord) => Promise<TechnologyRadarScan>;
  log?: (message: string) => void;
  /** Lease asked for per claim; occurrences of one tick run one after another within it. */
  leaseSeconds?: number;
  batchSize?: number;
}

export interface SchedulerTickResult {
  /** Occurrences whose effect core-api recorded (Work Order created or radar scan recorded). */
  fired: string[];
  /** Occurrences reported as failed attempts (core-api decides retry or final failure). */
  failed: string[];
  errors: string[];
}

export const DEFAULT_LEASE_SECONDS = 900;
export const DEFAULT_BATCH_SIZE = 5;
const MAX_ERROR_LENGTH = 2000;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isLostLease = (error: unknown) => error instanceof CoreApiError && error.status === 422;

export class UnsupportedTargetError extends Error {
  constructor(kind: string) {
    super(`Target kind "${kind}" is not supported by this workflow worker.`);
    this.name = 'UnsupportedTargetError';
  }
}

export function createScheduler(deps: SchedulerDeps) {
  const log = deps.log ?? (() => undefined);
  const leaseSeconds = deps.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  let running = false;

  async function execute(occurrence: ScheduleOccurrenceRecord): Promise<void> {
    switch (occurrence.target_kind) {
      case 'work_order_template': {
        const done = await deps.coreApi.fireScheduledWorkOrder(occurrence.id, occurrence.attempts);
        log(`occurrence ${occurrence.id} (${occurrence.schedule_name}) created ${done.work_order_key ?? 'its Work Order'}`);
        return;
      }
      case 'technology_radar_scan': {
        const scan = await deps.scanRadar(occurrence);
        const recorded = await deps.coreApi.recordRadarScan(occurrence.company.key, scan);
        log(
          `occurrence ${occurrence.id} (${occurrence.schedule_name}) recorded radar scan ${recorded.id}: ${recorded.status}, ${recorded.entries_recorded} entries, ${recorded.errors_count} errors`,
        );
        return;
      }
      case 'evolution_expire_temporary': {
        // A deterministic core-api operation (ADR-0024): the worker only triggers it through
        // the occurrence it leased; core-api runs it on behalf of the schedule's owner.
        const done = await deps.coreApi.runScheduledOperation(occurrence.id, occurrence.attempts);
        const counts = Object.entries(done.result)
          .filter(([key]) => key !== 'operation')
          .map(([key, value]) => `${key}=${String(value)}`)
          .join(', ');
        log(`occurrence ${occurrence.id} (${occurrence.schedule_name}) ran ${occurrence.target_kind}: ${counts || 'no result'}`);
        return;
      }
      default:
        throw new UnsupportedTargetError(occurrence.target_kind);
    }
  }

  async function runOne(occurrence: ScheduleOccurrenceRecord, result: SchedulerTickResult): Promise<void> {
    try {
      await execute(occurrence);
      result.fired.push(occurrence.id);
      return;
    } catch (error) {
      // A 422 may be a stale attempt or a rejected effect; reporting the failure is
      // safe either way, because core-api refuses it unless this attempt still holds the lease.
      const reason = messageOf(error).slice(0, MAX_ERROR_LENGTH);
      try {
        await deps.coreApi.failScheduleOccurrence(occurrence.id, occurrence.attempts, reason);
        result.failed.push(occurrence.id);
        log(`occurrence ${occurrence.id} attempt ${occurrence.attempts} failed: ${reason}`);
      } catch (failError) {
        if (isLostLease(failError)) {
          log(`occurrence ${occurrence.id} attempt ${occurrence.attempts}: lease lost or attempt stale; core-api keeps the outcome (${messageOf(failError)})`);
          result.errors.push(`${occurrence.id}: lease lost or stale attempt ${occurrence.attempts}`);
        } else {
          // core-api unreachable: the lease expires and core-api retries the occurrence.
          result.errors.push(`${occurrence.id}: could not report failure (${messageOf(failError)}); original error: ${reason}`);
        }
      }
    }
  }

  return {
    /** Claims due occurrences and fires them; never throws. */
    async tick(): Promise<SchedulerTickResult> {
      const result: SchedulerTickResult = { fired: [], failed: [], errors: [] };
      if (running) {
        result.errors.push('previous scheduler tick still running');
        return result;
      }
      running = true;
      try {
        let occurrences: ScheduleOccurrenceRecord[];
        try {
          occurrences = await deps.coreApi.claimScheduleOccurrences({ limit: batchSize, lease_seconds: leaseSeconds });
        } catch (error) {
          result.errors.push(`claim: ${messageOf(error)}`);
          return result;
        }
        for (const occurrence of occurrences) await runOne(occurrence, result);
        return result;
      } finally {
        running = false;
      }
    },
  };
}
