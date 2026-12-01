import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type {
  AgentRunSummary,
  AgentSummary,
  Approval,
  CapabilityMatchResult,
  ExecutionBackend,
  ExecutionRequest,
  ExperienceEpisodeRecord,
  StandingApprovalPolicy,
  WorkOrderDetail,
  WorkOrderSummary,
  WorkOrderTransition,
} from '../api/types';
import { ApprovalsPage } from '../features/approvals/ApprovalsPage';
import { ConnectionsPage } from '../features/connections/ConnectionsPage';
import { WorkOrderDetailPage } from '../features/work/WorkOrderDetailPage';
import { WorkOrdersPage } from '../features/work/WorkOrdersPage';
import * as fx from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

const T0 = '2026-11-26T09:00:00Z';
const T1 = '2026-11-26T09:15:00Z';
const T2 = '2026-11-26T09:30:00Z';

const routes: RouteObject[] = [
  { path: '/work-orders', Component: WorkOrdersPage },
  { path: '/work-orders/:key', Component: WorkOrderDetailPage },
  { path: '/approvals', Component: ApprovalsPage },
  { path: '/connections', Component: ConnectionsPage },
];

function renderOperations(path: string) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, queryClient, user };
}

function makeWorkOrderSummary(overrides: Partial<WorkOrderSummary> = {}): WorkOrderSummary {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    key: 'WO-0001',
    title: 'Harden monthly report query',
    description: 'Eliminate statement timeout on monthly CSV export.',
    state: 'draft',
    parent_work_order_id: null,
    company: fx.companyRefs.software,
    requesting_company: null,
    requester_principal_id: '22222222-2222-4222-8222-222222222222',
    responsible_org_unit: {
      key: 'software.product-requirements',
      kind: 'department',
      name: 'Product & Requirements',
    },
    responsible_agent: fx.agents.businessAnalyst,
    required_capabilities: ['software.requirements-engineering'],
    risk_classification: 'medium',
    data_classification: 'internal',
    retries_used: 0,
    rework_cycles_used: 0,
    delegation_depth: 0,
    deadline_at: null,
    deadline_overdue: false,
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

function makeBackend(overrides: Partial<ExecutionBackend> = {}): ExecutionBackend {
  return {
    id: '33333333-3333-4333-8333-333333333331',
    key: 'claude-code-runner',
    contract: 'agent_session',
    provider: 'anthropic',
    integration: 'local_cli',
    availability_status: 'available',
    unattended_use: 'not_permitted',
    credential_boundary: 'runner_local',
    descriptor: {
      schema: 'aeos.execution-backend/v1',
      key: 'claude-code-runner',
      display_name: 'Claude Code Local Runner',
      contract: 'agent_session',
      provider: 'anthropic',
      execution_modes: ['interactive', 'headless'],
      availability: {
        status: 'available',
        reason: 'Verified local CLI installation on developer workstation.',
        verified_at: '2026-11-26',
        evidence: [],
      },
      terms: {
        unattended_use: 'not_permitted',
        notes: 'Subscription login is interactive only; use API backend for unattended automation.',
      },
    },
    created_at: T0,
    updated_at: T0,
    ...overrides,
  };
}

describe('operations UI (Work Orders, Approvals, AI Connections & Runners)', () => {
  it('WorkOrdersPage renders list, filters by state, and submits creation form', async () => {
    const api = installMockApi();
    const list: WorkOrderSummary[] = [
      makeWorkOrderSummary({
        id: '11111111-1111-4111-8111-111111111101',
        key: 'WO-0001',
        title: 'Harden monthly report query',
        state: 'draft',
        risk_classification: 'medium',
        data_classification: 'internal',
      }),
      makeWorkOrderSummary({
        id: '11111111-1111-4111-8111-111111111102',
        key: 'WO-0002',
        title: 'Audit billing webhook signature verification',
        state: 'running',
        risk_classification: 'high',
        data_classification: 'internal',
        retries_used: 1,
        rework_cycles_used: 0,
      }),
    ];

    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-wo-1' })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/work_orders', ({ query }) => {
        const state = query.get('state');
        const company = query.get('company');
        const filtered = list.filter(
          (wo) => (!state || wo.state === state) && (!company || wo.company.key === company),
        );
        return { data: filtered, meta: { page: 1, per_page: 50, total: filtered.length } };
      })
      .on('post', '/api/v1/work_orders', ({ body }) => {
        const payload = body as {
          company_key: string;
          title: string;
          description?: string;
          risk?: { classification?: WorkOrderSummary['risk_classification'] };
          required_capabilities?: string[];
        };
        const created = makeWorkOrderSummary({
          id: '11111111-1111-4111-8111-111111111103',
          key: 'WO-0003',
          title: payload.title,
          description: payload.description ?? null,
          state: 'draft',
          risk_classification: payload.risk?.classification ?? 'low',
          required_capabilities: payload.required_capabilities ?? [],
        });
        list.unshift(created);
        return { data: created };
      });

    const { user } = renderOperations('/work-orders');

    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'WO-0001' })).toHaveAttribute('href', '/work-orders/WO-0001');
    expect(screen.getByRole('link', { name: 'WO-0002' })).toHaveAttribute('href', '/work-orders/WO-0002');

    // Filter by state
    await user.selectOptions(screen.getByRole('combobox', { name: 'State' }), 'running');
    await waitFor(() => expect(api.calls('/api/v1/work_orders').at(-1)?.query.get('state')).toBe('running'));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2));
    expect(screen.getByText('Audit billing webhook signature verification')).toBeInTheDocument();
    expect(screen.queryByText('Harden monthly report query')).not.toBeInTheDocument();

    // Clear filter so newly created draft work order is visible
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3));

    // Open inline creation form and create a Work Order
    await user.click(screen.getByRole('button', { name: 'New Work Order' }));
    await user.type(screen.getByLabelText('Title'), 'Verify quarterly export retention policy');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Lead company' }), 'software');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Risk classification' }), 'high');
    expect(screen.getByRole('combobox', { name: 'Data classification' })).toHaveValue('internal');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Data classification' }), 'confidential');
    const budgetInput = screen.getByLabelText('Budget limit (USD)');
    await user.clear(budgetInput);
    await user.type(budgetInput, '125.50');
    await user.type(screen.getByLabelText('Description'), 'Enforce 90-day retention cap across exports.');
    await user.type(
      screen.getByLabelText('Required capability keys (optional)'),
      'software-architecture, qa-testing',
    );

    await user.click(screen.getByRole('button', { name: 'Create Work Order' }));

    await waitFor(() => expect(api.calls('/api/v1/work_orders', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/work_orders', 'POST')[0]?.body).toEqual({
      company_key: 'software',
      title: 'Verify quarterly export retention policy',
      description: 'Enforce 90-day retention cap across exports.',
      risk: { classification: 'high', domains: [] },
      data_classification: 'confidential',
      budget: { currency: 'USD', limit: '125.50' },
      required_capabilities: ['software-architecture', 'qa-testing'],
    });

    expect(await screen.findByRole('link', { name: 'WO-0003' })).toBeInTheDocument();
    expect(screen.getByText('Verify quarterly export retention policy')).toBeInTheDocument();
  });

  it('WorkOrderDetailPage displays requirements, transitions state, and cancels an active run', async () => {
    const api = installMockApi();
    const activeRun: AgentRunSummary = {
      id: '44444444-4444-4444-8444-444444444401',
      work_order_id: '11111111-1111-4111-8111-111111111102',
      work_order_key: 'WO-0002',
      company: fx.companyRefs.software,
      agent: fx.agents.businessAnalyst,
      backend_key: 'claude-code-runner',
      status: 'running',
      governing_risk: 'high',
      standards_lock_digest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      context_packet_digest: 'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      execution_metadata_digest: null,
      first_mutation_at: null,
      started_at: T1,
      ended_at: null,
      heartbeat_at: T1,
      last_evidence_event_id: null,
      created_at: T1,
    };

    const initialTransition: WorkOrderTransition = {
      id: '55555555-5555-4555-8555-555555555501',
      from_state: 'queued',
      to_state: 'running',
      event: 'start',
      reason: 'Runner picked up queued work order',
      reason_code: null,
      actor_principal_id: null,
      actor_display: 'Morgan Lee',
      correlation_id: '66666666-6666-4666-8666-666666666601',
      occurred_at: T1,
    };

    let detail: WorkOrderDetail = {
      ...makeWorkOrderSummary({
        id: '11111111-1111-4111-8111-111111111102',
        key: 'WO-0002',
        title: 'Audit billing webhook signature verification',
        state: 'running',
        risk_classification: 'high',
        data_classification: 'internal',
        retries_used: 1,
        rework_cycles_used: 0,
      }),
      requirements: [
        {
          id: 'REQ-1',
          statement: 'Verify HMAC-SHA256 webhook signatures in constant time before parsing payloads.',
          priority: 'must',
          source: 'policy',
        },
      ],
      acceptance_criteria: [
        {
          id: 'AC-1',
          statement: 'Forged signatures are rejected with HTTP 401 and logged to audit events.',
          requirement_ids: ['REQ-1'],
          verification: {
            method: 'automated_test',
            evidence: 'Integration test suite passing with forged and expired signature vectors.',
          },
        },
      ],
      deliverables: [],
      dependencies: [],
      budget: {
        currency: 'USD',
        limit: '75.00',
        token_limit: 200000,
        max_retries: 2,
        max_rework_cycles: 3,
        max_delegation_depth: 2,
        max_wall_clock_minutes: 45,
      },
      risk: {
        classification: 'high',
        domains: ['security', 'financial'],
        rationale: 'Payment webhook authentication boundary.',
      },
      data_classification_locked: false,
      approval_policy: {
        key: 'high-risk-independent',
        required_approvals: [],
        independent_review_required: true,
      },
      blocked_reason_code: null,
      transitions: [initialTransition],
      approvals: [],
      agent_runs: [activeRun],
    };

    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-wo-detail' })
      .on('get', '/api/v1/work_orders/{key}', () => ({ data: detail }))
      .on('get', '/api/v1/execution_backends', { data: [makeBackend()] })
      .on('post', '/api/v1/work_orders/{key}/transitions', ({ body }) => {
        const req = body as { event: string; reason?: string };
        const nextTransition: WorkOrderTransition = {
          id: '55555555-5555-4555-8555-555555555502',
          from_state: detail.state,
          to_state: 'review',
          event: req.event,
          reason: req.reason ?? null,
          reason_code: null,
          actor_principal_id: null,
          actor_display: 'Morgan Lee',
          correlation_id: '66666666-6666-4666-8666-666666666602',
          occurred_at: T2,
        };
        detail = {
          ...detail,
          state: 'review',
          transitions: [...detail.transitions, nextTransition],
        };
        return { data: { work_order: detail, transition: nextTransition } };
      })
      .on('post', '/api/v1/agent_runs', ({ body }) => {
        const req = body as { work_order_key: string; agent_handle: string; backend_key: string };
        const started: AgentRunSummary = {
          ...activeRun,
          id: '44444444-4444-4444-8444-444444444402',
          work_order_key: req.work_order_key,
          backend_key: req.backend_key,
          status: 'running',
          ended_at: null,
          created_at: T2,
          started_at: T2,
        };
        detail = { ...detail, agent_runs: [started, ...detail.agent_runs] };
        return { data: started };
      })
      .on('post', '/api/v1/agent_runs/{id}/cancel', ({ params }) => {
        const cancelled: AgentRunSummary = {
          ...activeRun,
          id: params.id ?? activeRun.id,
          status: 'cancelled',
          ended_at: T2,
        };
        detail = {
          ...detail,
          agent_runs: detail.agent_runs.map((run) => (run.id === cancelled.id ? cancelled : run)),
        };
        return { data: cancelled };
      });

    const { user } = renderOperations('/work-orders/WO-0002');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Audit billing webhook signature verification' }),
    ).toBeInTheDocument();
    const requirementsPanel = screen.getByRole('region', { name: 'Requirements' });
    expect(within(requirementsPanel).getByText('REQ-1')).toBeInTheDocument();
    expect(
      within(requirementsPanel).getByText(
        'Verify HMAC-SHA256 webhook signatures in constant time before parsing payloads.',
      ),
    ).toBeInTheDocument();
    const acceptancePanel = screen.getByRole('region', { name: 'Acceptance Criteria' });
    expect(within(acceptancePanel).getByText('AC-1')).toBeInTheDocument();
    expect(within(acceptancePanel).getByText('REQ-1')).toBeInTheDocument();
    expect(screen.getByText('75.00 USD')).toBeInTheDocument();
    expect(screen.getByText('Runner picked up queued work order')).toBeInTheDocument();

    // Cancel active agent run
    await user.click(screen.getByRole('button', { name: 'Cancel run' }));
    await waitFor(() => expect(api.calls('/api/v1/agent_runs/{id}/cancel', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/agent_runs/{id}/cancel', 'POST')[0]?.params.id).toBe(activeRun.id);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel run' })).not.toBeInTheDocument());
    expect(screen.getByText('Cancelled')).toBeInTheDocument();

    // Run lifecycle transition: running -> submit_for_review -> review
    await user.type(screen.getByLabelText('Transition note / reason (optional)'), 'All security vectors verified');
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));

    await waitFor(() => expect(api.calls('/api/v1/work_orders/{key}/transitions', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/work_orders/{key}/transitions', 'POST')[0]?.body).toEqual({
      event: 'submit_for_review',
      reason: 'All security vectors verified',
    });

    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
    expect(screen.getByText('All security vectors verified')).toBeInTheDocument();

    // Start a new Agent Run from the compact form
    await user.click(screen.getByRole('button', { name: 'Start Agent Run' }));
    await waitFor(() => expect(api.calls('/api/v1/agent_runs', 'POST')).toHaveLength(1));
    expect(api.calls('/api/v1/agent_runs', 'POST')[0]?.body).toEqual({
      work_order_key: 'WO-0002',
      agent_handle: fx.agents.businessAnalyst.handle,
      backend_key: 'claude-code-runner',
    });
    expect(await screen.findByRole('button', { name: 'Cancel run' })).toBeInTheDocument();
  });

  it('ApprovalsPage resolves a pending approval and shows server error on rejected self-approval', async () => {
    const api = installMockApi();
    const approvableId = '77777777-7777-4777-8777-777777777701';
    const selfAuthoredId = '77777777-7777-4777-8777-777777777702';

    let approvalList: Approval[] = [
      {
        id: approvableId,
        company_id: fx.companies[1]!.id,
        work_order_id: '11111111-1111-4111-8111-111111111101',
        work_order_key: 'WO-0001',
        subject_type: 'WorkManagement::WorkOrder',
        subject_id: '11111111-1111-4111-8111-111111111101',
        kind: 'before_execution',
        status: 'pending',
        independent_review_required: true,
        requested_by_principal_id: '22222222-2222-4222-8222-222222222221',
        author_principal_id: '22222222-2222-4222-8222-222222222221',
        resolved_by_principal_id: null,
      resolved_by_policy_id: null,
        resolution_note: null,
        requested_at: T0,
        resolved_at: null,
      },
      {
        id: selfAuthoredId,
        company_id: fx.companies[1]!.id,
        work_order_id: '11111111-1111-4111-8111-111111111102',
        work_order_key: 'WO-0002',
        subject_type: 'WorkManagement::WorkOrder',
        subject_id: '11111111-1111-4111-8111-111111111102',
        kind: 'before_execution',
        status: 'pending',
        independent_review_required: true,
        requested_by_principal_id: '22222222-2222-4222-8222-222222222299',
        author_principal_id: '22222222-2222-4222-8222-222222222299',
        resolved_by_principal_id: null,
      resolved_by_policy_id: null,
        resolution_note: null,
        requested_at: T1,
        resolved_at: null,
      },
    ];

    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-approvals' })
      .on('get', '/api/v1/work_orders', { data: [], meta: { page: 1, per_page: 50, total: 0 } })
      .on('get', '/api/v1/approvals', ({ query }) => {
        const status = query.get('status');
        return { data: status ? approvalList.filter((item) => item.status === status) : approvalList };
      })
      .on('post', '/api/v1/approvals/{id}/resolve', ({ params, body }) => {
        if (params.id === selfAuthoredId) {
          return problem(422, 'Approval cannot be resolved', {
            detail: 'independent review required: author cannot resolve their own approval',
          });
        }
        const payload = body as { status?: 'approved' | 'rejected'; decision?: 'approved' | 'rejected'; resolution_note?: string };
        const nextStatus = payload.status ?? payload.decision ?? 'approved';
        const resolved: Approval = {
          ...approvalList[0]!,
          status: nextStatus,
          resolution_note: payload.resolution_note ?? null,
          resolved_at: T2,
        };
        approvalList = approvalList.map((item) => (item.id === approvableId ? resolved : item));
        return { data: resolved };
      });

    const { user } = renderOperations('/approvals');

    expect(await screen.findByRole('link', { name: 'WO-0001' })).toHaveAttribute('href', '/work-orders/WO-0001');
    expect(screen.getAllByText('Independent review required')).toHaveLength(2);

    // 1. Trigger self-approval failure on WO-0002 card
    const wo2Card = screen.getByRole('link', { name: 'WO-0002' }).closest('li')!;
    await user.click(within(wo2Card).getByRole('button', { name: 'Approve' }));

    const alert = await within(wo2Card).findByRole('alert');
    expect(alert).toHaveTextContent('Approval cannot be resolved');
    expect(alert).toHaveTextContent('independent review required: author cannot resolve their own approval');

    // 2. Resolve WO-0001 approval with resolution note
    const wo1Card = screen.getByRole('link', { name: 'WO-0001' }).closest('li')!;
    await user.type(within(wo1Card).getByLabelText('Resolution note'), 'Independent review passed');
    await user.click(within(wo1Card).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(api.calls('/api/v1/approvals/{id}/resolve', 'POST')).toHaveLength(2));
    const approveCall = api.calls('/api/v1/approvals/{id}/resolve', 'POST')[1]!;
    expect(approveCall.params.id).toBe(approvableId);
    expect((approveCall.body as { resolution_note?: string }).resolution_note).toBe('Independent review passed');

    // WO-0001 leaves the Pending list once approved
    await waitFor(() => expect(screen.queryByRole('link', { name: 'WO-0001' })).not.toBeInTheDocument());

    // Switch to Approved filter tab and verify WO-0001 appears with its resolution note
    await user.click(screen.getByRole('button', { name: 'Approved' }));
    await waitFor(() => expect(api.calls('/api/v1/approvals').at(-1)?.query.get('status')).toBe('approved'));
    expect(await screen.findByRole('link', { name: 'WO-0001' })).toBeInTheDocument();
    expect(screen.getByText(/Independent review passed/)).toBeInTheDocument();
  });

  it('ConnectionsPage distinguishes agent_session vs model_execution with runner_local boundary and matches capabilities', async () => {
    const api = installMockApi();
    const agentSessionBackend = makeBackend();
    const modelExecutionBackend = makeBackend({
      id: '33333333-3333-4333-8333-333333333332',
      key: 'openai-responses-api',
      contract: 'model_execution',
      provider: 'openai',
      integration: 'provider_api',
      availability_status: 'available',
      unattended_use: 'permitted',
      credential_boundary: 'control_plane_secret_store',
      descriptor: {
        schema: 'aeos.execution-backend/v1',
        key: 'openai-responses-api',
        display_name: 'OpenAI Responses API',
        contract: 'model_execution',
        provider: 'openai',
        execution_modes: ['streaming', 'batch'],
        availability: {
          status: 'available',
          reason: 'Direct API key configured in secret store.',
          verified_at: '2026-11-26',
          evidence: [],
        },
        terms: {
          unattended_use: 'permitted',
          notes: 'Commercial API terms permit automated workloads.',
        },
      },
    });

    const matchResult: CapabilityMatchResult = {
      requested: ['software-architecture', 'qa-testing'],
      unmatched: ['qa-testing'],
      matches: [
        {
          capability: {
            key: 'software-architecture',
            name: 'Software Architecture',
            taxonomy_status: 'reviewed',
          },
          candidates: [
            {
              accountability: 'owner',
              company: { key: 'software', name: 'Software & Digital Systems' },
              org_unit: {
                key: 'software.solution-system-architecture',
                name: 'Solution & System Architecture',
              },
              agent: {
                id: fx.agents.solutionArchitect.id,
                handle: fx.agents.solutionArchitect.handle,
                display_name: fx.agents.solutionArchitect.display_name,
                role_key: 'solution-architect',
              },
            },
          ],
        },
      ],
    };

    api
      .on('get', '/api/v1/execution_backends', { data: [agentSessionBackend, modelExecutionBackend] })
      .on('get', '/api/v1/ai_connections', { data: [] })
      .on('get', '/api/v1/capabilities/match', { data: matchResult });

    const { user } = renderOperations('/connections');

    expect(await screen.findByText('Claude Code Local Runner')).toBeInTheDocument();
    expect(screen.getByText('OpenAI Responses API')).toBeInTheDocument();

    const byorCard = screen.getByText('Claude Code Local Runner').closest('li')!;
    expect(within(byorCard).getByText('Agent Session')).toBeInTheDocument();
    expect(within(byorCard).getByText('Runner-local (BYOR)')).toBeInTheDocument();
    expect(within(byorCard).getByText(/runner_local/)).toBeInTheDocument();
    expect(within(byorCard).getByText('Unattended not permitted')).toBeInTheDocument();

    const apiCard = screen.getByText('OpenAI Responses API').closest('li')!;
    expect(within(apiCard).getByText('Model Execution')).toBeInTheDocument();
    expect(within(apiCard).getByText('Control plane secret store')).toBeInTheDocument();
    expect(within(apiCard).getByText('Unattended permitted')).toBeInTheDocument();

    // Exercise Capability Matcher
    await user.type(screen.getByLabelText('Capability keys'), 'software-architecture, qa-testing');
    await user.click(screen.getByRole('button', { name: 'Match capabilities' }));

    await waitFor(() => expect(api.calls('/api/v1/capabilities/match')).toHaveLength(1));
    expect(api.calls('/api/v1/capabilities/match')[0]?.query.get('capabilities')).toBe(
      'software-architecture,qa-testing',
    );

    expect(await screen.findByText('Software Architecture')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Software & Digital Systems' })).toHaveAttribute(
      'href',
      '/organization/software',
    );
    expect(screen.getByRole('link', { name: 'Solution & System Architecture' })).toHaveAttribute(
      'href',
      '/organization/units/software.solution-system-architecture',
    );
    expect(screen.getByRole('link', { name: 'Solution Architect Agent' })).toHaveAttribute(
      'href',
      '/agents/software.solution-system-architecture.solution-architect',
    );
    expect(screen.getByText('Unmatched capability gaps:')).toBeInTheDocument();
    expect(screen.getByText('qa-testing')).toBeInTheDocument();
  });
});

