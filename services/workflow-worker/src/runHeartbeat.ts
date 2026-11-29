import { CoreApiError, type CoreApiClient } from './coreApi.ts';

/**
 * Worker liveness for core-api (GAP C-6.4-04). While an activity executes runs,
 * the worker reports a heartbeat for each run that is still active, so the
 * Living World and Operations views project them as live and show `stale` only
 * when the heartbeats actually stop (core-api's staleness threshold is 120 s by
 * default).
 *
 * Bounded rate: one beat per run per interval (default 30 s), never two beats in
 * flight, and core-api coalesces beats closer together than 5 s. A heartbeat says
 * the executor is alive; it is not output and never completes or changes a run.
 * A run core-api reports as terminal or unknown (e.g. a person cancelled it) is
 * dropped from the set; transient failures are logged and retried next interval.
 * Heartbeat failures never fail the activity.
 */

export const DEFAULT_RUN_HEARTBEAT_MS = 30_000;
/** Bounds for AEOS_RUN_HEARTBEAT_MS: frequent enough to beat the 120 s threshold, sparse enough to stay cheap. */
export const MIN_RUN_HEARTBEAT_MS = 10_000;
export const MAX_RUN_HEARTBEAT_MS = 60_000;

export interface RunHeartbeatOptions {
  coreApi: Pick<CoreApiClient, 'heartbeatAgentRun'>;
  runIds: readonly string[];
  intervalMs?: number;
  log?: (message: string) => void;
}

export interface RunHeartbeat {
  /** Sends one beat for every run still beating (skipped while a beat is in flight). */
  beat(): Promise<void>;
  stop(): void;
  /** Runs still receiving heartbeats. */
  readonly active: ReadonlySet<string>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Refusals that will not change on retry: the run ended, disappeared or is no longer ours to report. */
const isFinal = (error: unknown) => error instanceof CoreApiError && [403, 404, 422].includes(error.status);

export function startRunHeartbeat(options: RunHeartbeatOptions): RunHeartbeat {
  const intervalMs = options.intervalMs ?? DEFAULT_RUN_HEARTBEAT_MS;
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new RangeError('heartbeat interval must be a positive number of milliseconds');
  const log = options.log ?? (() => undefined);
  const active = new Set(options.runIds);
  let inFlight: Promise<void> | null = null;
  let stopped = false;

  async function beatAll(): Promise<void> {
    await Promise.all(
      [...active].map(async (id) => {
        try {
          await options.coreApi.heartbeatAgentRun(id);
        } catch (error) {
          if (isFinal(error)) {
            active.delete(id);
            log(`run ${id}: heartbeats stopped (${messageOf(error)})`);
          } else {
            log(`run ${id}: heartbeat not delivered, retrying next interval (${messageOf(error)})`);
          }
        }
      }),
    );
  }

  function beat(): Promise<void> {
    if (stopped || active.size === 0) return Promise.resolve();
    if (inFlight) return inFlight;
    inFlight = beatAll().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref?.();
  void beat();

  return {
    beat,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    active,
  };
}
