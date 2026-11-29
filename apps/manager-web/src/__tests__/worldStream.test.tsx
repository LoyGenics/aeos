import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient, queryKeys, useWorldProjection, WORLD_PROJECTION_POLL_MS } from '../api/queries';
import type { VisualStateProjection } from '../api/types';
import { installMockApi } from '../test/mockApi';

const ENTERPRISE_ID = '01950000-0000-7000-8000-000000000001';
const AGENT_ID = '01950000-0000-7000-8000-000000000102';
const EXECUTION_ID = '01950000-0000-7000-8000-000000000401';
const WORK_ORDER_ID = '01950000-0000-7000-8000-000000000202';
const EVIDENCE_ID = '01950000-0000-7000-8000-000000000301';

function projection(overrides: Partial<VisualStateProjection> = {}): VisualStateProjection {
  return {
    schema: 'aeos.visual-state-projection/v1',
    enterprise_id: ENTERPRISE_ID,
    projected_at: '2026-11-28T05:00:00Z',
    stream_cursor: 'cursor-1',
    stream_health: 'connected',
    staleness_threshold_seconds: 120,
    data_origin: 'production',
    demo_banner_required: false,
    agents: [
      {
        agent_id: AGENT_ID,
        agent_handle: 'software.product-requirements.business-analyst',
        operational_state: 'no_activity_recorded',
        visual_state: 'idle',
        active_work_order_id: null,
        active_execution_id: null,
        last_evidence_event_id: null,
        last_evidence_at: null,
        evidence_stale: false,
        location_id: 'loc-unit-software.product-requirements',
      },
    ],
    interactions: [],
    event_mapping_rules: [{ event_type: 'agent_run.started', target_visual_state: 'working', requires_evidence: true }],
    ...overrides,
  };
}

const RUNNING = projection({
  projected_at: '2026-11-28T05:00:04Z',
  stream_cursor: 'cursor-2',
  agents: [
    {
      agent_id: AGENT_ID,
      agent_handle: 'software.product-requirements.business-analyst',
      operational_state: 'running',
      visual_state: 'working',
      active_work_order_id: WORK_ORDER_ID,
      active_execution_id: EXECUTION_ID,
      last_evidence_event_id: EVIDENCE_ID,
      last_evidence_at: '2026-11-28T05:00:03Z',
      evidence_stale: false,
      location_id: 'loc-unit-software.product-requirements',
    },
  ],
});

/** Minimal EventSource stand-in: records instances and lets tests emit events. */
class FakeEventSource extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readyState = FakeEventSource.CONNECTING;
  closed = false;

  constructor(url: string) {
    super();
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  open() {
    this.readyState = FakeEventSource.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  push(type: string, data: unknown) {
    this.dispatchEvent(new MessageEvent(type, { data: typeof data === 'string' ? data : JSON.stringify(data) }));
  }

  fail(readyState: number) {
    this.readyState = readyState;
    this.dispatchEvent(new Event('error'));
  }

  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
}

function setup() {
  const api = installMockApi();
  api.on('get', '/api/v1/world/projection', { data: projection() });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const view = renderHook(() => useWorldProjection(), { wrapper });
  const query = () => queryClient.getQueryCache().find({ queryKey: queryKeys.worldProjection({}) });
  const pollInterval = () => query()?.observers[0]?.options.refetchInterval;
  return { api, queryClient, view, pollInterval };
}

describe('Living World projection stream (ADR-0015)', () => {
  it('writes pushed projections into the query cache and stops polling while the stream is open', async () => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    const { view, pollInterval } = setup();

    await waitFor(() => expect(view.result.current.data?.stream_cursor).toBe('cursor-1'));
    const source = FakeEventSource.instances[0];
    expect(source?.url).toBe('/api/v1/world/stream');
    expect(pollInterval()).toBe(WORLD_PROJECTION_POLL_MS);

    act(() => source?.open());
    await waitFor(() => expect(pollInterval()).toBe(false));

    act(() => source?.push('projection', { data: RUNNING }));
    await waitFor(() => expect(view.result.current.data?.stream_cursor).toBe('cursor-2'));
    expect(view.result.current.data?.agents[0]?.operational_state).toBe('running');

    // Malformed or foreign payloads never overwrite recorded state.
    act(() => source?.push('projection', '{not json'));
    act(() => source?.push('projection', { data: { schema: 'something-else', agents: [] } }));
    expect(view.result.current.data?.stream_cursor).toBe('cursor-2');

    view.unmount();
    expect(source?.closed).toBe(true);
  });

  it('polls while reconnecting and falls back to polling when the server refuses the stream', async () => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    const { view, pollInterval } = setup();
    await waitFor(() => expect(view.result.current.data).toBeDefined());
    const source = FakeEventSource.instances[0];

    act(() => source?.open());
    await waitFor(() => expect(pollInterval()).toBe(false));

    // Bounded server lifetime elapsed: EventSource reconnects on its own.
    act(() => source?.fail(FakeEventSource.CONNECTING));
    await waitFor(() => expect(pollInterval()).toBe(WORLD_PROJECTION_POLL_MS));
    act(() => source?.open());
    await waitFor(() => expect(pollInterval()).toBe(false));

    // 401/403/422 or a non-stream response: EventSource gives up.
    act(() => source?.fail(FakeEventSource.CLOSED));
    await waitFor(() => expect(pollInterval()).toBe(WORLD_PROJECTION_POLL_MS));
  });

  it('polls every 15 s when EventSource is not available', async () => {
    vi.stubGlobal('EventSource', undefined);
    const { api, view, pollInterval } = setup();
    await waitFor(() => expect(view.result.current.data?.stream_cursor).toBe('cursor-1'));
    expect(pollInterval()).toBe(WORLD_PROJECTION_POLL_MS);
    expect(api.requests.filter((r) => r.path === '/api/v1/world/projection')).toHaveLength(1);
  });
});
