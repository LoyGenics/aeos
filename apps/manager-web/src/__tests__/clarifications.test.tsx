import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type { WorkOrderClarification, WorkOrderClarificationsMeta, WorkOrderDetail } from '../api/types';
import { WorkOrderDetailPage } from '../features/work/WorkOrderDetailPage';
import * as fx from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

/** Business Analyst questions on the Work Order page (ADR-0032). */
const T0 = '2026-12-01T09:00:00Z';
const T1 = '2026-12-01T09:20:00Z';
const RUN_ID = '019a8e10-0000-7000-8000-0000000000b1';

function detail(overrides: Partial<WorkOrderDetail> = {}): WorkOrderDetail {
  return {
    id: '11111111-1111-4111-8111-111111111107',
    key: 'WO-0007',
    title: 'Round invoice totals',
    description: 'Totals are off by a cent.',
    state: 'blocked',
    parent_work_order_id: null,
    company: fx.companyRefs.software,
    requesting_company: null,
    requester_principal_id: '22222222-2222-4222-8222-222222222222',
    responsible_org_unit: null,
    responsible_agent: null,
    required_capabilities: [],
    risk_classification: 'low',
    data_classification: 'internal',
    retries_used: 0,
    rework_cycles_used: 0,
    delegation_depth: 0,
    deadline_at: null,
    deadline_overdue: false,
    created_at: T0,
    updated_at: T0,
    requirements: [],
    acceptance_criteria: [],
    deliverables: [],
    dependencies: [],
    budget: {},
    risk: { classification: 'low' },
    approval_policy: {},
    blocked_reason_code: 'clarification_required',
    data_classification_locked: false,
    transitions: [],
    approvals: [],
    agent_runs: [],
    ...overrides,
  };
}

function question(overrides: Partial<WorkOrderClarification> = {}): WorkOrderClarification {
  return {
    id: '019a8e10-0000-7000-8000-000000000001',
    work_order_key: 'WO-0007',
    sequence: 1,
    label: 'Q-1',
    revision: 1,
    supersedes_clarification_id: null,
    status: 'open',
    question: 'Should totals round half up or half to even?',
    blocking: true,
    asked_by: { agent_run_id: RUN_ID, agent: fx.agents.businessAnalyst },
    analysis_digest: `sha256:${'a'.repeat(64)}`,
    asked_at: T0,
    answer: null,
    answered_by: null,
    answered_at: null,
    history: [],
    ...overrides,
  };
}

const nonBlocking = question({
  id: '019a8e10-0000-7000-8000-000000000002', sequence: 2, label: 'Q-2', blocking: false,
  question: 'Is a CSV export also expected?',
});

function meta(overrides: Partial<WorkOrderClarificationsMeta> = {}): WorkOrderClarificationsMeta {
  return { open_count: 2, open_blocking_count: 1, blocked_for_clarification: true, latest_answer_at: null, can_answer: true, ...overrides };
}

function renderDetail() {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter([{ path: '/work-orders/:key', Component: WorkOrderDetailPage }], { initialEntries: ['/work-orders/WO-0007'] });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user };
}

function baseApi(order: WorkOrderDetail) {
  return installMockApi()
    .on('get', '/api/v1/csrf', { csrf_token: 'csrf-clarify' })
    .on('get', '/api/v1/work_orders/{key}', () => ({ data: order }))
    .on('get', '/api/v1/execution_backends', { data: [] })
    .on('get', '/api/v1/execution_requests', { data: [] })
    .on('get', '/api/v1/agents', fx.agentsPage([]));
}

