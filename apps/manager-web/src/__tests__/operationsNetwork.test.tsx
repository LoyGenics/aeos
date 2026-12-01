import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type {
  AgentRunSummary,
  OperationsGraph,
  OrganizationChangeEvent,
  VisualStateProjection,
  WorkOrderInvestigation,
  WorkOrderSummary,
  WorkOrderTrace,
  WorldScene,
} from '../api/types';
import { WorkOrderTracePanel } from '../features/world/WorkOrderTracePanel';
import { WorldDualViewPage } from '../features/world/WorldDualViewPage';
import { companies, companyRefs } from '../test/fixtures';
import { installMockApi, type MockApi } from '../test/mockApi';

const ENTERPRISE_ID = '01960000-0000-7000-8000-000000000001';
const ids = {
  parent: '01960000-0000-7000-8000-000000000101',
  child: '01960000-0000-7000-8000-000000000102',
  ba: '01960000-0000-7000-8000-000000000201',
  engineer: '01960000-0000-7000-8000-000000000202',
  qa: '01960000-0000-7000-8000-000000000203',
  runBa: '01960000-0000-7000-8000-000000000301',
  runEngineer: '01960000-0000-7000-8000-000000000302',
  runQa: '01960000-0000-7000-8000-000000000303',
  episode: '01960000-0000-7000-8000-000000000401',
  lesson: '01960000-0000-7000-8000-000000000501',
  prediction: '01960000-0000-7000-8000-000000000601',
  event: '01960000-0000-7000-8000-000000000701',
  transition: '01960000-0000-7000-8000-000000000801',
};

const agentRef = (id: string, handle: string, name: string) => ({ id, handle, display_name: name, status: 'active' as const });
const BA = agentRef(ids.ba, 'software.product.business-analyst', 'Business Analyst Agent');
const ENGINEER = agentRef(ids.engineer, 'software.company-cto', 'Software CTO Agent');
const QA = agentRef(ids.qa, 'software.qa.qa-engineer', 'QA Engineer Agent');

const SCENE: WorldScene = {
  schema: 'aeos.world-scene/v1',
  scene_id: '01960000-0000-7000-8000-000000000901',
  version: '1.0.0',
  level: 'enterprise_world',
  visual_direction: 'isometric_2_5d',
  template_key: 'concept-a-enterprise-world',
  scope: { enterprise_id: ENTERPRISE_ID, company_id: null, company_key: null, org_unit_id: null, org_unit_key: null },
  asset_manifest: { version: '0.1.0', digest: `sha256:${'0'.repeat(64)}`, assets: [] },
  locations: [],
  characters: [],
  data_origin: 'production',
};

const PROJECTION: VisualStateProjection = {
  schema: 'aeos.visual-state-projection/v1',
  enterprise_id: ENTERPRISE_ID,
  projected_at: '2026-11-22T11:00:00Z',
  stream_cursor: ids.event,
  stream_health: 'connected',
  staleness_threshold_seconds: 120,
  data_origin: 'production',
  demo_banner_required: false,
  agents: [],
  interactions: [],
  event_mapping_rules: [],
};

function workOrder(id: string, key: string, title: string, state: WorkOrderSummary['state'], parent: string | null = null): WorkOrderSummary {
  return {
    id,
    key,
    title,
    description: null,
    state,
    parent_work_order_id: parent,
    company: companyRefs.software,
    requesting_company: null,
    requester_principal_id: '01960000-0000-7000-8000-000000000999',
    responsible_org_unit: null,
    responsible_agent: null,
    required_capabilities: [],
    risk_classification: 'medium',
    data_classification: 'internal',
    retries_used: 0,
    rework_cycles_used: 0,
    delegation_depth: parent ? 1 : 0,
    deadline_at: null,
    deadline_overdue: false,
    created_at: '2026-11-22T08:00:00Z',
    updated_at: '2026-11-22T10:40:00Z',
  };
}

const PARENT = workOrder(ids.parent, 'WO-0001', 'Billing platform', 'draft');
const CHILD = workOrder(ids.child, 'WO-0002', 'Billing requirements', 'rejected', ids.parent);

