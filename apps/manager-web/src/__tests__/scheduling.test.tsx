import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type {
  RadarEntry,
  RadarScan,
  RadarScanDetail,
  RadarSource,
  Schedule,
  ScheduleCreateRequest,
  ScheduleDetail,
  ScheduleOccurrence,
} from '../api/types';
import { TechnologyRadarPage } from '../features/radar/TechnologyRadarPage';
import { SchedulesPage } from '../features/schedules/SchedulesPage';
import * as fx from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

const T0 = '2026-11-29T09:00:00Z';
const T1 = '2026-11-29T09:00:41Z';
const OWNER = '22222222-2222-4222-8222-222222222222';
const WORKER = '33333333-3333-4333-8333-333333333333';

const routes: RouteObject[] = [
  { path: '/schedules', Component: SchedulesPage },
  { path: '/technology-radar', Component: TechnologyRadarPage },
  { path: '/work-orders/:key', Component: () => null },
];

function renderPage(path: string) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, user };
}

function makeSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: '44444444-4444-4444-8444-444444444401',
    company: fx.companyRefs.software,
    name: 'Nightly dependency radar',
    description: null,
    status: 'active',
    trigger_kind: 'cron',
    run_at: null,
    cron_expression: '0 2 * * *',
    timezone: 'Europe/Berlin',
    event_type: null,
    event_filter: {},
    target_kind: 'technology_radar_scan',
    target: { repository_key: 'aeos' },
    overlap_policy: 'skip',
    max_attempts: 3,
    retry_backoff_seconds: 60,
    budget_limit_usd: '0.00',
    budget_period: 'month',
    budget_committed_usd: '0.00',
    notify_on: ['failed', 'skipped'],
    next_run_at: '2026-11-30T01:00:00Z',
    last_occurrence_at: T0,
    created_by_principal_id: OWNER,
    created_by_display: 'Product Owner',
    paused_at: null,
    cancelled_at: null,
    status_reason: null,
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

