import { describe, expect, it } from 'vitest';
import { CoreApiClient, type ScheduleOccurrenceRecord } from '../src/coreApi.ts';
import type { TechnologyRadarScan } from '../src/radar/scan.ts';
import { createScheduler } from '../src/scheduler.ts';

const COMPANY = { key: 'software', name: 'AEOS Software', short_name: 'Software', kind: 'subsidiary' as const, color: null };

function occurrence(id: string, targetKind: string, overrides: Partial<ScheduleOccurrenceRecord> = {}): ScheduleOccurrenceRecord {
  return {
    id,
    schedule_id: `schedule-${id}`,
    schedule_name: `Schedule ${id}`,
    company: COMPANY,
    occurrence_key: `at:2026-11-30T09:00:00Z`,
    trigger: 'schedule',
    scheduled_for: '2026-11-30T09:00:00Z',
    trigger_event_id: null,
    status: 'claimed',
    attempts: 1,
    max_attempts: 3,
    next_attempt_at: null,
    claimed_by_principal_id: 'worker',
    claimed_at: '2026-11-30T09:00:05Z',
    lease_expires_at: '2026-11-30T09:15:05Z',
    finished_at: null,
    committed_cost_usd: '0.00',
    work_order_key: null,
    radar_scan_id: null,
    result: {},
    last_error: null,
    skip_reason: null,
    target_kind: targetKind,
    target: targetKind === 'technology_radar_scan' ? { repository_key: 'aeos' } : { title: 'Weekly review {{date}}' },
    created_at: '2026-11-30T09:00:00Z',
    updated_at: '2026-11-30T09:00:05Z',
    ...overrides,
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** In-memory core-api for the scheduling endpoints, with per-path overrides. */
function fakeCoreApi(claimable: ScheduleOccurrenceRecord[], overrides: Record<string, (body: Record<string, unknown>) => Response> = {}) {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const coreApi = new CoreApiClient({
    baseUrl: 'http://core-api.test',
    token: 'aeos_test',
    fetchFn: async (url, init) => {
      const { pathname } = new URL(url);
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      calls.push({ method: init.method ?? 'GET', path: pathname, body });
      const override = overrides[pathname];
      if (override) return override(body);
      if (pathname === '/api/v1/schedule_occurrences/claim') return json(200, { data: claimable.splice(0) });
      const match = /^\/api\/v1\/schedule_occurrences\/([^/]+)\/(work_order|fail)$/.exec(pathname);
      if (match) {
        const status = match[2] === 'work_order' ? 'succeeded' : 'pending';
        return json(200, { data: occurrence(match[1] as string, 'work_order_template', { status, work_order_key: match[2] === 'work_order' ? 'WO-0042' : null }) });
      }
      if (pathname === '/api/v1/technology_radar/scans') {
        return json(201, {
          data: {
            id: 'scan-1', company: COMPANY, repository_key: 'aeos', status: 'completed', schedule_occurrence_id: 'o2', started_at: 'x', finished_at: 'y',
            dependencies_found: 1, entries_recorded: 1, errors_count: 0, ring_counts: { adopt: 1, trial: 0, assess: 0, hold: 0 },
            recorded_by_principal_id: 'worker', created_at: 'z', report: {}, report_markdown: '',
          },
        });
      }
      return json(404, { title: 'not found' });
    },
  });
  return { coreApi, calls };
}

function scanFor(o: ScheduleOccurrenceRecord): TechnologyRadarScan {
  return {
    schema: 'aeos.technology-radar-scan/v1',
    repository_key: 'aeos',
    schedule_occurrence_id: o.id,
    occurrence_attempt: o.attempts,
    started_at: '2026-11-30T09:00:06Z',
    finished_at: '2026-11-30T09:00:40Z',
    dependencies: [],
    observations: [],
    errors: [],
    advisory_checks: [],
  };
}

describe('scheduler', () => {
  it('claims with lease and batch size, fires Work Order templates and records radar scans for the occurrence attempt', async () => {
    const { coreApi, calls } = fakeCoreApi([occurrence('o1', 'work_order_template', { attempts: 2 }), occurrence('o2', 'technology_radar_scan')]);
    const scanned: string[] = [];
    const scheduler = createScheduler({ coreApi, scanRadar: async (o) => (scanned.push(o.id), scanFor(o)), leaseSeconds: 600, batchSize: 3 });

    expect(await scheduler.tick()).toEqual({ fired: ['o1', 'o2'], failed: [], errors: [] });
    expect(calls[0]).toEqual({ method: 'POST', path: '/api/v1/schedule_occurrences/claim', body: { limit: 3, lease_seconds: 600 } });
    expect(calls[1]).toEqual({ method: 'POST', path: '/api/v1/schedule_occurrences/o1/work_order', body: { attempt: 2 } });
    expect(scanned).toEqual(['o2']);
    expect(calls[2]?.path).toBe('/api/v1/technology_radar/scans');
    expect(calls[2]?.body).toMatchObject({ company_key: 'software', scan: { schedule_occurrence_id: 'o2', occurrence_attempt: 1 } });
    expect(calls.some((c) => c.path.endsWith('/fail'))).toBe(false);

    // Nothing left to claim: a second tick does nothing.
    expect(await scheduler.tick()).toEqual({ fired: [], failed: [], errors: [] });
  });

  it('reports a failed attempt with its attempt number and the error, truncated to 2000 characters', async () => {
    const { coreApi, calls } = fakeCoreApi([occurrence('o3', 'technology_radar_scan', { attempts: 3 })]);
    const scheduler = createScheduler({
      coreApi,
      scanRadar: async () => {
        throw new Error(`Repository "x" is not registered on this workflow worker. ${'!'.repeat(3000)}`);
      },
    });
    expect(await scheduler.tick()).toEqual({ fired: [], failed: ['o3'], errors: [] });
    const fail = calls.find((c) => c.path === '/api/v1/schedule_occurrences/o3/fail');
    expect(fail?.body['attempt']).toBe(3);
    expect(String(fail?.body['error'])).toMatch(/^Repository "x" is not registered/);
    expect(String(fail?.body['error']).length).toBe(2000);
    expect(calls.some((c) => c.path === '/api/v1/technology_radar/scans')).toBe(false);
  });

  it('fails occurrences with a target kind it does not know', async () => {
    const { coreApi, calls } = fakeCoreApi([occurrence('o4', 'refresh_research_sources')]);
    const scheduler = createScheduler({ coreApi, scanRadar: async (o) => scanFor(o) });
    expect((await scheduler.tick()).failed).toEqual(['o4']);
    expect(calls.find((c) => c.path.endsWith('/o4/fail'))?.body['error']).toBe('Target kind "refresh_research_sources" is not supported by this workflow worker.');
  });

  it('runs the expiry sweep through core-api for its leased attempt, never locally', async () => {
    const sweep = occurrence('o10', 'evolution_expire_temporary', { target: {}, attempts: 2 });
    const { coreApi, calls } = fakeCoreApi([sweep], {
      '/api/v1/schedule_occurrences/o10/operation': (body) =>
        json(200, {
          data: occurrence('o10', 'evolution_expire_temporary', {
            status: 'succeeded',
            attempts: Number(body['attempt']),
            target: {},
            result: { operation: 'evolution_expire_temporary', units_retired: 1, positions_retired: 1, assignments_ended: 2, agents_retired: 1 },
          }),
        }),
    });
    const logs: string[] = [];
    const scheduler = createScheduler({ coreApi, scanRadar: async (o) => scanFor(o), log: (m) => logs.push(m) });
    expect(await scheduler.tick()).toEqual({ fired: ['o10'], failed: [], errors: [] });
    const operation = calls.find((c) => c.path === '/api/v1/schedule_occurrences/o10/operation');
    expect(operation).toMatchObject({ method: 'POST', body: { attempt: 2 } });
    expect(calls.map((c) => c.path)).toEqual(['/api/v1/schedule_occurrences/claim', '/api/v1/schedule_occurrences/o10/operation']);
    expect(logs.at(-1)).toContain('units_retired=1, positions_retired=1, assignments_ended=2, agents_retired=1');
  });

  it('reports a refused expiry sweep as a failed attempt', async () => {
    const { coreApi, calls } = fakeCoreApi([occurrence('o11', 'evolution_expire_temporary', { target: {} })], {
      '/api/v1/schedule_occurrences/o11/operation': () => json(503, { title: 'Service Unavailable' }),
    });
    const scheduler = createScheduler({ coreApi, scanRadar: async (o) => scanFor(o) });
    expect((await scheduler.tick()).failed).toEqual(['o11']);
    expect(calls.find((c) => c.path.endsWith('/o11/fail'))?.body).toMatchObject({ attempt: 1, error: expect.stringContaining('503 Service Unavailable') });
  });

  it('treats 422 on fire and on fail as a lost lease or stale attempt and keeps going', async () => {
    const stale = () => json(422, { type: 'urn:aeos:problem:schedule-occurrence-error', title: 'Schedule occurrence rejected', detail: 'attempt 1 is stale' });
    const { coreApi, calls } = fakeCoreApi([occurrence('o5', 'work_order_template'), occurrence('o6', 'work_order_template')], {
      '/api/v1/schedule_occurrences/o5/work_order': stale,
      '/api/v1/schedule_occurrences/o5/fail': stale,
    });
    const logs: string[] = [];
    const scheduler = createScheduler({ coreApi, scanRadar: async (o) => scanFor(o), log: (m) => logs.push(m) });
    const result = await scheduler.tick();
    expect(result.fired).toEqual(['o6']);
    expect(result.failed).toEqual([]);
    expect(result.errors).toEqual(['o5: lease lost or stale attempt 1']);
    expect(logs.some((l) => l.includes('lease lost or attempt stale'))).toBe(true);
    expect(calls.map((c) => c.path)).toContain('/api/v1/schedule_occurrences/o6/work_order');
  });

  it('records a rejected effect (422 with a valid lease) as a failed attempt', async () => {
    const { coreApi, calls } = fakeCoreApi([occurrence('o7', 'technology_radar_scan')], {
      '/api/v1/technology_radar/scans': () => json(422, { title: 'Payload failed contract validation', detail: 'technology-radar-scan.v1: /observations/0 is invalid' }),
    });
    const scheduler = createScheduler({ coreApi, scanRadar: async (o) => scanFor(o) });
    expect((await scheduler.tick()).failed).toEqual(['o7']);
    expect(String(calls.find((c) => c.path.endsWith('/o7/fail'))?.body['error'])).toMatch(/422 Payload failed contract validation/);
  });

  it('never throws: claim failures and unreachable core-api become errors', async () => {
    const down = fakeCoreApi([], { '/api/v1/schedule_occurrences/claim': () => json(503, { title: 'Service Unavailable' }) });
    expect((await createScheduler({ coreApi: down.coreApi, scanRadar: async (o) => scanFor(o) }).tick()).errors[0]).toMatch(/^claim: core-api POST .* 503/);

    const failing = fakeCoreApi([occurrence('o8', 'work_order_template')], {
      '/api/v1/schedule_occurrences/o8/work_order': () => json(500, { title: 'boom' }),
      '/api/v1/schedule_occurrences/o8/fail': () => json(502, { title: 'Bad Gateway' }),
    });
    const result = await createScheduler({ coreApi: failing.coreApi, scanRadar: async (o) => scanFor(o) }).tick();
    expect(result.failed).toEqual([]);
    expect(result.errors[0]).toMatch(/^o8: could not report failure .*502.*original error: .*500 boom/);
  });

  it('does not overlap ticks', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { coreApi } = fakeCoreApi([occurrence('o9', 'technology_radar_scan')]);
    const scheduler = createScheduler({
      coreApi,
      scanRadar: async (o) => {
        await gate;
        return scanFor(o);
      },
    });
    const first = scheduler.tick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await scheduler.tick()).toEqual({ fired: [], failed: [], errors: ['previous scheduler tick still running'] });
    release();
    expect((await first).fired).toEqual(['o9']);
  });
});