const node = (
  type: OperationsGraph['nodes'][number]['type'],
  id: string,
  key: string,
  label: string,
  state: string | null,
  attributes: OperationsGraph['nodes'][number]['attributes'] = {},
): OperationsGraph['nodes'][number] => ({
  id: `${type}:${id}`,
  type,
  record_id: id,
  key,
  label,
  company_key: 'software',
  state,
  attributes,
});

const edge = (
  type: OperationsGraph['edges'][number]['type'],
  source: string,
  target: string,
  label: string,
  extra: Partial<OperationsGraph['edges'][number]> = {},
): OperationsGraph['edges'][number] => ({
  id: `${type}:${source}->${target}`,
  type,
  source,
  target,
  label,
  count: 1,
  occurred_at: '2026-11-22T09:00:00Z',
  evidence_level: null,
  active: null,
  evidence: [{ record_type: 'work_order', record_id: ids.child, occurred_at: '2026-11-22T08:00:00Z' }],
  evidence_truncated: false,
  attributes: {},
  ...extra,
});

const WORK_GRAPH: OperationsGraph = {
  graph: 'work',
  generated_at: '2026-11-22T11:00:00Z',
  nodes: [
    node('work_order', ids.parent, 'WO-0001', 'Billing platform', 'draft'),
    node('work_order', ids.child, 'WO-0002', 'Billing requirements', 'rejected', { risk_classification: 'medium' }),
  ],
  edges: [edge('parent_of', `work_order:${ids.parent}`, `work_order:${ids.child}`, 'WO-0001 is the parent of WO-0002')],
  limits: { max_nodes: 200, depth: null, root_work_order_key: null },
  truncated: true,
};

const INTERACTION_GRAPH: OperationsGraph = {
  graph: 'interaction',
  generated_at: '2026-11-22T11:00:00Z',
  nodes: [
    node('agent', ids.ba, BA.handle, BA.display_name, 'active', { role_key: 'business-analyst' }),
    node('agent', ids.engineer, ENGINEER.handle, ENGINEER.display_name, 'active', { role_key: 'company-cto' }),
    node('agent', ids.qa, QA.handle, QA.display_name, 'active', { role_key: 'qa-engineer' }),
  ],
  edges: [
    edge('ran_after', `agent:${ids.ba}`, `agent:${ids.engineer}`, "Run on WO-0002 started after this agent's run (order observed; no message recorded)", {
      count: 2,
      attributes: { last_work_order_key: 'WO-0002' },
      evidence: [
        { record_type: 'agent_run', record_id: ids.runBa, occurred_at: '2026-11-22T08:30:00Z' },
        { record_type: 'agent_run', record_id: ids.runEngineer, occurred_at: '2026-11-22T08:58:00Z' },
      ],
    }),
    edge('verified', `agent:${ids.qa}`, `agent:${ids.engineer}`, 'Independent verification recorded in an experience episode (outcome rejected)'),
  ],
  limits: { max_edges: 300, since: null, until: null },
  truncated: false,
};

const EXPERIENCE_GRAPH: OperationsGraph = {
  graph: 'experience',
  generated_at: '2026-11-22T11:00:00Z',
  nodes: [
    node('episode', ids.episode, ids.episode, 'Episode 01960000 (rejected)', 'rejected', { relations_hypothesis: 1, relations_supported: 0 }),
    node('lesson', ids.lesson, 'shared-scope-parity', 'Check dashboard parity before editing shared scopes', 'candidate', {
      evidence_level: 'hypothesis',
    }),
    node('work_order', ids.child, 'WO-0002', 'Billing requirements', 'rejected'),
    node('impact_prediction', ids.prediction, ids.prediction, 'Prediction 01960000 (medium risk, standard)', 'sealed'),
  ],
  edges: [
    edge('episode_of', `episode:${ids.episode}`, `work_order:${ids.child}`, 'Episode recorded for WO-0002'),
    edge('distilled_into', `episode:${ids.episode}`, `lesson:${ids.lesson}`, 'Lesson names this episode as its source', {
      evidence_level: 'hypothesis',
    }),
    edge('predicted_for', `impact_prediction:${ids.prediction}`, `work_order:${ids.child}`, 'Sealed impact prediction received before the first change'),
  ],
  limits: { max_nodes: 200, focus_work_order_key: null },
  truncated: false,
};

