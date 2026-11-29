import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockActivityEnvironment } from '@temporalio/testing';
import { createActivities } from '../src/activities.ts';
import { ConfigError, loadConfig, runHeartbeatInterval } from '../src/config.ts';
import { CoreApiClient, CoreApiError } from '../src/coreApi.ts';
import { DEFAULT_RUN_HEARTBEAT_MS, startRunHeartbeat } from '../src/runHeartbeat.ts';
import { createRepo, fakeClaude, fakeCoreApi, startInput, SUPERVISED_HOST_ISOLATION } from './helpers.ts';

const rejection = (status: number) => new CoreApiError('POST', '/api/v1/agent_runs/x/heartbeat', status, { title: 'Agent run operation rejected' });

describe('run heartbeat', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('beats every active run at once and then once per interval until stopped', async () => {
    vi.useFakeTimers();
    const beats: string[] = [];
    const heartbeat = startRunHeartbeat({
      coreApi: { heartbeatAgentRun: async (id: string) => (beats.push(id), {} as never) },
      runIds: ['ba', 'engineer'],
      intervalMs: 30_000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(beats).toEqual(['ba', 'engineer']);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(beats).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(beats).toEqual(['ba', 'engineer', 'ba', 'engineer']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(beats).toHaveLength(8);
    heartbeat.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(beats).toHaveLength(8);
  });

  it('stops beating runs core-api reports as terminal or unknown and retries transient failures', async () => {
    vi.useFakeTimers();
    const beats: string[] = [];
    const logs: string[] = [];
    let unreachable = true;
    const heartbeat = startRunHeartbeat({
      coreApi: {
        heartbeatAgentRun: async (id: string) => {
          beats.push(id);
          if (id === 'cancelled') throw rejection(422);
          if (id === 'gone') throw rejection(404);
          if (id === 'flaky' && unreachable) throw new TypeError('fetch failed');
          return {} as never;
        },
      },
      runIds: ['cancelled', 'gone', 'flaky', 'qa'],
      intervalMs: 10_000,
      log: (message) => logs.push(message),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect([...heartbeat.active]).toEqual(['flaky', 'qa']);
    expect(logs.some((l) => l.includes('run cancelled: heartbeats stopped') && l.includes('422'))).toBe(true);
    expect(logs.some((l) => l.includes('run flaky: heartbeat not delivered, retrying next interval (fetch failed)'))).toBe(true);
    unreachable = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(beats.slice(4)).toEqual(['flaky', 'qa']);
    heartbeat.stop();
  });

  it('never has two beats in flight when core-api is slow', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let release: () => void = () => undefined;
    const heartbeat = startRunHeartbeat({
      coreApi: {
        heartbeatAgentRun: () => {
          calls += 1;
          return new Promise((resolve) => {
            release = () => resolve({} as never);
          });
        },
      },
      runIds: ['engineer'],
      intervalMs: 10_000,
    });
    await vi.advanceTimersByTimeAsync(35_000);
    expect(calls).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toBe(2);
    heartbeat.stop();
  });

  it('bounds the configured interval', () => {
    expect(runHeartbeatInterval(undefined)).toBe(DEFAULT_RUN_HEARTBEAT_MS);
    expect(runHeartbeatInterval('60000')).toBe(60_000);
    expect(() => runHeartbeatInterval('5000')).toThrow(ConfigError);
    expect(() => runHeartbeatInterval('120000')).toThrow('AEOS_RUN_HEARTBEAT_MS must be between 10000 and 60000');
    expect(() => runHeartbeatInterval('soon')).toThrow(ConfigError);
    expect(loadConfig({ AEOS_API_TOKEN: 'aeos_test', AEOS_RUN_HEARTBEAT_MS: '15000' }).runHeartbeatMs).toBe(15_000);
    expect(() => startRunHeartbeat({ coreApi: { heartbeatAgentRun: async () => ({}) as never }, runIds: [], intervalMs: 0 })).toThrow(RangeError);
  });
});

describe('executeVerticalSlice liveness', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it('reports heartbeats for every run of the slice while it executes and stops when it ends', async () => {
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
      runHeartbeatMs: 50,
    });
    const env = new MockActivityEnvironment();
    const input = startInput(repo.dir);
    const prepared = await env.run(activities.prepareSoftwareWorkOrder, input);
    const heartbeatPosts = () => api.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/heartbeat')).length;
    expect(heartbeatPosts()).toBe(0);

    const outcome = await env.run(activities.executeVerticalSlice, input, prepared);
    expect(outcome.kind).toBe('completed');
    for (const id of [input.businessAnalystRunId, input.architectRunId, input.engineerRunId, input.qaRunId]) {
      expect(api.runs.get(id)?.heartbeats ?? 0, id).toBeGreaterThanOrEqual(1);
      expect(api.runs.get(id)?.status).toBe('running');
    }

    const afterSlice = heartbeatPosts();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(heartbeatPosts()).toBe(afterSlice);

    // Once the outcome is recorded the runs are terminal and core-api would refuse further beats.
    await env.run(activities.recordSliceOutcome, prepared, outcome);
    expect(api.problems).toEqual([]);
  });
});