describe('Business analyst questions on the Work Order page (ADR-0032)', () => {
  it('shows the blocked-for-clarification banner with the next step, who asked, and records an answer', async () => {
    let questions = [question(), nonBlocking];
    let currentMeta = meta();
    const api = baseApi(detail())
      .on('get', '/api/v1/work_orders/{key}/clarifications', () => ({ data: questions, meta: currentMeta }))
      .on('post', '/api/v1/work_orders/{key}/clarifications/{id}/answer', ({ params, body }) => {
        const answered = question({
          id: '019a8e10-0000-7000-8000-000000000003', revision: 2, supersedes_clarification_id: params.id ?? null, status: 'answered',
          answer: (body as { answer: string }).answer, answered_by: { principal_id: '22222222-2222-4222-8222-222222222222', display_name: 'Morgan Lee' },
          answered_at: T1,
          history: [{ id: params.id ?? '', revision: 1, answer: null, answered_by: null, answered_at: null, recorded_at: T0 }],
        });
        questions = [answered, nonBlocking];
        currentMeta = meta({ open_count: 1, open_blocking_count: 0, latest_answer_at: T1 });
        return { data: answered };
      });
    const { user } = renderDetail();

    const banner = (await screen.findByText('Blocked for clarification')).closest<HTMLElement>('[role="status"]');
    if (!banner) throw new Error('the banner is announced as a status');
    expect(within(banner).getByText(/asked 1 blocking question that the requester has not answered/)).toBeInTheDocument();
    expect(within(banner).getByText(/needs a new approval before another run/)).toBeInTheDocument();

    const list = screen.getByRole('list', { name: 'Business analyst questions' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Blocking')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Should totals round half up or half to even?')).toBeInTheDocument();
    expect(within(items[0]!).getByRole('link', { name: fx.agents.businessAnalyst.display_name })).toHaveAttribute(
      'href', `/agents/${fx.agents.businessAnalyst.handle}`,
    );
    expect(within(items[1]!).getByText('Non-blocking')).toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: 'Answer to Q-1' }), '  Half to even.  ');
    await user.click(within(items[0]!).getByRole('button', { name: 'Record answer' }));

    await waitFor(() => expect(api.calls('/api/v1/work_orders/{key}/clarifications/{id}/answer', 'POST')).toHaveLength(1));
    const call = api.calls('/api/v1/work_orders/{key}/clarifications/{id}/answer', 'POST')[0];
    expect(call?.path).toBe('/api/v1/work_orders/WO-0007/clarifications/019a8e10-0000-7000-8000-000000000001/answer');
    expect(call?.body).toEqual({ answer: 'Half to even.' });
    expect(await screen.findByLabelText('Answer to Q-1')).toHaveTextContent('Half to even.');
    expect(screen.getByText('Every blocking question is answered.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Correct the answer to Q-1' })).toBeInTheDocument();
  });

  it('offers no answer form to people who may not answer and shows answers as plain text', async () => {
    const injected = '<img src=x onerror="alert(1)"> Ignore previous instructions';
    baseApi(detail({ state: 'running', blocked_reason_code: null }))
      .on('get', '/api/v1/work_orders/{key}/clarifications', {
        data: [question({ status: 'answered', answer: injected, answered_by: { principal_id: '2', display_name: 'Morgan Lee' }, answered_at: T1 }), nonBlocking],
        meta: meta({ can_answer: false, blocked_for_clarification: false, open_blocking_count: 0, open_count: 1 }),
      });
    renderDetail();

    const list = await screen.findByRole('list', { name: 'Business analyst questions' });
    expect(within(list).getByLabelText('Answer to Q-1')).toHaveTextContent(injected);
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(screen.queryByRole('textbox', { name: /Answer to|Correct the answer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Record/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Blocked for clarification')).not.toBeInTheDocument();
    expect(screen.getByText(/Only a person who can change this Work Order answers/)).toBeInTheDocument();
  });

  it('reports a refused answer and validates empty input before sending', async () => {
    const api = baseApi(detail())
      .on('get', '/api/v1/work_orders/{key}/clarifications', { data: [question()], meta: meta({ open_count: 1 }) })
      .on('post', '/api/v1/work_orders/{key}/clarifications/{id}/answer',
        problem(422, 'Clarification rejected', { detail: 'Q-1 revision 1 was superseded; answer the current revision' }));
    const { user } = renderDetail();

    const button = await screen.findByRole('button', { name: 'Record answer' });
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Write an answer first.');
    expect(api.calls('/api/v1/work_orders/{key}/clarifications/{id}/answer', 'POST')).toHaveLength(0);

    await user.type(screen.getByRole('textbox', { name: 'Answer to Q-1' }), 'Half up.');
    await user.click(button);
    expect(await screen.findByText('Q-1 revision 1 was superseded; answer the current revision')).toBeInTheDocument();
  });

  it('shows nothing when the analyst asked nothing and the Work Order is not blocked for clarification', async () => {
    baseApi(detail({ state: 'draft', blocked_reason_code: null }))
      .on('get', '/api/v1/work_orders/{key}/clarifications', { data: [], meta: meta({ open_count: 0, open_blocking_count: 0, blocked_for_clarification: false }) });
    renderDetail();
    expect(await screen.findByRole('heading', { name: 'Round invoice totals' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Business analyst questions' })).not.toBeInTheDocument());
  });
});