function run(id: string, agent: typeof BA, status: AgentRunSummary['status']): AgentRunSummary {
  return {
    id,
    work_order_id: ids.child,
    work_order_key: 'WO-0002',
    company: companyRefs.software,
    agent,
    backend_key: 'deterministic-local-runner',
    status,
    governing_risk: 'medium',
    standards_lock_digest: `sha256:${'1'.repeat(64)}`,
    context_packet_digest: null,
    execution_metadata_digest: null,
    first_mutation_at: null,
    started_at: '2026-11-22T08:30:00Z',
    ended_at: null,
    heartbeat_at: '2026-11-22T08:31:00Z',
    last_evidence_event_id: ids.event,
    created_at: '2026-11-22T08:30:00Z',
  };
}

const entry = (
  sequence: number,
  kind: WorkOrderTrace['entries'][number]['kind'],
  summary: string,
  state: WorkOrderTrace['entries'][number]['work_order_state'],
  extra: Partial<WorkOrderTrace['entries'][number]> = {},
): WorkOrderTrace['entries'][number] => ({
  id: `e${sequence}`,
  sequence,
  occurred_at: `2026-11-22T0${Math.min(sequence, 9)}:00:00Z`,
  kind,
  source: { record_type: 'outbox_event', record_id: ids.event },
  actor_display: 'author',
  summary,
  work_order_state: state,
  agent_run_id: null,
  agent: null,
  attributes: {},
  ...extra,
});

const TRACE: WorkOrderTrace = {
  work_order: CHILD,
  runs: [run(ids.runBa, BA, 'completed'), run(ids.runEngineer, ENGINEER, 'running')],
  generated_at: '2026-11-22T11:00:00Z',
  liveness: {
    state: 'stale',
    active_run_ids: [ids.runEngineer],
    last_evidence_at: '2026-11-22T08:31:00Z',
    last_evidence_event_id: ids.event,
    staleness_threshold_seconds: 120,
    evaluated_at: '2026-11-22T11:00:00Z',
  },
  qa_verdict: {
    source: 'experience_episode',
    episode_record_id: ids.episode,
    episode_id: ids.episode,
    data_origin: 'production',
    outcome_status: 'rejected',
    verified_by: QA.handle,
    recorded_at: '2026-11-22T10:30:00Z',
    criteria: [{ criterion_ref: 'AC-1', result: 'fail', evidence_refs: ['EV-2'] }],
  },
  entries: [
    entry(1, 'work_order_created', 'Work Order created in state draft', 'draft'),
    entry(2, 'transition', 'draft → ready (mark_ready)', 'ready', {
      source: { record_type: 'work_order_transition', record_id: ids.transition },
      attributes: { from_state: 'draft', to_state: 'ready', event: 'mark_ready', reason: null },
    }),
    entry(3, 'run_started', 'Business Analyst Agent run started on deterministic-local-runner', 'ready', {
      agent_run_id: ids.runBa,
      agent: BA,
    }),
    entry(4, 'run_completed', 'Business Analyst Agent run ended completed', 'ready', {
      agent_run_id: ids.runBa,
      agent: BA,
      attributes: { status: 'completed' },
    }),
    entry(5, 'transition', 'review → rejected (reject)', 'rejected', {
      source: { record_type: 'work_order_transition', record_id: ids.transition },
      attributes: { from_state: 'review', to_state: 'rejected', event: 'reject', reason: 'Regression in dashboard totals' },
    }),
  ],
  truncated: false,
  stream_cursor: ids.event,
};

