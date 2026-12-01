import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type {
  AllocationSuggestions,
  CustomerRequestDetail,
  CustomerRequestPlan,
  CustomerRequestSummary,
  CustomerRequestWorkItem,
  WorkOrderState,
  WorkOrderSummary,
} from '../api/types';
import { CustomerRequestDetailPage } from '../features/customers/CustomerRequestDetailPage';
import { CustomerRequestsPage } from '../features/customers/CustomerRequestsPage';
import * as fx from '../test/fixtures';
import { installMockApi, problem, type MockApi } from '../test/mockApi';

const T0 = '2026-11-29T09:00:00Z';
const T1 = '2026-11-29T10:00:00Z';
const AUTHOR_ID = '44444444-4444-4444-8444-444444444444';

const routes: RouteObject[] = [
  { path: '/customer-requests', Component: CustomerRequestsPage },
  { path: '/customer-requests/:key', Component: CustomerRequestDetailPage },
];

function renderAt(path: string) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user, router };
}

function baseApi(): MockApi {
  return installMockApi()
    .on('get', '/api/v1/csrf', { csrf_token: 'csrf-cr' })
    .on('get', '/api/v1/session', fx.session)
    .on('get', '/api/v1/companies', { data: fx.companies });
}

function workOrder(key: string, title: string, state: WorkOrderState, overrides: Partial<WorkOrderSummary> = {}): WorkOrderSummary {
  return {
    id: `11111111-1111-4111-8111-${key.replace('WO-', '').padStart(12, '0')}`,
    key,
    title,
    description: null,
    state,
    parent_work_order_id: '11111111-1111-4111-8111-000000000001',
    company: fx.companyRefs.software,
    requesting_company: null,
    requester_principal_id: AUTHOR_ID,
    responsible_org_unit: null,
    responsible_agent: null,
    required_capabilities: ['software.product'],
    risk_classification: 'low',
    data_classification: 'internal',
    retries_used: 0,
    rework_cycles_used: 0,
    delegation_depth: 1,
    deadline_at: null,
    deadline_overdue: false,
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

function workItem(ref: string, position: number, level: number, wo: WorkOrderSummary, deps: CustomerRequestWorkItem['dependencies'] = [], required = true): CustomerRequestWorkItem {
  return { ref, position, level, required, depends_on_refs: deps.map((d) => d.work_order_key), work_order: wo, work_order_visible: true, dependencies: deps };
}

function planItem(ref: string, title: string, dependsOn: string[] = [], extra: Partial<CustomerRequestPlan['items'][number]> = {}) {
  return {
    ref,
    title,
    description: null,
    company_key: null,
    required_capabilities: ['software.product'],
    acceptance_criteria: [{ id: 'AC-1', statement: `${title} verified`, verification: { method: 'manual_review', evidence: 'Reviewer report' } }],
    depends_on: dependsOn,
    required: true,
    responsible_org_unit_key: null,
    responsible_agent_handle: null,
    work_order_key: null,
    ...extra,
  };
}

function plan(overrides: Partial<CustomerRequestPlan> = {}): CustomerRequestPlan {
  return {
    id: '55555555-5555-4555-8555-555555555551',
    version: 1,
    status: 'approved',
    summary: 'Clarify, then build',
    items: [planItem('requirements', 'Clarify requirements'), planItem('build', 'Build the fix', ['requirements'])],
    digest: `sha256:${'a'.repeat(64)}`,
    revision_reason: null,
    supersedes_version: null,
    trigger_work_order_key: null,
    authored_by_principal_id: AUTHOR_ID,
    author_display: 'Business Analyst (agent)',
    author_kind: 'ai',
    decided_by_principal_id: fx.session.principal.id,
    decided_by_display: 'Morgan Lee',
    decided_at: T1,
    decision_note: null,
    work_order_keys: { requirements: 'WO-0002', build: 'WO-0003' },
    created_at: T0,
    ...overrides,
  };
}

function summary(overrides: Partial<CustomerRequestSummary> = {}): CustomerRequestSummary {
  return {
    id: '66666666-6666-4666-8666-666666666661',
    key: 'CR-0001',
    title: 'Monthly export times out',
    company: fx.companyRefs.software,
    requesting_company: null,
    requester_name: 'Dana Customer',
    requester_organization: 'Customer Co',
    priority: 'high',
    state: 'received',
    submitted_by_principal_id: AUTHOR_ID,
    parent_work_order_key: null,
    current_plan_version: null,
    draft_plan_version: null,
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

function detail(overrides: Partial<CustomerRequestDetail> = {}): CustomerRequestDetail {
  return {
    ...summary(),
    requester_contact: 'dana@customer.example',
    problem_statement: 'The monthly CSV export times out.',
    desired_outcome: 'Exports finish within 30 seconds.',
    constraints: ['No schema changes during quarter close'],
    attachments: [
      { label: 'Support ticket', reference: 'https://support.example/tickets/42' },
      { label: 'Suspicious', reference: 'javascript:alert(1)' },
    ],
    decline_reason: null,
    delivered_at: null,
    delivered_by_principal_id: null,
    delivery_note: null,
    customer_acceptance: null,
    customer_acceptance_note: null,
    customer_acceptance_recorded_at: null,
    parent_work_order: null,
    plans: [],
    work_items: [],
    rollup: {
      total: 0,
      required: 0,
      accepted_required: 0,
      delivered: 0,
      by_state: {},
      progress_percent: null,
      ready_for_delivery: false,
      derived_status: 'no_plan',
    },
    blockers: [],
    thresholds: { stale_run_minutes: 15, approval_pending_hours: 24 },
    events: [
      {
        id: '77777777-7777-4777-8777-777777777771',
        event: 'received',
        from_state: 'received',
        to_state: 'received',
        reason: null,
        data: {},
        actor_principal_id: AUTHOR_ID,
        actor_display: 'mgr',
        occurred_at: T0,
      },
    ],
    ...overrides,
  };
}

/** A request in delivery: requirements failed, build waits for it. */
function inDelivery(overrides: Partial<CustomerRequestDetail> = {}): CustomerRequestDetail {
  const requirements = workOrder('WO-0002', 'Clarify requirements', 'failed');
  const build = workOrder('WO-0003', 'Build the fix', 'approved');
  return detail({
    state: 'in_delivery',
    current_plan_version: 1,
    parent_work_order_key: 'WO-0001',
    parent_work_order: workOrder('WO-0001', 'Monthly export times out', 'draft', { parent_work_order_id: null, delegation_depth: 0 }),
    plans: [plan()],
    work_items: [
      workItem('requirements', 1, 0, requirements),
      workItem('build', 2, 1, build, [{ id: '88888888-8888-4888-8888-888888888881', kind: 'blocks', work_order_key: 'WO-0002', state: 'failed', satisfied: false }]),
    ],
    rollup: {
      total: 2,
      required: 2,
      accepted_required: 0,
      delivered: 0,
      by_state: { approved: 1, failed: 1 },
      progress_percent: 0,
      ready_for_delivery: false,
      derived_status: 'attention_needed',
    },
    blockers: [
      { kind: 'work_order_failed', severity: 'critical', work_order_key: 'WO-0002', detail: 'WO-0002 failed (retries used 0 of 2); retry it or revise the plan', since: T1 },
      { kind: 'dependency_not_delivered', severity: 'critical', work_order_key: 'WO-0003', detail: 'WO-0003 waits for WO-0002 (failed)', since: null },
    ],
    ...overrides,
  });
}

describe('Customer Requests (ADR-0025)', () => {
  it('lists requests, filters by state and takes in a new request', async () => {
    const api = baseApi()
      .on('get', '/api/v1/customer_requests', ({ query }) => {
        const all = [
          summary({ key: 'CR-0002', id: '66666666-6666-4666-8666-666666666662', state: 'analyzing', title: 'Add SSO', requesting_company: fx.companyRefs.media }),
          summary({ current_plan_version: 1, draft_plan_version: 2, state: 'in_delivery' }),
        ];
        const data = query.get('state') ? all.filter((r) => r.state === query.get('state')) : all;
        return { data, meta: { page: 1, per_page: 50, total: data.length } };
      })
      .on('post', '/api/v1/customer_requests', () => ({ data: summary({ key: 'CR-0003', title: 'New request' }) }));

    const { user } = renderAt('/customer-requests');
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole('link', { name: 'CR-0002' })).toHaveAttribute('href', '/customer-requests/CR-0002');
    expect(within(rows[0]!).getByText('for Media')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('v2 awaiting decision')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('State'), 'analyzing');
    await waitFor(() => expect(api.calls('/api/v1/customer_requests', 'GET').at(-1)?.query.get('state')).toBe('analyzing'));

    await user.click(screen.getByRole('button', { name: 'New request' }));
    await user.click(screen.getByRole('button', { name: 'Take in request' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Title must be at least 3 characters.');

    await user.type(screen.getByLabelText('Title'), 'New request');
    await user.type(screen.getByLabelText('Requester name'), 'Sam Requester');
    await user.type(screen.getByLabelText('Problem statement'), 'Reports are slow');
    await user.type(screen.getByLabelText('Desired outcome'), 'Reports load in 2 seconds');
    await user.type(screen.getByLabelText(/Constraints/), 'No downtime{enter}Keep the URL');
    await user.type(screen.getByLabelText(/Attachments/), 'Spec | https://docs.example/spec{enter}Meeting notes 12 May');
    await user.selectOptions(screen.getByLabelText('Priority'), 'urgent');
    await user.click(screen.getByRole('button', { name: 'Take in request' }));

    await waitFor(() => expect(api.calls('/api/v1/customer_requests', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/customer_requests', 'POST')[0]!.body).toEqual({
      company_key: 'software',
      requesting_company_key: null,
      title: 'New request',
      requester_name: 'Sam Requester',
      requester_contact: null,
      requester_organization: null,
      problem_statement: 'Reports are slow',
      desired_outcome: 'Reports load in 2 seconds',
      constraints: ['No downtime', 'Keep the URL'],
      attachments: [
        { label: 'Spec', reference: 'https://docs.example/spec' },
        { label: 'Meeting notes 12 May', reference: 'Meeting notes 12 May' },
      ],
      priority: 'urgent',
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Take in request' })).not.toBeInTheDocument());
  });

  it('shows the plan in dependency order, blockers and history; only http(s) attachments become links', async () => {
    baseApi().on('get', '/api/v1/customer_requests/{key}', { data: inDelivery() });
    renderAt('/customer-requests/CR-0001');

    expect(await screen.findByRole('heading', { level: 1, name: 'Monthly export times out' })).toBeInTheDocument();
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    const planTable = screen.getByRole('table', { name: 'Plan Work Orders' });
    const rows = within(planTable).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('link')[0]!.textContent)).toEqual(['WO-0002', 'WO-0003']);
    expect(within(rows[1]!).getByRole('list', { name: 'Dependencies of WO-0003' })).toHaveTextContent('WO-0002 · Failed (waiting)');

    const blockers = screen.getByRole('list', { name: 'Blockers' });
    expect(within(blockers).getAllByText('Critical')).toHaveLength(2);
    expect(within(blockers).getByText('Work Order failed')).toBeInTheDocument();
    expect(within(blockers).getByRole('link', { name: 'WO-0003' })).toHaveAttribute('href', '/work-orders/WO-0003');

    const attachments = screen.getByRole('list', { name: 'Attachments' });
    expect(within(attachments).getByRole('link', { name: 'Support ticket' })).toHaveAttribute('href', 'https://support.example/tickets/42');
    expect(within(attachments).queryByRole('link', { name: 'Suspicious' })).not.toBeInTheDocument();
    expect(within(attachments).getByText('javascript:alert(1)')).toBeInTheDocument();

    expect(screen.getByRole('table', { name: 'Plan versions' })).toHaveTextContent('Current plan');
    expect(screen.getByRole('list', { name: 'Request history' })).toHaveTextContent('Request received');
    expect(screen.getByRole('button', { name: 'Deliver to customer' })).toBeDisabled();
    expect(screen.getByText('0 of 2 required Work Orders accepted.')).toBeInTheDocument();
  });

  it('says when an item’s Work Order lives in a company the viewer cannot see instead of showing it unassigned', async () => {
    const base = inDelivery();
    const restricted = { ...base.work_items[1]!, work_order_visible: false };
    baseApi().on('get', '/api/v1/customer_requests/{key}', { data: { ...base, work_items: [base.work_items[0]!, restricted] } });
    renderAt('/customer-requests/CR-0001');

    const planTable = await screen.findByRole('table', { name: 'Plan Work Orders' });
    const rows = within(planTable).getAllByRole('row').slice(1);
    expect(within(rows[1]!).getByText('Not visible to you')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('Unassigned')).not.toBeInTheDocument();
    expect(within(rows[0]!).getByText('Unassigned')).toBeInTheDocument();
  });

  it('lets a person other than the author approve a draft plan, and only reject when they authored it', async () => {
    const draft = plan({ id: '55555555-5555-4555-8555-555555555552', version: 2, status: 'draft', decided_by_principal_id: null, decided_by_display: null, decided_at: null, work_order_keys: {} });
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: inDelivery({ plans: [draft, plan()], draft_plan_version: 2 }) })
      .on('post', '/api/v1/customer_requests/{key}/plans/{version}/decision', ({ body }) => ({
        data: { ...draft, status: (body as { decision: 'approved' | 'rejected' }).decision },
      }), { status: 200 });

    const { user } = renderAt('/customer-requests/CR-0001');
    const panel = (await screen.findByRole('heading', { name: 'Plan v2 awaiting a decision' })).closest('section')!;
    expect(within(panel).getByText(/Submitted by Business Analyst \(agent\) \(AI agent\)/)).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Decision note (optional)'), 'Scope agreed');
    await waitFor(() => expect(within(panel).getByRole('button', { name: 'Approve plan v2' })).toBeEnabled());
    await user.click(within(panel).getByRole('button', { name: 'Approve plan v2' }));
    await waitFor(() => expect(api.calls('/api/v1/customer_requests/{key}/plans/{version}/decision')).toHaveLength(1));
    const call = api.calls('/api/v1/customer_requests/{key}/plans/{version}/decision')[0]!;
    expect(call.params).toEqual({ key: 'CR-0001', version: '2' });
    expect(call.body).toEqual({ decision: 'approved', note: 'Scope agreed' });
    expect(screen.queryByRole('heading', { name: 'Revise the plan' })).not.toBeInTheDocument();
  });

  it('disables approval for the plan author', async () => {
    const draft = plan({ version: 2, status: 'draft', authored_by_principal_id: fx.session.principal.id, author_kind: 'human', author_display: 'Morgan Lee', decided_by_principal_id: null, decided_by_display: null, decided_at: null });
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: inDelivery({ plans: [draft, plan()] }) })
      .on('post', '/api/v1/customer_requests/{key}/plans/{version}/decision', { data: { ...draft, status: 'rejected' } }, { status: 200 });

    const { user } = renderAt('/customer-requests/CR-0001');
    expect(await screen.findByText(/You authored this plan, so another person must approve it/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve plan v2' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(api.calls('/api/v1/customer_requests/{key}/plans/{version}/decision')[0]?.body).toEqual({ decision: 'rejected', note: null }));
  });

  it('drafts a first plan with dependencies and acceptance criteria', async () => {
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: detail({ state: 'analyzing' }) })
      .on('post', '/api/v1/customer_requests/{key}/plans', ({ body }) => ({ data: plan({ status: 'draft', ...(body as object) }) }));

    const { user } = renderAt('/customer-requests/CR-0001');
    await user.click(await screen.findByRole('button', { name: 'Draft plan' }));
    const editor = screen.getByRole('form', { name: 'Plan editor' });
    await user.type(within(editor).getByLabelText('Plan summary'), 'Clarify then build');
    const first = within(editor).getByRole('group', { name: 'Plan item 1' });
    await user.clear(within(first).getByLabelText('Reference'));
    await user.type(within(first).getByLabelText('Reference'), 'requirements');
    await user.type(within(first).getByLabelText('Title'), 'Clarify requirements');
    await user.type(within(first).getByLabelText('Required capabilities'), 'software.product');
    await user.type(within(first).getByLabelText('Acceptance criteria'), 'Limits written down');
    await user.click(within(editor).getByRole('button', { name: 'Submit plan for approval' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Item requirements needs the evidence a reviewer must inspect.');
    await user.type(within(first).getByLabelText('Evidence the reviewer inspects'), 'Requirements document');

    await user.click(within(editor).getByRole('button', { name: /Add item/ }));
    const second = within(editor).getByRole('group', { name: 'Plan item 2' });
    await user.type(within(second).getByLabelText('Title'), 'Build the fix');
    await user.type(within(second).getByLabelText('Required capabilities'), 'software.product, software.qa');
    await user.type(within(second).getByLabelText('Depends on items'), 'requirements');
    await user.type(within(second).getByLabelText('Acceptance criteria'), 'Export under 30s{enter}No regressions');
    await user.selectOptions(within(second).getByLabelText('Verification method'), 'automated_test');
    await user.type(within(second).getByLabelText('Evidence the reviewer inspects'), 'CI report');
    await user.selectOptions(within(second).getByLabelText('Company'), 'media');
    await user.click(within(second).getByLabelText('Required for delivery'));
    await user.click(within(editor).getByRole('button', { name: 'Submit plan for approval' }));

    await waitFor(() => expect(api.calls('/api/v1/customer_requests/{key}/plans', 'POST')).toHaveLength(1));
    const body = api.calls('/api/v1/customer_requests/{key}/plans', 'POST')[0]!.body as { summary: string; items: Record<string, unknown>[]; trigger_work_order_key: unknown };
    expect(body.summary).toBe('Clarify then build');
    expect(body.trigger_work_order_key).toBeNull();
    expect(body.items[1]).toEqual({
      ref: 'item-2',
      title: 'Build the fix',
      description: null,
      company_key: 'media',
      required_capabilities: ['software.product', 'software.qa'],
      acceptance_criteria: [
        { id: 'AC-1', statement: 'Export under 30s', verification: { method: 'automated_test', evidence: 'CI report' } },
        { id: 'AC-2', statement: 'No regressions', verification: { method: 'automated_test', evidence: 'CI report' } },
      ],
      depends_on: ['requirements'],
      required: false,
      risk: { classification: 'low', domains: [] },
      responsible_org_unit_key: null,
      responsible_agent_handle: null,
      work_order_key: null,
    });
  });

  it('prefills a revision that replaces the failed child and carries the rest', async () => {
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: inDelivery() })
      .on('post', '/api/v1/customer_requests/{key}/plans', { data: plan({ version: 2, status: 'draft' }) });

    const { user } = renderAt('/customer-requests/CR-0001');
    await user.click(await screen.findByRole('button', { name: 'Revise plan' }));
    const editor = screen.getByRole('form', { name: 'Plan editor' });
    expect(within(within(editor).getByRole('group', { name: 'Plan item 1' })).getByText('New Work Order')).toBeInTheDocument();
    expect(within(within(editor).getByRole('group', { name: 'Plan item 2' })).getByText('Keeps WO-0003')).toBeInTheDocument();
    expect(within(editor).getByLabelText('Revision reason')).toHaveValue('WO-0002 failed');
    await user.click(within(editor).getByRole('button', { name: 'Submit plan for approval' }));

    await waitFor(() => expect(api.calls('/api/v1/customer_requests/{key}/plans', 'POST')).toHaveLength(1));
    const body = api.calls('/api/v1/customer_requests/{key}/plans', 'POST')[0]!.body as {
      revision_reason: string;
      trigger_work_order_key: string;
      items: { ref: string; work_order_key: string | null; depends_on: string[] }[];
    };
    expect(body.trigger_work_order_key).toBe('WO-0002');
    expect(body.revision_reason).toBe('WO-0002 failed');
    expect(body.items.map((item) => [item.ref, item.work_order_key, item.depends_on])).toEqual([
      ['requirements', null, []],
      ['build', 'WO-0003', ['requirements']],
    ]);
  });

  it('suggests an assignee from capabilities and workload and assigns them', async () => {
    const suggestions: AllocationSuggestions = {
      requested: ['software.product'],
      unmatched: [],
      company_key: 'software',
      suggestions: [
        {
          capability: { key: 'software.product', name: 'Product & Requirements', taxonomy_status: 'provisional' },
          recommended: {
            accountability: 'owner',
            company: { key: 'software', name: 'Software & Digital Systems' },
            org_unit: { key: 'software.product', name: 'Product & Requirements' },
            agent: { id: fx.agents.businessAnalyst.id, handle: 'software.product.product-manager', display_name: 'Priya PM', role_key: 'product-manager' },
            cross_company: false,
            workload: { open_work_orders: 0, active_runs: 0, org_unit_open_work_orders: 2 },
          },
          candidates: [],
        },
      ],
    };
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: inDelivery() })
      .on('get', '/api/v1/allocation/suggestions', { data: suggestions })
      .on('post', '/api/v1/work_orders/{key}/assignment', { data: workOrder('WO-0003', 'Build the fix', 'approved') }, { status: 200 });

    const { user } = renderAt('/customer-requests/CR-0001');
    await user.click(await screen.findByRole('button', { name: 'Suggest who should do WO-0003' }));
    expect(await screen.findByText('Priya PM')).toBeInTheDocument();
    expect(screen.getByText('0 open Work Orders · 0 active runs')).toBeInTheDocument();
    const lookup = api.calls('/api/v1/allocation/suggestions')[0]!;
    expect([lookup.query.get('capabilities'), lookup.query.get('company')]).toEqual(['software.product', 'software']);

    await user.click(screen.getByRole('button', { name: 'Assign Priya PM' }));
    await waitFor(() => expect(api.calls('/api/v1/work_orders/{key}/assignment')).toHaveLength(1));
    const assignment = api.calls('/api/v1/work_orders/{key}/assignment')[0]!;
    expect(assignment.params.key).toBe('WO-0003');
    expect(assignment.body).toEqual({ responsible_org_unit_key: 'software.product', responsible_agent_handle: 'software.product.product-manager' });
  });

  it('delivers when ready and records the customer asking for a revision', async () => {
    const ready = inDelivery({
      blockers: [],
      rollup: { total: 2, required: 2, accepted_required: 2, delivered: 0, by_state: { accepted: 2 }, progress_percent: 100, ready_for_delivery: true, derived_status: 'ready_for_delivery' },
    });
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: ready })
      .on('post', '/api/v1/customer_requests/{key}/delivery', { data: summary({ state: 'delivered' }) }, { status: 200 });

    const { user } = renderAt('/customer-requests/CR-0001');
    await user.type(await screen.findByLabelText('Delivery note (optional)'), 'Release 2026.12');
    await user.click(screen.getByRole('button', { name: 'Deliver to customer' }));
    await waitFor(() => expect(api.calls('/api/v1/customer_requests/{key}/delivery')[0]?.body).toEqual({ note: 'Release 2026.12' }));
  });

  it('records the customer revision request only with a note', async () => {
    const delivered = inDelivery({ state: 'delivered', delivered_at: T1, delivery_note: 'Release 2026.12', blockers: [] });
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: delivered })
      .on('post', '/api/v1/customer_requests/{key}/customer_acceptance', { data: summary({ state: 'in_delivery' }) }, { status: 200 });

    const { user } = renderAt('/customer-requests/CR-0001');
    await user.selectOptions(await screen.findByLabelText("Customer's answer"), 'revision_requested');
    const record = screen.getByRole('button', { name: "Record customer's answer" });
    expect(record).toBeDisabled();
    await user.type(screen.getByLabelText('What should change'), 'Add a progress indicator');
    await user.click(record);
    await waitFor(() =>
      expect(api.calls('/api/v1/customer_requests/{key}/customer_acceptance')[0]?.body).toEqual({
        decision: 'revision_requested',
        note: 'Add a progress indicator',
      }),
    );
  });

  it('starts analysis and declines only with a reason; server refusals are shown', async () => {
    const api = baseApi()
      .on('get', '/api/v1/customer_requests/{key}', { data: detail() })
      .on('post', '/api/v1/customer_requests/{key}/transitions', ({ body }) =>
        (body as { event: string }).event === 'start_analysis'
          ? problem(403, 'You are not permitted to perform this action')
          : { data: summary({ state: 'declined' }) },
        { status: 200 });

    const { user } = renderAt('/customer-requests/CR-0001');
    await user.click(await screen.findByRole('button', { name: 'Start analysis' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are not permitted to perform this action');

    await user.click(screen.getByRole('button', { name: 'Decline request' }));
    const confirm = screen.getByRole('button', { name: 'Confirm decline' });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Reason for declining'), 'Outside our catalogue');
    await user.click(confirm);
    await waitFor(() =>
      expect(api.calls('/api/v1/customer_requests/{key}/transitions').map((c) => c.body)).toEqual([
        { event: 'start_analysis' },
        { event: 'decline', reason: 'Outside our catalogue' },
      ]),
    );
  });
});