describe('AI execution requests on the Work Order detail', () => {
  function approvedDetail(state: WorkOrderDetail['state']): WorkOrderDetail {
    return {
      ...makeWorkOrderSummary({ key: 'WO-0003', title: 'Round invoice discounts', state }),
      requirements: [],
      acceptance_criteria: [],
      deliverables: [],
      dependencies: [],
      budget: {},
      risk: { classification: 'low' },
      data_classification_locked: false,
      approval_policy: {},
      blocked_reason_code: null,
      transitions: [],
      approvals: [],
      agent_runs: [],
    } as WorkOrderDetail;
  }

  const handlesByRole: Record<string, string> = {
    'business-analyst': 'software.product-requirements.business-analyst',
    'solution-architect': 'software.solution-system-architecture.solution-architect',
    'backend-engineer': 'software.backend-api-database-engineering.backend-engineer',
    'qa-engineer': 'software.qa-test-automation-release.qa-engineer',
  };

  it('lets a person request execution of an approved Work Order and shows it waiting for a worker', async () => {
    const api = installMockApi();
    let requests: ExecutionRequest[] = [];
    let posted: { repository_key: string; agents: Record<string, string>; model: string | null } | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-exec' })
      .on('get', '/api/v1/work_orders/{key}', () => ({ data: approvedDetail('approved') }))
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/agents', ({ query }) =>
        fx.agentsPage([{ ...(fx.agentSummaries[0] as AgentSummary), handle: handlesByRole[query.get('role') ?? ''] ?? 'unknown' }]),
      )
      .on('get', '/api/v1/execution_requests', () => ({ data: requests }))
      .on('post', '/api/v1/work_orders/{key}/execution_requests', ({ body }) => {
        posted = body as typeof posted;
        const created = {
          id: '77777777-7777-4777-8777-777777777701',
          company: fx.companyRefs.software,
          work_order_id: '11111111-1111-4111-8111-111111111111',
          work_order_key: 'WO-0003',
          status: 'queued',
          repository_key: 'invoice-utils',
          agents: posted?.agents,
          model: 'sonnet',
          skip_experience: false,
          requested_by_principal_id: '22222222-2222-4222-8222-222222222222',
          claimed_by_principal_id: null,
          claimed_at: null,
          workflow_id: null,
          started_at: null,
          status_reason: null,
          created_at: T2,
        } as ExecutionRequest;
        requests = [created];
        return { data: created };
      });

    const { user } = renderOperations('/work-orders/WO-0003');
    const form = await screen.findByRole('form', { name: 'Request AI execution' });
    await waitFor(() => expect(within(form).getByLabelText('Independent QA')).toHaveValue(handlesByRole['qa-engineer']));

    await user.click(within(form).getByRole('button', { name: /Request AI execution/ }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(/registered on the workflow worker/);

    await user.type(within(form).getByLabelText('Repository key'), 'invoice-utils');
    await user.click(within(form).getByRole('button', { name: /Request AI execution/ }));

    expect(await screen.findByText('Waiting for a workflow worker')).toBeInTheDocument();
    expect(posted).toEqual({
      repository_key: 'invoice-utils',
      model: 'sonnet',
      skip_experience: false,
      agents: {
        business_analyst: handlesByRole['business-analyst'],
        architect: handlesByRole['solution-architect'],
        engineer: handlesByRole['backend-engineer'],
        qa: handlesByRole['qa-engineer'],
      },
    });
    expect(screen.queryByRole('form', { name: 'Request AI execution' })).not.toBeInTheDocument();
  });

  it('lets a person ask for a run without prior experience and shows that choice on the request', async () => {
    const api = installMockApi();
    let requests: ExecutionRequest[] = [];
    let posted: { skip_experience?: boolean } | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-exec' })
      .on('get', '/api/v1/work_orders/{key}', () => ({ data: approvedDetail('approved') }))
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/agents', ({ query }) =>
        fx.agentsPage([{ ...(fx.agentSummaries[0] as AgentSummary), handle: handlesByRole[query.get('role') ?? ''] ?? 'unknown' }]),
      )
      .on('get', '/api/v1/execution_requests', () => ({ data: requests }))
      .on('post', '/api/v1/work_orders/{key}/execution_requests', ({ body }) => {
        posted = body as typeof posted;
        const created = {
          id: '77777777-7777-4777-8777-777777777702',
          company: fx.companyRefs.software,
          work_order_id: '11111111-1111-4111-8111-111111111111',
          work_order_key: 'WO-0003',
          status: 'queued',
          repository_key: 'invoice-utils',
          agents: (body as { agents: ExecutionRequest['agents'] }).agents,
          model: 'sonnet',
          skip_experience: true,
          requested_by_principal_id: '22222222-2222-4222-8222-222222222222',
          claimed_by_principal_id: null,
          claimed_at: null,
          workflow_id: null,
          started_at: null,
          status_reason: null,
          created_at: T2,
        } as ExecutionRequest;
        requests = [created];
        return { data: created };
      });

    const { user } = renderOperations('/work-orders/WO-0003');
    const form = await screen.findByRole('form', { name: 'Request AI execution' });
    await waitFor(() => expect(within(form).getByLabelText('Independent QA')).toHaveValue(handlesByRole['qa-engineer']));
    const skip = within(form).getByRole('checkbox', { name: 'Run without prior experience' });
    expect(skip).not.toBeChecked();
    expect(skip).toHaveAccessibleDescription(/receive no verified lessons from earlier work/);
    await user.click(skip);
    await user.type(within(form).getByLabelText('Repository key'), 'invoice-utils');
    await user.click(within(form).getByRole('button', { name: /Request AI execution/ }));

    expect(await screen.findByText('Waiting for a workflow worker')).toBeInTheDocument();
    expect(posted).toMatchObject({ skip_experience: true });
    expect(screen.getByRole('list', { name: 'Execution requests' })).toHaveTextContent('without prior experience');
  });

  it('uses the Academy learner as the engineer even when their assigned role differs', async () => {
    const api = installMockApi();
    const learner = fx.agents.productManager;
    const order = approvedDetail('approved');
    order.academy_practice = { assignment_id: '88888888-8888-4888-8888-888888888801', learner, learner_eligible: true };
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-exec' })
      .on('get', '/api/v1/work_orders/{key}', { data: order })
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/agents', ({ query }) =>
        fx.agentsPage([{ ...(fx.agentSummaries[0] as AgentSummary), handle: handlesByRole[query.get('role') ?? ''] ?? 'unknown' }]),
      )
      .on('get', '/api/v1/execution_requests', { data: [] })
      .on('post', '/api/v1/work_orders/{key}/execution_requests', problem(422, 'Execution request rejected', { detail: 'Sandbox repository not found.' }));

    const { user } = renderOperations('/work-orders/WO-0003');
    const form = await screen.findByRole('form', { name: 'Request AI execution' });
    expect(within(form).getByText(/Engineer for this practice run is Product Manager Agent/)).toBeInTheDocument();
    expect(within(form).queryByLabelText('Engineer')).not.toBeInTheDocument();
    await waitFor(() => expect(within(form).getByLabelText('Independent QA')).toHaveValue(handlesByRole['qa-engineer']));
    await user.type(within(form).getByLabelText('Repository key'), 'practice-invoices');
    await user.click(within(form).getByRole('button', { name: /Request AI execution/ }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Sandbox repository not found.');
    expect(api.calls('/api/v1/work_orders/{key}/execution_requests', 'POST')[0]?.body).toMatchObject({ agents: { engineer: learner.handle } });
  });

  it('shows a company budget refusal from the server', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-exec' })
      .on('get', '/api/v1/work_orders/{key}', () => ({ data: approvedDetail('approved') }))
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/agents', ({ query }) =>
        fx.agentsPage([{ ...(fx.agentSummaries[0] as AgentSummary), handle: handlesByRole[query.get('role') ?? ''] ?? 'unknown' }]),
      )
      .on('get', '/api/v1/execution_requests', { data: [] })
      .on('post', '/api/v1/work_orders/{key}/execution_requests', problem(422, 'Company monthly budget exceeded', {
        detail: 'WO-0003 would exceed Software Co\'s monthly budget: 90.00 USD recorded since 2026-12-01 + 0.00 USD committed to 0 execution(s) in flight + 20.00 USD for this Work Order > 100.00 USD',
      }));

    const { user } = renderOperations('/work-orders/WO-0003');
    const form = await screen.findByRole('form', { name: 'Request AI execution' });
    await waitFor(() => expect(within(form).getByLabelText('Independent QA')).toHaveValue(handlesByRole['qa-engineer']));
    await user.type(within(form).getByLabelText('Repository key'), 'invoice-utils');
    await user.click(within(form).getByRole('button', { name: /Request AI execution/ }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(/would exceed Software Co's monthly budget/);
  });

  it('flags a Work Order whose deadline has passed', async () => {
    const api = installMockApi();
    const overdue = { ...approvedDetail('running'), deadline_at: '2026-11-25T17:00:00Z', deadline_overdue: true };
    api
      .on('get', '/api/v1/work_orders/{key}', { data: overdue })
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/execution_requests', { data: [] });
    renderOperations('/work-orders/WO-0003');
    expect(await screen.findByText(/^Overdue since/)).toBeInTheDocument();
    expect(screen.queryByText(/^Due /)).not.toBeInTheDocument();
  });

  it('explains that execution needs a human approval first', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/work_orders/{key}', () => ({ data: approvedDetail('ready') }))
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/execution_requests', { data: [] });
    renderOperations('/work-orders/WO-0003');
    expect(await screen.findByText(/once a person has approved this Work Order/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Request AI execution' })).not.toBeInTheDocument();
  });
});

describe('Standing approval policies on the Approvals page', () => {
  it('creates, lists and revokes a policy, and marks approvals it resolved', async () => {
    const api = installMockApi();
    let policies: StandingApprovalPolicy[] = [];
    let created: { company_key: string; expires_in_days: number; note: string | null } | null = null;
    const policyApproval = {
      id: '88888888-8888-4888-8888-888888888801', company_id: null, work_order_id: null, work_order_key: 'WO-0009',
      subject_type: 'WorkManagement::WorkOrder', subject_id: '88888888-8888-4888-8888-888888888802', kind: 'before_execution',
      status: 'approved', independent_review_required: true, requested_by_principal_id: null, author_principal_id: null,
      resolved_by_principal_id: '22222222-2222-4222-8222-222222222222', resolved_by_policy_id: '99999999-9999-4999-8999-999999999901',
      resolution_note: 'Approved by standing approval policy 99999999-9999-4999-8999-999999999901.', requested_at: T0, resolved_at: T0,
    } as Approval;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-policy' })
      .on('get', '/api/v1/work_orders', { data: [], meta: { page: 1, per_page: 50, total: 0 } })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/approvals', () => ({ data: [policyApproval] }))
      .on('get', '/api/v1/standing_approval_policies', () => ({ data: policies }))
      .on('post', '/api/v1/standing_approval_policies', ({ body }) => {
        created = body as typeof created;
        const policy = {
          id: '99999999-9999-4999-8999-999999999901', company: fx.companyRefs.software, approval_kind: 'before_execution', max_risk: 'low',
          note: created?.note ?? null, created_by_principal_id: '22222222-2222-4222-8222-222222222222', created_by_display: 'Independent Reviewer',
          expires_at: '2026-12-28T09:00:00Z', revoked_at: null, revoked_by_principal_id: null, active: true, created_at: T0,
        } as StandingApprovalPolicy;
        policies = [policy];
        return { data: policy };
      })
      .on('post', '/api/v1/standing_approval_policies/{id}/revoke', () => {
        policies = policies.map((p) => ({ ...p, active: false, revoked_at: T1, revoked_by_principal_id: p.created_by_principal_id }));
        return { data: policies[0] as StandingApprovalPolicy };
      });

    const { user } = renderOperations('/approvals?status=all');
    expect(await screen.findByText('Standing policy')).toBeInTheDocument();

    const form = await screen.findByRole('form', { name: 'Create standing approval policy' });
    await waitFor(() => expect(within(form).getByLabelText('Company')).not.toHaveValue(''));
    await user.selectOptions(within(form).getByLabelText('Company'), fx.companyRefs.software.key);
    await user.selectOptions(within(form).getByLabelText('Valid for'), '30');
    await user.type(within(form).getByLabelText('Note (optional)'), 'sandbox repositories');
    await user.click(within(form).getByRole('button', { name: /Create policy/ }));

    const list = await screen.findByRole('list', { name: 'Standing approval policies' });
    expect(within(list).getByText('Active')).toBeInTheDocument();
    expect(created).toEqual({ company_key: fx.companyRefs.software.key, expires_in_days: 30, note: 'sandbox repositories' });

    await user.click(within(list).getByRole('button', { name: 'Revoke' }));
    expect(await within(list).findByText('Revoked')).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
  });
});

describe('Work Orders awaiting review on the Approvals page', () => {
  it('lists Work Orders in review with their QA verdict, accepts one and sends one back for rework', async () => {
    const api = installMockApi();
    const accepted = makeWorkOrderSummary({ id: '11111111-1111-4111-8111-111111111111', key: 'WO-0001', title: 'Round invoice discounts', state: 'review' });
    const rejected = makeWorkOrderSummary({ id: '11111111-1111-4111-8111-111111111112', key: 'WO-0002', title: 'Reject out-of-range discounts', state: 'review', risk_classification: 'medium' });
    let inReview: WorkOrderSummary[] = [accepted, rejected];
    const episode = (workOrderId: string, outcome: ExperienceEpisodeRecord['outcome_status']): ExperienceEpisodeRecord => ({
      id: `${workOrderId.slice(0, -1)}9`, episode_id: workOrderId, version: 1, company_id: null, work_order_id: workOrderId,
      data_origin: 'production', governing_risk: 'low', outcome_status: outcome, visibility: 'company', classification: 'internal',
      digest: `sha256:${'a'.repeat(64)}`, recorded_at: T1, payload: {},
      data_rights: { retain_until: '2029-11-24', legal_hold: false, retention_expired: false, retention_expiry_recorded_at: null, reuse_consent_required: true, reuse_consent: false, consent_basis: null, consent_decided_by_principal_id: null, consent_decided_at: null },
    });
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-review' })
      .on('get', '/api/v1/approvals', { data: [] })
      .on('get', '/api/v1/standing_approval_policies', { data: [] })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/work_orders', ({ query }) => {
        const filtered = inReview.filter((wo) => !query.get('state') || wo.state === query.get('state'));
        return { data: filtered, meta: { page: 1, per_page: 50, total: filtered.length } };
      })
      .on('get', '/api/v1/experience/episodes', ({ query }) => ({
        data: [episode(query.get('work_order_id') ?? '', query.get('work_order_id') === accepted.id ? 'accepted' : 'rejected')],
      }))
      .on('post', '/api/v1/work_orders/{key}/transitions', ({ params, body }) => {
        const { event } = body as { event: string };
        if (params.key === 'WO-0002' && event === 'accept') {
          return problem(422, 'Transition not allowed', { detail: 'independent review required: author cannot accept their own work' });
        }
        const current = inReview.find((wo) => wo.key === params.key)!;
        const toState: WorkOrderSummary['state'] = event === 'accept' ? 'accepted' : 'rework_required';
        inReview = inReview.filter((wo) => wo.key !== params.key);
        const transition: WorkOrderTransition = {
          id: '55555555-5555-4555-8555-555555555509', from_state: 'review', to_state: toState, event, reason: null, reason_code: null,
          actor_principal_id: null, actor_display: 'Independent Reviewer', correlation_id: null, occurred_at: T2,
        };
        return { data: { work_order: { ...current, state: toState }, transition } };
      });

    const { user } = renderOperations('/approvals');
    const queue = await screen.findByRole('list', { name: 'Work Orders awaiting review' });
    const wo1 = within(queue).getByRole('link', { name: 'WO-0001' }).closest('li')!;
    const wo2 = within(queue).getByRole('link', { name: 'WO-0002' }).closest('li')!;
    expect(await within(wo1).findByText('QA accepted')).toBeInTheDocument();
    expect(await within(wo2).findByText('QA rejected')).toBeInTheDocument();
    expect(within(wo2).getByText(/Independent QA rejected this revision/)).toBeInTheDocument();

    // The server's independent-review refusal is shown on the card.
    await user.click(within(wo2).getByRole('button', { name: 'Accept' }));
    expect(await within(wo2).findByRole('alert')).toHaveTextContent('author cannot accept their own work');

    await user.click(within(wo1).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(within(queue).queryByRole('link', { name: 'WO-0001' })).not.toBeInTheDocument());

    await user.click(within(wo2).getByRole('button', { name: 'Request rework' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Work Orders awaiting review' })).not.toBeInTheDocument());

    const calls = api.calls('/api/v1/work_orders/{key}/transitions', 'POST').map((c) => [c.params.key, (c.body as { event: string; reason: string | null }).event, (c.body as { reason: string | null }).reason]);
    expect(calls).toEqual([
      ['WO-0002', 'accept', null],
      ['WO-0001', 'accept', null],
      ['WO-0002', 'request_rework', 'Independent QA rejected the revision.'],
    ]);
  });
});

describe('Data classification on the Work Order detail (ADR-0040)', () => {
  function detail(overrides: Partial<WorkOrderDetail> = {}): WorkOrderDetail {
    return {
      ...makeWorkOrderSummary({ key: 'WO-0004', title: 'Reconcile customer invoices', state: 'draft' }),
      requirements: [],
      acceptance_criteria: [],
      deliverables: [],
      dependencies: [],
      budget: {},
      risk: { classification: 'medium' },
      data_classification_locked: false,
      approval_policy: {},
      transitions: [],
      approvals: [],
      agent_runs: [],
      ...overrides,
    } as WorkOrderDetail;
  }

  it('lets a person change the classification with a reason before approval and shows server refusals', async () => {
    const api = installMockApi();
    let current = detail();
    let refuse = true;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-classify' })
      .on('get', '/api/v1/work_orders/{key}', () => ({ data: current }))
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/execution_requests', { data: [] })
      .on('post', '/api/v1/work_orders/{key}/data_classification', ({ body }) => {
        if (refuse) {
          refuse = false;
          return problem(403, 'Forbidden', { detail: 'Only a person with manage rights may reclassify work.' });
        }
        const req = body as { data_classification: WorkOrderSummary['data_classification'] };
        current = { ...current, data_classification: req.data_classification };
        return { data: current };
      });

    const { user } = renderOperations('/work-orders/WO-0004');
    const panel = await screen.findByRole('region', { name: 'Data classification' });
    expect(screen.getByText('Internal data')).toBeInTheDocument();
    expect(within(panel).getByRole('combobox', { name: 'New classification' })).toHaveValue('internal');
    const submit = within(panel).getByRole('button', { name: 'Change classification' });
    expect(submit).toBeDisabled();

    await user.selectOptions(within(panel).getByRole('combobox', { name: 'New classification' }), 'confidential');
    await user.click(submit);
    expect(within(panel).getByRole('alert')).toHaveTextContent(/reason/);
    expect(api.calls('/api/v1/work_orders/{key}/data_classification', 'POST')).toHaveLength(0);

    await user.type(within(panel).getByLabelText('Reason'), 'Customer invoices are confidential');
    await user.click(submit);
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Only a person with manage rights may reclassify work.');

    await user.click(submit);
    await waitFor(() => expect(api.calls('/api/v1/work_orders/{key}/data_classification', 'POST')).toHaveLength(2));
    expect(api.calls('/api/v1/work_orders/{key}/data_classification', 'POST')[1]?.body).toEqual({
      data_classification: 'confidential',
      reason: 'Customer invoices are confidential',
    });
    expect(await screen.findByText('Confidential data')).toBeInTheDocument();
  });

  it('shows the classification as locked once execution is approved', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-locked' })
      .on('get', '/api/v1/work_orders/{key}', {
        data: detail({ state: 'approved', data_classification: 'restricted', data_classification_locked: true }),
      })
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/execution_requests', { data: [] });

    renderOperations('/work-orders/WO-0004');
    const panel = await screen.findByRole('region', { name: 'Data classification' });
    expect(within(panel).getByText('Restricted')).toBeInTheDocument();
    expect(within(panel).getByText(/Locked: execution was approved/)).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Change classification' })).not.toBeInTheDocument();
    expect(api.calls('/api/v1/work_orders/{key}/data_classification', 'POST')).toHaveLength(0);
  });
});