const INVESTIGATION: WorkOrderInvestigation = {
  work_order: CHILD,
  outcome: {
    state: 'rejected',
    investigable: true,
    outcome_transition: {
      id: ids.transition,
      from_state: 'review',
      to_state: 'rejected',
      event: 'reject',
      reason: 'Regression in dashboard totals',
      actor_display: 'reviewer',
      occurred_at: '2026-11-22T10:40:00Z',
    },
    unsuccessful_runs: [
      {
        agent_run_id: ids.runEngineer,
        agent: ENGINEER,
        status: 'failed',
        ended_at: '2026-11-22T08:55:00Z',
        failure: { code: 'tests_failed', message: null, retryable: true },
        cancellation_reason: null,
      },
    ],
  },
  predictions: [
    {
      prediction_id: ids.prediction,
      agent_run_id: ids.runEngineer,
      agent_handle: ENGINEER.handle,
      risk_level: 'medium',
      depth: 'standard',
      digest: `sha256:${'2'.repeat(64)}`,
      recorded_at: '2026-11-22T09:00:00Z',
      received_at: '2026-11-22T09:01:00Z',
      supersedes_prediction_id: null,
      superseded_by_prediction_id: null,
      change_summary: 'Update query scoping with bounded date filter.',
      uncertainty: 'Time-zone boundary handling was not inspected.',
      predicted_effects: [
        { id: 'PE-1', effect: 'Export finishes under timeout.', category: 'performance', likelihood: 'high', confidence: 'medium', target: 'endpoint GET /reports' },
      ],
      invariants_at_risk: [{ id: 'INV-1', statement: 'Dashboard totals match exported CSV totals.', source: 'business_rule' }],
      missing_tests: [{ description: 'Parity check between dashboard and CSV export', would_detect: ['INV-1'] }],
    },
  ],
  episodes: [
    {
      id: ids.episode,
      episode_id: ids.episode,
      data_origin: 'production',
      recorded_at: '2026-11-22T10:30:00Z',
      outcome_status: 'rejected',
      verified_by: QA.handle,
      verification: [{ criterion_ref: 'AC-1', result: 'fail', evidence_refs: ['EV-2'] }],
      prediction_assessments: [{ id: 'PA-1', ref: `${ids.prediction}#PE-1`, result: 'materialized', regression_refs: ['RG-1'], evidence_refs: ['EV-2'] }],
      regressions: [{ id: 'RG-1', description: 'Dashboard totals diverge', detected_by: 'S-2', status: 'open', related_relations: ['R-2'] }],
      relations: [
        {
          id: 'R-1',
          type: 'observed_after',
          from: { kind: 'regression', ref: 'RG-1' },
          to: { kind: 'step', ref: 'S-1' },
          evidence_level: 'observation',
          evidence_refs: ['EV-2'],
          rationale: 'The parity failure appeared after the scope change.',
          asserted_by_type: 'system',
          asserted_by_id: 'regression-detector',
        },
        {
          id: 'R-2',
          type: 'hypothesized_cause_of',
          from: { kind: 'step', ref: 'S-1' },
          to: { kind: 'regression', ref: 'RG-1' },
          evidence_level: 'hypothesis',
          evidence_refs: ['EV-1'],
          rationale: 'The shared scope may also feed the dashboard.',
          asserted_by_type: 'agent',
          asserted_by_id: QA.handle,
        },
      ],
      evidence: [
        {
          id: 'EV-2',
          kind: 'test_run',
          ref: 'artifact://wo/qa-2.log',
          command: 'bin/rails test',
          exit_code: 1,
          summary: 'Parity test failed under independent QA',
          captured_at: '2026-11-22T10:10:00Z',
          produced_by_type: 'tool',
          produced_by_tool: 'minitest',
        },
      ],
      known_limitations: ['Causal isolation via patch reversal has not been performed.'],
    },
  ],
  lessons: [
    {
      id: ids.lesson,
      key: 'shared-scope-parity',
      version: 1,
      title: 'Check dashboard parity before editing shared scopes',
      status: 'candidate',
      evidence_level: 'hypothesis',
      source_episode_id: ids.episode,
    },
  ],
  evidence_level_counts: { observation: 1, hypothesis: 1, supported: 0, refuted: 0, inconclusive: 0 },
  causal_support_recorded: false,
};

const CHANGES: OrganizationChangeEvent[] = [
  {
    id: '01960000-0000-7000-8000-000000000a01',
    change_type: 'company.created',
    subject_type: 'Organizations::Company',
    subject_id: '01960000-0000-7000-8000-000000000a11',
    subject_key: 'software',
    before: null,
    after: { name: 'Software & Digital Systems' },
    blueprint_import_id: '01960000-0000-7000-8000-000000000a21',
    organization_change_proposal_id: null,
    organization_change_application_id: null,
    correlation_id: null,
    occurred_at: '2026-11-20T09:00:00Z',
  },
  {
    id: '01960000-0000-7000-8000-000000000a02',
    change_type: 'org_unit.created',
    subject_type: 'Organizations::OrgUnit',
    subject_id: '01960000-0000-7000-8000-000000000a12',
    subject_key: 'software.product',
    before: null,
    after: { name: 'Product' },
    blueprint_import_id: '01960000-0000-7000-8000-000000000a21',
    organization_change_proposal_id: null,
    organization_change_application_id: null,
    correlation_id: null,
    occurred_at: '2026-11-20T09:00:01Z',
  },
];