function makeOccurrence(overrides: Partial<ScheduleOccurrence> = {}): ScheduleOccurrence {
  return {
    id: '55555555-5555-4555-8555-555555555501',
    schedule_id: '44444444-4444-4444-8444-444444444401',
    schedule_name: 'Nightly dependency radar',
    company: fx.companyRefs.software,
    occurrence_key: 'at:2026-11-29T01:00:00Z',
    trigger: 'schedule',
    scheduled_for: '2026-11-29T01:00:00Z',
    trigger_event_id: null,
    status: 'succeeded',
    attempts: 1,
    max_attempts: 3,
    next_attempt_at: null,
    claimed_by_principal_id: WORKER,
    claimed_at: '2026-11-29T01:00:05Z',
    lease_expires_at: null,
    finished_at: '2026-11-29T01:00:50Z',
    committed_cost_usd: '0.00',
    work_order_key: null,
    radar_scan_id: '66666666-6666-4666-8666-666666666601',
    result: {},
    last_error: null,
    skip_reason: null,
    target_kind: 'technology_radar_scan',
    target: { repository_key: 'aeos' },
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

describe('Scheduled Operations page', () => {
  it('lists schedules and creates a recurring radar scan with the chosen limits', async () => {
    const api = installMockApi();
    let schedules: Schedule[] = [makeSchedule()];
    let posted: ScheduleCreateRequest | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-schedules' })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/schedules', () => ({ data: schedules }))
      .on('post', '/api/v1/schedules', ({ body }) => {
        posted = body as ScheduleCreateRequest;
        const created: ScheduleDetail = {
          ...makeSchedule({ id: '44444444-4444-4444-8444-444444444409', name: posted.name, cron_expression: posted.cron_expression ?? null }),
          upcoming_runs: [],
          occurrence_counts: { pending: 0, claimed: 0, succeeded: 0, failed: 0, skipped: 0, cancelled: 0 },
        };
        schedules = [created, ...schedules];
        return { data: created };
      });

    const { user } = renderPage('/schedules');
    const list = await screen.findByRole('list', { name: 'Schedules' });
    const existing = within(list).getByRole('listitem', { name: 'Nightly dependency radar' });
    expect(within(existing).getByText('Active')).toBeInTheDocument();
    expect(within(existing).getByText('Cron 0 2 * * * (Europe/Berlin)')).toBeInTheDocument();
    expect(within(existing).getByText('Technology Radar scan of aeos')).toBeInTheDocument();
    expect(within(existing).getByText(/\$0\.00 of \$0\.00 per month/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /New schedule/ }));
    const form = await screen.findByRole('form', { name: 'Create schedule' });
    expect(within(form).getByText(/never approved by the schedule/)).toBeInTheDocument();

    await user.click(within(form).getByRole('button', { name: /Create schedule/ }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(/name of at least 3 characters/);
    expect(api.calls('/api/v1/schedules', 'POST')).toHaveLength(0);

    await waitFor(() => expect(within(form).getByLabelText('Company')).not.toHaveValue(''));
    await user.type(within(form).getByLabelText('Name'), 'Weekly dependency radar');
    await user.selectOptions(within(form).getByLabelText('Company'), fx.companyRefs.software.key);
    await user.type(within(form).getByLabelText('Cron expression'), '0 9 * * 1');
    await user.clear(within(form).getByLabelText('Time zone (IANA)'));
    await user.type(within(form).getByLabelText('Time zone (IANA)'), 'Europe/Berlin');
    await user.selectOptions(within(form).getByLabelText('Operation'), 'technology_radar_scan');
    expect(within(form).getByLabelText('Repository key')).toHaveValue('aeos');
    await user.selectOptions(within(form).getByLabelText('If the previous run is still going'), 'queue');
    await user.clear(within(form).getByLabelText('Schedule budget limit (USD)'));
    await user.type(within(form).getByLabelText('Schedule budget limit (USD)'), '5');
    await user.click(within(form).getByRole('checkbox', { name: 'succeeded' }));
    await user.click(within(form).getByRole('button', { name: /Create schedule/ }));

    expect(await within(list).findByRole('listitem', { name: 'Weekly dependency radar' })).toBeInTheDocument();
    expect(posted).toEqual({
      company_key: 'software',
      name: 'Weekly dependency radar',
      description: null,
      trigger_kind: 'cron',
      timezone: 'Europe/Berlin',
      cron_expression: '0 9 * * 1',
      target_kind: 'technology_radar_scan',
      target: { repository_key: 'aeos' },
      overlap_policy: 'queue',
      max_attempts: 3,
      retry_backoff_seconds: 60,
      budget_limit_usd: '5',
      budget_period: 'month',
      notify_on: ['failed', 'skipped', 'succeeded'],
    });
    expect(screen.queryByRole('form', { name: 'Create schedule' })).not.toBeInTheDocument();
  });

  it('creates the daily expiry sweep of temporary structure with an empty target and shows refusals', async () => {
    const api = installMockApi();
    const sweep = makeSchedule({
      id: '44444444-4444-4444-8444-444444444407',
      name: 'Daily expiry of temporary structure',
      cron_expression: '0 3 * * *',
      timezone: 'UTC',
      target_kind: 'evolution_expire_temporary',
      target: {},
    });
    let posted: ScheduleCreateRequest | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-schedules' })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/schedules', { data: [sweep] })
      .on('post', '/api/v1/schedules', ({ body }) => {
        posted = body as ScheduleCreateRequest;
        return problem(403, 'Forbidden', { detail: 'Only enterprise admins schedule enterprise-wide operations.' });
      });

    const { user } = renderPage('/schedules');
    const list = await screen.findByRole('list', { name: 'Schedules' });
    const existing = within(list).getByRole('listitem', { name: 'Daily expiry of temporary structure' });
    expect(within(existing).getByText('Expiry of temporary organizational structure')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /New schedule/ }));
    const form = await screen.findByRole('form', { name: 'Create schedule' });
    await waitFor(() => expect(within(form).getByLabelText('Company')).not.toHaveValue(''));
    await user.type(within(form).getByLabelText('Name'), 'Daily expiry of temporary structure');
    await user.selectOptions(within(form).getByLabelText('Company'), fx.companyRefs.holding.key);
    await user.type(within(form).getByLabelText('Cron expression'), '0 3 * * *');
    await user.selectOptions(within(form).getByLabelText('Operation'), 'evolution_expire_temporary');
    expect(within(form).getByText(/only enterprise admins can schedule it/)).toBeInTheDocument();
    expect(within(form).queryByLabelText('Repository key')).not.toBeInTheDocument();
    await user.clear(within(form).getByLabelText('Schedule budget limit (USD)'));
    await user.type(within(form).getByLabelText('Schedule budget limit (USD)'), '0');
    await user.click(within(form).getByRole('button', { name: /Create schedule/ }));

    await waitFor(() => expect(api.calls('/api/v1/schedules', 'POST')).toHaveLength(1));
    expect(posted).toMatchObject({ company_key: 'holding', target_kind: 'evolution_expire_temporary', target: {}, cron_expression: '0 3 * * *' });
    expect(await within(form).findByRole('alert')).toHaveTextContent('Only enterprise admins schedule enterprise-wide operations.');
  });

  it('runs now, pauses, resumes and cancels schedules', async () => {
    const api = installMockApi();
    let schedules: Schedule[] = [
      makeSchedule(),
      makeSchedule({
        id: '44444444-4444-4444-8444-444444444402',
        name: 'Follow up accepted work',
        status: 'paused',
        trigger_kind: 'event',
        cron_expression: null,
        event_type: 'work_order.state_changed',
        event_filter: { to_state: 'accepted' },
        target_kind: 'work_order_template',
        target: { title: 'Release notes for accepted work' },
        next_run_at: null,
        paused_at: T0,
      }),
    ];
    const setStatus = (id: string, status: Schedule['status']) => {
      schedules = schedules.map((s) => (s.id === id ? { ...s, status } : s));
      const schedule = schedules.find((s) => s.id === id) as Schedule;
      return {
        data: {
          ...schedule,
          upcoming_runs: [],
          occurrence_counts: { pending: 0, claimed: 0, succeeded: 0, failed: 0, skipped: 0, cancelled: 0 },
        },
      };
    };
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-actions' })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/schedules', () => ({ data: schedules }))
      .on('post', '/api/v1/schedules/{id}/run_now', ({ params }) => ({
        data: makeOccurrence({ id: '55555555-5555-4555-8555-555555555599', schedule_id: params.id ?? '', trigger: 'manual', status: 'pending', attempts: 0 }),
      }))
      .on('post', '/api/v1/schedules/{id}/pause', ({ params }) => setStatus(params.id ?? '', 'paused'), { status: 200 })
      .on('post', '/api/v1/schedules/{id}/resume', ({ params }) => setStatus(params.id ?? '', 'active'), { status: 200 })
      .on('post', '/api/v1/schedules/{id}/cancel', ({ params }) => setStatus(params.id ?? '', 'cancelled'), { status: 200 });

    const { user } = renderPage('/schedules');
    const list = await screen.findByRole('list', { name: 'Schedules' });
    const nightly = within(list).getByRole('listitem', { name: 'Nightly dependency radar' });
    const followUp = within(list).getByRole('listitem', { name: 'Follow up accepted work' });
    expect(within(followUp).getByText('On work_order.state_changed where to_state = accepted')).toBeInTheDocument();
    expect(within(followUp).getByText('Work Order “Release notes for accepted work”')).toBeInTheDocument();

    await user.click(within(nightly).getByRole('button', { name: /Run now/ }));
    await waitFor(() => expect(api.calls('/api/v1/schedules/{id}/run_now', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/schedules/{id}/run_now', 'POST')[0]?.params.id).toBe('44444444-4444-4444-8444-444444444401');

    await user.click(within(nightly).getByRole('button', { name: /Pause/ }));
    expect(await within(nightly).findByRole('button', { name: /Resume/ })).toBeInTheDocument();
    expect(within(nightly).getByText('Paused')).toBeInTheDocument();

    await user.click(within(followUp).getByRole('button', { name: /Resume/ }));
    expect(await within(followUp).findByRole('button', { name: /Pause/ })).toBeInTheDocument();
    expect(api.calls('/api/v1/schedules/{id}/resume', 'POST')[0]?.params.id).toBe('44444444-4444-4444-8444-444444444402');

    await user.click(within(followUp).getByRole('button', { name: 'Cancel schedule' }));
    expect(api.calls('/api/v1/schedules/{id}/cancel', 'POST')).toHaveLength(0);
    await user.click(within(followUp).getByRole('button', { name: 'Yes, cancel for good' }));
    expect(await within(followUp).findByText('Cancelled')).toBeInTheDocument();
    expect(api.calls('/api/v1/schedules/{id}/cancel', 'POST')[0]?.body).toEqual({ reason: null });
    expect(within(followUp).queryByRole('button', { name: /Run now|Pause|Resume|Cancel schedule/ })).not.toBeInTheDocument();
  });

  it('shows upcoming runs and the run history with outcomes and reasons', async () => {
    const api = installMockApi();
    const schedule = makeSchedule();
    const occurrences: ScheduleOccurrence[] = [
      makeOccurrence(),
      makeOccurrence({
        id: '55555555-5555-4555-8555-555555555502',
        status: 'failed',
        attempts: 3,
        radar_scan_id: null,
        last_error: 'registry.npmjs.org timed out after 20 s',
      }),
      makeOccurrence({
        id: '55555555-5555-4555-8555-555555555503',
        status: 'skipped',
        attempts: 0,
        radar_scan_id: null,
        skip_reason: 'overlap: previous occurrence still in progress',
      }),
      makeOccurrence({
        id: '55555555-5555-4555-8555-555555555504',
        trigger: 'manual',
        radar_scan_id: null,
        work_order_key: 'WO-0042',
        target_kind: 'work_order_template',
      }),
    ];
    api
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/schedules', { data: [schedule] })
      .on('get', '/api/v1/schedules/{id}', {
        data: {
          ...schedule,
          upcoming_runs: ['2026-11-30T01:00:00Z', '2026-12-01T01:00:00Z'],
          occurrence_counts: { pending: 0, claimed: 0, succeeded: 2, failed: 1, skipped: 1, cancelled: 0 },
        },
      })
      .on('get', '/api/v1/schedules/{id}/occurrences', { data: occurrences, meta: { page: 1, per_page: 50, total: 4 } });

    const { user } = renderPage('/schedules');
    const card = await screen.findByRole('listitem', { name: 'Nightly dependency radar' });
    await user.click(within(card).getByRole('button', { name: 'Show run history' }));

    const history = await within(card).findByRole('region', { name: 'Run history' });
    expect(await within(history).findByRole('list', { name: 'Upcoming runs' })).toBeInTheDocument();
    expect(within(history).getByText(/2 succeeded · 1 failed · 1 skipped/)).toBeInTheDocument();
    const rows = await within(history).findAllByRole('row');
    expect(rows).toHaveLength(5);
    expect(within(history).getByText('registry.npmjs.org timed out after 20 s')).toBeInTheDocument();
    expect(within(history).getByText('overlap: previous occurrence still in progress')).toBeInTheDocument();
    expect(within(history).getByText('3/3')).toBeInTheDocument();
    expect(within(history).getByRole('link', { name: 'WO-0042' })).toHaveAttribute('href', '/work-orders/WO-0042');
    expect(within(history).getByRole('link', { name: /Radar scan 66666666/ })).toHaveAttribute('href', '/technology-radar');
    expect(within(history).getByText('Run now')).toBeInTheDocument();
    expect(api.calls('/api/v1/schedules/{id}/occurrences')[0]?.query.get('per_page')).toBe('50');
  });
});

function makeEntry(overrides: Partial<RadarEntry> = {}): RadarEntry {
  return {
    id: '77777777-7777-4777-8777-777777777701',
    company: fx.companyRefs.software,
    scan_id: '66666666-6666-4666-8666-666666666601',
    repository_key: 'aeos',
    ecosystem: 'npm',
    package_name: 'react',
    current_version: '19.3.1',
    latest_version: '19.3.1',
    current_released_at: '2026-10-01T00:00:00Z',
    latest_released_at: '2026-10-01T00:00:00Z',
    version_gap: 'none',
    ring: 'adopt',
    rationale: 'In use and current (19.3.1).',
    deprecated_message: null,
    used_in: [{ manifest: 'apps/manager-web/package.json', declared: '19.3.1', scope: 'dependencies' }],
    source_key: 'npm-registry',
    source_url: 'https://registry.npmjs.org/react',
    retrieved_at: T1,
    content_sha256: 'a'.repeat(64),
    freshness: 'fresh',
    age_days: 0,
    retired_at: null,
    retired_reason: null,
    created_at: T1,
    ...overrides,
  };
}

const scan: RadarScan = {
  id: '66666666-6666-4666-8666-666666666601',
  company: fx.companyRefs.software,
  repository_key: 'aeos',
  status: 'partial',
  schedule_occurrence_id: '55555555-5555-4555-8555-555555555501',
  started_at: T0,
  finished_at: T1,
  dependencies_found: 42,
  entries_recorded: 3,
  errors_count: 1,
  ring_counts: { adopt: 1, trial: 1, assess: 0, hold: 1 },
  recorded_by_principal_id: WORKER,
  created_at: T1,
};

function source(overrides: Partial<RadarSource> = {}): RadarSource {
  return {
    id: '88888888-8888-4888-8888-888888888801',
    company: fx.companyRefs.software,
    key: 'npm-registry',
    name: 'npm registry',
    kind: 'npm_registry',
    base_url: 'https://registry.npmjs.org',
    status: 'active',
    note: null,
    authorized_by_principal_id: OWNER,
    authorized_by_display: 'Product Owner',
    authorized_at: T0,
    retired_at: null,
    created_at: T0,
    ...overrides,
  };
}

describe('Technology Radar page', () => {
  it('groups entries by ring with freshness, evidence links and the latest report', async () => {
    const api = installMockApi();
    const entries: RadarEntry[] = [
      makeEntry(),
      makeEntry({
        id: '77777777-7777-4777-8777-777777777702',
        ecosystem: 'github',
        package_name: 'ruby/ruby',
        current_version: '3.4.13',
        latest_version: '4.0.10',
        version_gap: 'major',
        ring: 'trial',
        rationale: 'Major 4 has been released for more than 30 days; trial the upgrade.',
        source_key: 'github-releases',
        source_url: 'https://api.github.com/repos/ruby/ruby/releases?per_page=100',
      }),
      makeEntry({
        id: '77777777-7777-4777-8777-777777777703',
        package_name: 'left-pad',
        current_version: '1.3.0',
        latest_version: '1.3.0',
        ring: 'hold',
        rationale: 'The registry marks the latest version as deprecated.',
        deprecated_message: 'use String.prototype.padStart()',
        source_url: 'https://registry.npmjs.org/left-pad',
        freshness: 'stale',
        age_days: 12,
      }),
    ];
    const detail: RadarScanDetail = {
      ...scan,
      report: { errors: [{ ecosystem: 'rubygems', name: 'pundit', message: 'HTTP 503 Service Unavailable' }] },
      report_markdown: '# Technology Radar — aeos\n\n42 dependencies, 3 entries, 1 error.',
    };
    api
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/technology_radar/entries', { data: entries })
      .on('get', '/api/v1/technology_radar/scans', { data: [scan] })
      .on('get', '/api/v1/technology_radar/scans/{id}', { data: detail })
      .on('get', '/api/v1/technology_radar/sources', { data: [source()] });

    renderPage('/technology-radar');
    const adopt = await screen.findByRole('region', { name: 'Adopt ring' });
    const react = within(adopt).getByRole('listitem', { name: 'react (npm)' });
    expect(within(react).getByText('Fresh')).toBeInTheDocument();
    expect(within(react).getByText('19.3.1 → 19.3.1 · Up to date')).toBeInTheDocument();
    expect(within(react).getByRole('link', { name: /npm-registry/ })).toHaveAttribute('href', 'https://registry.npmjs.org/react');

    const trial = screen.getByRole('region', { name: 'Trial ring' });
    expect(within(trial).getByText('3.4.13 → 4.0.10 · Major behind')).toBeInTheDocument();
    expect(within(trial).getByRole('link', { name: /github-releases/ })).toHaveAttribute(
      'href',
      'https://api.github.com/repos/ruby/ruby/releases?per_page=100',
    );

    const hold = screen.getByRole('region', { name: 'Hold ring' });
    expect(within(hold).getByText('Stale · 12 days')).toBeInTheDocument();
    expect(within(hold).getByText(/Deprecated: use String\.prototype\.padStart/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Assess ring' })).getByText('No entries in this ring.')).toBeInTheDocument();

    const report = screen.getByRole('region', { name: 'Latest scan report' });
    expect(within(report).getByText('Partial')).toBeInTheDocument();
    expect(within(within(report).getByLabelText('Scan counts')).getByText('Dependencies found').closest('div')).toHaveTextContent('42');
    expect(await within(report).findByText(/42 dependencies, 3 entries, 1 error\./)).toBeInTheDocument();
    expect(within(report).getByText('rubygems pundit: HTTP 503 Service Unavailable')).toBeInTheDocument();

    const history = screen.getByRole('table', { name: 'Scan history' });
    expect(within(history).getByText('1/1/0/1')).toBeInTheDocument();
    expect(within(history).getByText('Schedule')).toBeInTheDocument();
  });

  it('says no scan has been recorded instead of showing entries when there is none', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/technology_radar/entries', { data: [] })
      .on('get', '/api/v1/technology_radar/scans', { data: [] })
      .on('get', '/api/v1/technology_radar/sources', { data: [] });

    renderPage('/technology-radar');
    expect(await screen.findByText('No radar scan has been recorded yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Scheduled Operations' })).toHaveAttribute('href', '/schedules');
    expect(screen.queryByRole('region', { name: 'Adopt ring' })).not.toBeInTheDocument();
    expect(await screen.findByText(/No source is authorized yet/)).toBeInTheDocument();
  });

  it('authorizes a source with the kind presets and retires it', async () => {
    const api = installMockApi();
    let sources: RadarSource[] = [];
    let posted: Record<string, unknown> | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-radar' })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/technology_radar/entries', { data: [] })
      .on('get', '/api/v1/technology_radar/scans', { data: [] })
      .on('get', '/api/v1/technology_radar/sources', () => ({ data: sources }))
      .on('post', '/api/v1/technology_radar/sources', ({ body }) => {
        posted = body as Record<string, unknown>;
        const created = source({
          id: '88888888-8888-4888-8888-888888888802',
          key: 'rubygems',
          name: 'RubyGems.org API',
          kind: 'rubygems_api',
          base_url: 'https://rubygems.org',
          note: 'public API',
        });
        sources = [created];
        return { data: created };
      })
      .on(
        'post',
        '/api/v1/technology_radar/sources/{id}/retire',
        () => {
          sources = sources.map((s) => ({ ...s, status: 'retired', retired_at: T1 }));
          return { data: sources[0] as RadarSource };
        },
        { status: 200 },
      );

    const { user } = renderPage('/technology-radar');
    const form = await screen.findByRole('form', { name: 'Authorize radar source' });
    await waitFor(() => expect(within(form).getByLabelText('Company')).not.toHaveValue(''));
    await user.selectOptions(within(form).getByLabelText('Company'), 'software');
    await user.selectOptions(within(form).getByLabelText('Kind'), 'rubygems_api');
    expect(within(form).getByLabelText('Key')).toHaveValue('rubygems');
    expect(within(form).getByLabelText('Base URL')).toHaveValue('https://rubygems.org');
    await user.type(within(form).getByLabelText('Note (optional)'), 'public API');
    await user.click(within(form).getByRole('button', { name: /Authorize source/ }));

    const list = await screen.findByRole('list', { name: 'Authorized sources' });
    expect(within(list).getByText('Active')).toBeInTheDocument();
    expect(posted).toEqual({
      company_key: 'software',
      key: 'rubygems',
      name: 'RubyGems.org API',
      kind: 'rubygems_api',
      base_url: 'https://rubygems.org',
      note: 'public API',
    });

    await user.click(within(list).getByRole('button', { name: 'Retire RubyGems.org API' }));
    expect(await within(list).findByText('Retired')).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /Retire/ })).not.toBeInTheDocument();
  });
});