function setupMocks(): MockApi {
  const api = installMockApi();
  api
    .on('get', '/api/v1/companies', { data: companies })
    .on('get', '/api/v1/work_orders', { data: [PARENT, CHILD], meta: { page: 1, per_page: 50, total: 2 } })
    .on('get', '/api/v1/world/projection', { data: PROJECTION })
    .on('get', '/api/v1/world/scene', { data: SCENE })
    .on('get', '/api/v1/operations/work_graph', { data: WORK_GRAPH })
    .on('get', '/api/v1/operations/interaction_graph', { data: INTERACTION_GRAPH })
    .on('get', '/api/v1/operations/experience_graph', { data: EXPERIENCE_GRAPH })
    .on('get', '/api/v1/operations/work_orders/{key}/trace', { data: TRACE })
    .on('get', '/api/v1/operations/work_orders/{key}/investigation', { data: INVESTIGATION })
    .on('get', '/api/v1/operations/organization_changes', {
      data: CHANGES,
      meta: { page: 1, per_page: 100, total: 2, from: null, to: null, counts_by_change_type: { 'company.created': 1, 'org_unit.created': 1 } },
    });
  return api;
}

function renderNetwork(initialEntry: string) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(
    [
      { path: '/world', Component: WorldDualViewPage },
      { path: '/work-orders/:key', element: <div>Work order route</div> },
      { path: '/agents/:handle', element: <div>Agent profile route</div> },
    ],
    { initialEntries: [initialEntry] },
  );
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, user, queryClient };
}

describe('Operations Network graphs, trace, replay and investigation (ADR-0026)', () => {
  it('renders the server work dependency graph with inspectable nodes, recorded relations and a server-side traversal', async () => {
    const api = setupMocks();
    const { user, router } = renderNetwork('/world?view=network&graph=work');

    await user.click(await screen.findByRole('button', { name: 'Dependency graph' }));
    const graph = await screen.findByRole('region', { name: 'Work dependency graph' });

    expect(within(graph).getByRole('img', { name: /Work dependency graph: 2 nodes and 1 relations/ })).toBeInTheDocument();
    expect(within(graph).getByText('Limited — not every record is shown')).toBeInTheDocument();
    const table = within(graph).getByRole('table');
    expect(within(table).getByRole('cell', { name: 'parent of' })).toBeInTheDocument();

    await user.click(within(graph).getByRole('button', { name: /WO-0002 · Billing requirements/ }));
    const inspector = within(graph).getByRole('region', { name: 'Selected node: Billing requirements' });
    expect(within(inspector).getByRole('link', { name: 'Open Work Order WO-0002' })).toHaveAttribute('href', '/work-orders/WO-0002');
    expect(within(inspector).getByText('medium')).toBeInTheDocument();

    await user.click(within(inspector).getByRole('button', { name: 'Show dependencies of WO-0002' }));
    await waitFor(() => {
      const last = api.calls('/api/v1/operations/work_graph').at(-1)!;
      expect(last.query.get('root')).toBe('WO-0002');
      expect(last.query.get('depth')).toBe('2');
    });
    expect(screen.getByText('Dependencies of WO-0002')).toBeInTheDocument();

    // The selection survives the server traversal; trace it from the inspector.
    await user.click(screen.getByRole('button', { name: 'Trace WO-0002' }));
    await waitFor(() => expect(router.state.location.search).toContain('work_order=WO-0002'));
    expect(await screen.findByRole('region', { name: 'Work Order trace: WO-0002' })).toBeInTheDocument();
  });

  it('labels recorded interaction history honestly and opens the shared agent inspector from a node', async () => {
    setupMocks();
    const { user, router } = renderNetwork('/world?view=network&graph=interaction');

    expect(await screen.findByText('No live agent interactions recorded yet')).toBeInTheDocument();
    const graph = await screen.findByRole('region', { name: 'Agent interaction graph' });
    const table = within(graph).getByRole('table');
    expect(within(table).getByRole('cell', { name: 'ran after (order observed)' })).toBeInTheDocument();
    expect(within(table).getByRole('cell', { name: 'verified (episode)' })).toBeInTheDocument();

    await user.click(within(graph).getByRole('button', { name: /QA Engineer Agent/ }));
    const inspector = within(graph).getByRole('region', { name: 'Selected node: QA Engineer Agent' });
    expect(within(inspector).getByRole('link', { name: 'Open agent profile' })).toHaveAttribute('href', '/agents/software.qa.qa-engineer');
    await user.click(within(inspector).getByRole('button', { name: 'Inspect QA Engineer Agent' }));
    await waitFor(() => expect(router.state.location.search).toContain('agent=software.qa.qa-engineer'));

    // Focus mode keeps only the selected agent and its direct neighbours.
    await user.click(within(graph).getByRole('button', { name: /Business Analyst Agent/ }));
    await user.click(within(graph).getByRole('button', { name: 'Focus on selection' }));
    expect(within(graph).getByText('2 nodes · 1 relations')).toBeInTheDocument();
  });

  it('shows the experience graph with recorded lesson status and evidence level, filterable by node type and search', async () => {
    const api = setupMocks();
    const { user } = renderNetwork('/world?view=network&graph=experience');

    const graph = await screen.findByRole('region', { name: 'Experience graph' });
    expect(screen.getByRole('tab', { name: 'Experience Graph', selected: true })).toBeInTheDocument();
    await user.click(within(graph).getByRole('button', { name: /Check dashboard parity before editing shared scopes/ }));
    const inspector = within(graph).getByRole('region', { name: /Selected node: Check dashboard parity/ });
    expect(within(inspector).getByText('candidate')).toBeInTheDocument();
    expect(within(inspector).getByText('hypothesis')).toBeInTheDocument();

    await user.selectOptions(within(graph).getByRole('combobox', { name: 'Node type' }), 'lesson');
    expect(within(graph).getByText('1 nodes · 0 relations')).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'software');
    await waitFor(() => expect(api.calls('/api/v1/operations/experience_graph').at(-1)!.query.get('company')).toBe('software'));
  });

  it('traces a Work Order in order, labels stale evidence, shows the recorded QA verdict and replays step by step', async () => {
    setupMocks();
    const { user } = renderNetwork('/world?view=network&graph=work&work_order=WO-0002');

    const panel = await screen.findByRole('region', { name: 'Work Order trace: WO-0002' });
    expect(await within(panel).findByText('Stale — run evidence expired')).toBeInTheDocument();
    const steps = within(panel).getByRole('list', { name: 'WO-0002 execution trace' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(5);
    expect(within(steps).getByText('Reason (verbatim): Regression in dashboard totals')).toBeInTheDocument();
    expect(within(panel).getByText('QA verdict (as recorded in the experience episode)')).toBeInTheDocument();
    expect(within(panel).getByText('AC-1: fail (evidence EV-2)')).toBeInTheDocument();

    await user.click(within(panel).getByRole('tab', { name: 'Replay' }));
    expect(within(panel).getByText('Step 1 of 5')).toBeInTheDocument();
    expect(within(panel).getByText('No run recorded yet')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Previous step' })).toBeDisabled();

    await user.click(within(panel).getByRole('button', { name: 'Next step' }));
    await user.click(within(panel).getByRole('button', { name: 'Next step' }));
    await user.click(within(panel).getByRole('button', { name: 'Next step' }));
    expect(within(panel).getByText('Step 4 of 5')).toBeInTheDocument();
    const state = within(panel).getByRole('list', { name: 'Replayed steps' });
    expect(within(state).getAllByRole('listitem')).toHaveLength(4);
    expect(within(panel).getByText('Business Analyst Agent: completed')).toBeInTheDocument();

    const slider = within(panel).getByRole('slider', { name: 'Replay step' });
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('Step 4 of 5'));

    await user.click(within(panel).getByRole('button', { name: 'Close trace for WO-0002' }));
    expect(screen.queryByRole('region', { name: 'Work Order trace: WO-0002' })).not.toBeInTheDocument();
  });

  it('walks back from a rejection through predictions and QA findings using evidence levels exactly as recorded', async () => {
    setupMocks();
    const { user } = renderNetwork('/world?view=network&graph=work&work_order=WO-0002');

    const panel = await screen.findByRole('region', { name: 'Work Order trace: WO-0002' });
    await user.click(within(panel).getByRole('tab', { name: 'Root-cause investigation' }));

    expect(await within(panel).findByText('No supported causal relation has been recorded for this Work Order.')).toBeInTheDocument();
    expect(within(panel).getByText(/failure code tests_failed/)).toBeInTheDocument();
    expect(within(panel).getByText(/PE-1: Export finishes under timeout/)).toBeInTheDocument();

    const hypothesis = within(panel).getByRole('region', { name: 'Evidence level: hypothesis' });
    expect(within(hypothesis).getByText('R-2')).toBeInTheDocument();
    const observation = within(panel).getByRole('region', { name: 'Evidence level: observation' });
    expect(within(observation).getByText('R-1')).toBeInTheDocument();
    expect(within(panel).queryByRole('region', { name: 'Evidence level: supported' })).not.toBeInTheDocument();
    expect(within(panel).queryByText(/caused by/i)).not.toBeInTheDocument();

    // Walking back from the regression keeps only the relations it names.
    await user.click(within(panel).getByRole('button', { name: /RG-1: Dashboard totals diverge/ }));
    expect(within(panel).queryByRole('region', { name: 'Evidence level: observation' })).not.toBeInTheDocument();
    expect(within(panel).getByRole('region', { name: 'Evidence level: hypothesis' })).toBeInTheDocument();
  });

  it('loads organization history for the chosen date range and steps through the recorded changes', async () => {
    const api = setupMocks();
    const { user } = renderNetwork('/world?view=network&graph=organization');

    await user.click(await screen.findByRole('button', { name: 'Show organization history' }));
    const history = await screen.findByRole('region', { name: 'Organization history' });
    const from = within(history).getByLabelText('From');
    const to = within(history).getByLabelText('To');
    await user.clear(from);
    await user.type(from, '2026-11-01');
    await user.clear(to);
    await user.type(to, '2026-11-21');
    await user.click(within(history).getByRole('button', { name: 'Show changes' }));

    await waitFor(() => {
      const last = api.calls('/api/v1/operations/organization_changes').at(-1)!;
      expect(last.query.get('from')).toBe('2026-11-01');
      expect(last.query.get('to')).toBe('2026-11-21');
    });
    expect(await within(history).findByText('Change 1 of 2')).toBeInTheDocument();
    expect(within(history).getByText('Company software')).toBeInTheDocument();
    expect(within(history).getByRole('button', { name: 'Previous change' })).toBeDisabled();
    await user.click(within(history).getByRole('button', { name: 'Next change' }));
    expect(within(history).getByText('Change 2 of 2')).toBeInTheDocument();
    expect(within(history).getByText('OrgUnit software.product')).toBeInTheDocument();
    expect(within(history).getByText('Blueprint import')).toBeInTheDocument();
  });

  it('re-fetches the trace when the Living World stream cursor moves', async () => {
    const api = setupMocks();
    const queryClient = createQueryClient();
    queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
    function Harness() {
      const [cursor, setCursor] = useState('cursor-1');
      return (
        <>
          <button type="button" onClick={() => setCursor('cursor-2')}>
            Move stream cursor
          </button>
          <WorkOrderTracePanel workOrderKey="WO-0002" streamCursor={cursor} onClose={() => {}} onSelectAgent={() => {}} />
        </>
      );
    }
    const router = createMemoryRouter([{ path: '/', Component: Harness }], { initialEntries: ['/'] });
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await screen.findByRole('list', { name: 'WO-0002 execution trace' });
    expect(api.calls('/api/v1/operations/work_orders/{key}/trace')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Move stream cursor' }));
    await waitFor(() => expect(api.calls('/api/v1/operations/work_orders/{key}/trace')).toHaveLength(2));
  });
});
