import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type {
  AgentDetail,
  CompanySummary,
  VisualStateProjection,
  WorkOrderSummary,
  WorldScene,
} from '../api/types';
import { WorldDualViewPage } from '../features/world/WorldDualViewPage';
import { companies as fixtureCompanies, businessAnalystDetail } from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

const ENTERPRISE_ID = '01950000-0000-7000-8000-000000000001';
const HOLDING_ID = '01950000-0000-7000-8000-000000000010';
const SOFTWARE_ID = '01950000-0000-7000-8000-000000000011';
const MEDIA_ID = '01950000-0000-7000-8000-000000000012';
const DATA_AI_ID = '01950000-0000-7000-8000-000000000015';

const AGENT_IDS = {
  ceo: '01950000-0000-7000-8000-000000000101',
  ba: '01950000-0000-7000-8000-000000000102',
  sa: '01950000-0000-7000-8000-000000000103',
  backend: '01950000-0000-7000-8000-000000000104',
  qa: '01950000-0000-7000-8000-000000000105',
} as const;

const WORK_ORDER_PARENT_ID = '01950000-0000-7000-8000-000000000201';
const WORK_ORDER_CHILD_ID = '01950000-0000-7000-8000-000000000202';
const EVIDENCE_EVENT_ID = '01950000-0000-7000-8000-000000000301';
const EXECUTION_ID = '01950000-0000-7000-8000-000000000401';
const INTERACTION_ID = '01950000-0000-7000-8000-000000000501';

const CONCEPT_A_MANIFEST: WorldScene['asset_manifest'] = {
  version: '0.1.0',
  digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000001',
  assets: [
    {
      asset_key: 'enterprise-world-stage',
      kind: 'building',
      path: 'world/concept-a/enterprise-world-stage.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 1376, height: 768 },
      lod_levels: ['overview', 'medium'],
    },
    {
      asset_key: 'software-interior-stage',
      kind: 'room',
      path: 'world/concept-a/software-interior-stage.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 1376, height: 768 },
      lod_levels: ['medium', 'detail'],
    },
    {
      asset_key: 'portrait-ceo',
      kind: 'portrait',
      path: 'world/concept-a/portrait-ceo.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 256, height: 256 },
      lod_levels: ['overview', 'medium', 'detail'],
    },
    {
      asset_key: 'portrait-business-analyst',
      kind: 'portrait',
      path: 'world/concept-a/portrait-business-analyst.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 256, height: 256 },
      lod_levels: ['overview', 'medium', 'detail'],
    },
    {
      asset_key: 'portrait-solution-architect',
      kind: 'portrait',
      path: 'world/concept-a/portrait-solution-architect.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 256, height: 256 },
      lod_levels: ['overview', 'medium', 'detail'],
    },
    {
      asset_key: 'portrait-backend-engineer',
      kind: 'portrait',
      path: 'world/concept-a/portrait-backend-engineer.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 256, height: 256 },
      lod_levels: ['overview', 'medium', 'detail'],
    },
    {
      asset_key: 'portrait-qa-evaluator',
      kind: 'portrait',
      path: 'world/concept-a/portrait-qa-evaluator.jpg',
      version: '0.1.0',
      license: 'project-internal-generated',
      provenance: 'Concept A',
      dimensions: { width: 256, height: 256 },
      lod_levels: ['overview', 'medium', 'detail'],
    },
  ],
};

const WORLD_COMPANIES: CompanySummary[] = [
  ...fixtureCompanies,
  {
    id: DATA_AI_ID,
    key: 'data-ai',
    kind: 'subsidiary',
    number: '05',
    name: 'Data & AI Solutions',
    short_name: 'Data & AI',
    category: 'AI platforms',
    color: '#0D9488',
    lifecycle_state: 'active',
    localized_names: {},
    ceo: null,
    counts: { units: 8, departments: 8, positions: 24, agents: 24 },
  },
];

const SOFTWARE_CHARACTERS: WorldScene['characters'] = [
  {
    agent_id: AGENT_IDS.ceo,
    agent_handle: 'software.company-ceo',
    display_name: 'Software CEO Agent',
    role_key: 'company-ceo',
    character_asset_key: 'portrait-ceo',
    portrait_asset_key: 'portrait-ceo',
    home_location_id: 'loc-unit-software.executive',
    accessible_label: 'Software CEO Agent (Company CEO, Executive)',
  },
  {
    agent_id: AGENT_IDS.ba,
    agent_handle: 'software.product-requirements.business-analyst',
    display_name: 'Business Analyst Agent',
    role_key: 'business-analyst',
    character_asset_key: 'portrait-business-analyst',
    portrait_asset_key: 'portrait-business-analyst',
    home_location_id: 'loc-unit-software.product-requirements',
    accessible_label: 'Business Analyst Agent (Business Analyst, Product & Requirements)',
  },
  {
    agent_id: AGENT_IDS.sa,
    agent_handle: 'software.solution-system-architecture.solution-architect',
    display_name: 'Solution Architect Agent',
    role_key: 'solution-architect',
    character_asset_key: 'portrait-solution-architect',
    portrait_asset_key: 'portrait-solution-architect',
    home_location_id: 'loc-unit-software.solution-system-architecture',
    accessible_label: 'Solution Architect Agent (Solution Architect, Architecture)',
  },
  {
    agent_id: AGENT_IDS.backend,
    agent_handle: 'software.backend-api-database-engineering.backend-engineer',
    display_name: 'Backend Engineer Agent',
    role_key: 'backend-engineer',
    character_asset_key: 'portrait-backend-engineer',
    portrait_asset_key: 'portrait-backend-engineer',
    home_location_id: 'loc-unit-software.backend-api-database-engineering',
    accessible_label: 'Backend Engineer Agent (Backend Engineer, Backend Engineering)',
  },
  {
    agent_id: AGENT_IDS.qa,
    agent_handle: 'software.qa-test-automation-release.qa-evaluator',
    display_name: 'QA Evaluator Agent',
    role_key: 'qa-evaluator',
    character_asset_key: 'portrait-qa-evaluator',
    portrait_asset_key: 'portrait-qa-evaluator',
    home_location_id: 'loc-unit-software.qa-test-automation-release',
    accessible_label: 'QA Evaluator Agent (QA Evaluator, QA & Release)',
  },
];

const ENTERPRISE_SCENE: WorldScene = {
  schema: 'aeos.world-scene/v1',
  scene_id: '01950000-0000-7000-8000-000000000601',
  version: '1.0.0',
  level: 'enterprise_world',
  visual_direction: 'isometric_2_5d',
  template_key: 'concept-a-enterprise-world',
  scope: {
    enterprise_id: ENTERPRISE_ID,
    company_id: null,
    company_key: null,
    org_unit_id: null,
    org_unit_key: null,
  },
  asset_manifest: CONCEPT_A_MANIFEST,
  locations: [
    {
      location_id: 'loc-company-holding',
      entity_type: 'holding',
      entity_id: HOLDING_ID,
      entity_key: 'holding',
      label: 'AI Holding',
      template_key: 'enterprise-world-stage',
      coords: { x: 0, y: 0, z: 0 },
      bounds: { width: 280, height: 200 },
    },
    {
      location_id: 'loc-company-software',
      entity_type: 'company',
      entity_id: SOFTWARE_ID,
      entity_key: 'software',
      label: 'Software & Digital Systems',
      template_key: 'enterprise-world-stage',
      coords: { x: 320, y: 0, z: 0 },
      bounds: { width: 280, height: 200 },
    },
    {
      location_id: 'loc-company-media',
      entity_type: 'company',
      entity_id: MEDIA_ID,
      entity_key: 'media',
      label: 'Entertainment & Media',
      template_key: 'enterprise-world-stage',
      coords: { x: 640, y: 0, z: 0 },
      bounds: { width: 280, height: 200 },
    },
  ],
  characters: SOFTWARE_CHARACTERS,
  data_origin: 'production',
};

const SOFTWARE_INTERIOR_SCENE: WorldScene = {
  schema: 'aeos.world-scene/v1',
  scene_id: '01950000-0000-7000-8000-000000000602',
  version: '1.0.0',
  level: 'company_interior',
  visual_direction: 'isometric_2_5d',
  template_key: 'concept-a-company-interior',
  scope: {
    enterprise_id: ENTERPRISE_ID,
    company_id: SOFTWARE_ID,
    company_key: 'software',
    org_unit_id: null,
    org_unit_key: null,
  },
  asset_manifest: CONCEPT_A_MANIFEST,
  locations: [
    {
      location_id: 'loc-unit-software.executive',
      entity_type: 'org_unit',
      entity_id: '01950000-0000-7000-8000-000000000701',
      entity_key: 'software.executive',
      label: 'Executive Office',
      template_key: 'software-interior-stage',
      coords: { x: 0, y: 0, z: 0 },
      bounds: { width: 240, height: 160 },
    },
    {
      location_id: 'loc-unit-software.product-requirements',
      entity_type: 'org_unit',
      entity_id: '01950000-0000-7000-8000-000000000702',
      entity_key: 'software.product-requirements',
      label: 'Product & Requirements',
      template_key: 'software-interior-stage',
      coords: { x: 280, y: 0, z: 0 },
      bounds: { width: 240, height: 160 },
    },
    {
      location_id: 'loc-unit-software.solution-system-architecture',
      entity_type: 'org_unit',
      entity_id: '01950000-0000-7000-8000-000000000703',
      entity_key: 'software.solution-system-architecture',
      label: 'Solution & System Architecture',
      template_key: 'software-interior-stage',
      coords: { x: 560, y: 0, z: 0 },
      bounds: { width: 240, height: 160 },
    },
    {
      location_id: 'loc-unit-software.backend-api-database-engineering',
      entity_type: 'org_unit',
      entity_id: '01950000-0000-7000-8000-000000000704',
      entity_key: 'software.backend-api-database-engineering',
      label: 'Backend, API & Database Engineering',
      template_key: 'software-interior-stage',
      coords: { x: 0, y: 200, z: 0 },
      bounds: { width: 240, height: 160 },
    },
    {
      location_id: 'loc-unit-software.qa-test-automation-release',
      entity_type: 'org_unit',
      entity_id: '01950000-0000-7000-8000-000000000705',
      entity_key: 'software.qa-test-automation-release',
      label: 'QA, Test Automation & Release',
      template_key: 'software-interior-stage',
      coords: { x: 280, y: 200, z: 0 },
      bounds: { width: 240, height: 160 },
    },
  ],
  characters: SOFTWARE_CHARACTERS,
  data_origin: 'production',
};

const IDLE_PROJECTION: VisualStateProjection = {
  schema: 'aeos.visual-state-projection/v1',
  enterprise_id: ENTERPRISE_ID,
  projected_at: '2026-11-26T05:00:00Z',
  stream_cursor: 'cursor-idle-1',
  stream_health: 'connected',
  staleness_threshold_seconds: 120,
  data_origin: 'production',
  demo_banner_required: false,
  agents: SOFTWARE_CHARACTERS.map((char) => ({
    agent_id: char.agent_id,
    agent_handle: char.agent_handle,
    operational_state: 'no_activity_recorded',
    visual_state: 'idle',
    active_work_order_id: null,
    active_execution_id: null,
    last_evidence_event_id: null,
    last_evidence_at: null,
    evidence_stale: false,
    location_id: char.home_location_id,
  })),
  interactions: [],
  event_mapping_rules: [
    { event_type: 'agent_run.started', target_visual_state: 'working', requires_evidence: true },
  ],
};

const ACTIVE_DEMO_PROJECTION: VisualStateProjection = {
  schema: 'aeos.visual-state-projection/v1',
  enterprise_id: ENTERPRISE_ID,
  projected_at: '2026-11-26T05:10:00Z',
  stream_cursor: 'cursor-live-2',
  stream_health: 'connected',
  staleness_threshold_seconds: 120,
  data_origin: 'demo_simulation',
  demo_banner_required: true,
  agents: [
    {
      agent_id: AGENT_IDS.ceo,
      agent_handle: 'software.company-ceo',
      operational_state: 'no_activity_recorded',
      visual_state: 'idle',
      active_work_order_id: null,
      active_execution_id: null,
      last_evidence_event_id: null,
      last_evidence_at: null,
      evidence_stale: false,
      location_id: 'loc-unit-software.executive',
    },
    {
      agent_id: AGENT_IDS.ba,
      agent_handle: 'software.product-requirements.business-analyst',
      operational_state: 'running',
      visual_state: 'working',
      active_work_order_id: WORK_ORDER_CHILD_ID,
      active_execution_id: EXECUTION_ID,
      last_evidence_event_id: EVIDENCE_EVENT_ID,
      last_evidence_at: '2026-11-26T05:09:50Z',
      evidence_stale: false,
      location_id: 'loc-unit-software.product-requirements',
    },
    {
      agent_id: AGENT_IDS.sa,
      agent_handle: 'software.solution-system-architecture.solution-architect',
      operational_state: 'review',
      visual_state: 'reviewing',
      active_work_order_id: WORK_ORDER_CHILD_ID,
      active_execution_id: EXECUTION_ID,
      last_evidence_event_id: EVIDENCE_EVENT_ID,
      last_evidence_at: '2026-11-26T05:09:52Z',
      evidence_stale: false,
      location_id: 'loc-unit-software.solution-system-architecture',
    },
    {
      agent_id: AGENT_IDS.backend,
      agent_handle: 'software.backend-api-database-engineering.backend-engineer',
      operational_state: 'no_activity_recorded',
      visual_state: 'idle',
      active_work_order_id: null,
      active_execution_id: null,
      last_evidence_event_id: null,
      last_evidence_at: null,
      evidence_stale: false,
      location_id: 'loc-unit-software.backend-api-database-engineering',
    },
    {
      agent_id: AGENT_IDS.qa,
      agent_handle: 'software.qa-test-automation-release.qa-evaluator',
      operational_state: 'no_activity_recorded',
      visual_state: 'idle',
      active_work_order_id: null,
      active_execution_id: null,
      last_evidence_event_id: null,
      last_evidence_at: null,
      evidence_stale: false,
      location_id: 'loc-unit-software.qa-test-automation-release',
    },
  ],
  interactions: [
    {
      interaction_id: INTERACTION_ID,
      source_agent_id: AGENT_IDS.ba,
      target_agent_id: AGENT_IDS.sa,
      work_order_id: WORK_ORDER_CHILD_ID,
      kind: 'handoff',
      started_event_id: EVIDENCE_EVENT_ID,
      started_at: '2026-11-26T05:09:55Z',
      active: true,
    },
  ],
  event_mapping_rules: [
    { event_type: 'agent_run.started', target_visual_state: 'working', requires_evidence: true },
  ],
};

const WORK_ORDERS: WorkOrderSummary[] = [
  {
    id: WORK_ORDER_PARENT_ID,
    key: 'WO-0001',
    title: 'Design Multi-Tenant Billing Architecture',
    description: 'Enterprise architecture work order.',
    state: 'approved',
    parent_work_order_id: null,
    company: {
      key: 'software',
      name: 'Software & Digital Systems',
      short_name: 'Software',
      kind: 'subsidiary',
      color: '#2563EB',
    },
    requesting_company: null,
    requester_principal_id: '01950000-0000-7000-8000-000000000901',
    responsible_org_unit: {
      key: 'software.solution-system-architecture',
      kind: 'department',
      name: 'Solution & System Architecture',
    },
    responsible_agent: {
      id: AGENT_IDS.sa,
      handle: 'software.solution-system-architecture.solution-architect',
      display_name: 'Solution Architect Agent',
      status: 'active',
    },
    required_capabilities: ['system-architecture'],
    risk_classification: 'medium',
    data_classification: 'internal',
    retries_used: 0,
    rework_cycles_used: 0,
    delegation_depth: 0,
    deadline_at: null,
    deadline_overdue: false,
    created_at: '2026-11-26T04:00:00Z',
    updated_at: '2026-11-26T04:30:00Z',
  },
  {
    id: WORK_ORDER_CHILD_ID,
    key: 'WO-0002',
    title: 'Draft Billing Requirements Specification',
    description: 'Child requirements work order.',
    state: 'running',
    parent_work_order_id: WORK_ORDER_PARENT_ID,
    company: {
      key: 'software',
      name: 'Software & Digital Systems',
      short_name: 'Software',
      kind: 'subsidiary',
      color: '#2563EB',
    },
    requesting_company: null,
    requester_principal_id: '01950000-0000-7000-8000-000000000901',
    responsible_org_unit: {
      key: 'software.product-requirements',
      kind: 'department',
      name: 'Product & Requirements',
    },
    responsible_agent: {
      id: AGENT_IDS.ba,
      handle: 'software.product-requirements.business-analyst',
      display_name: 'Business Analyst Agent',
      status: 'active',
    },
    required_capabilities: ['requirements-engineering'],
    risk_classification: 'low',
    data_classification: 'internal',
    retries_used: 0,
    rework_cycles_used: 0,
    delegation_depth: 1,
    deadline_at: null,
    deadline_overdue: false,
    created_at: '2026-11-26T04:45:00Z',
    updated_at: '2026-11-26T05:09:50Z',
  },
];

const BA_AGENT_DETAIL: AgentDetail = {
  ...businessAnalystDetail,
  id: AGENT_IDS.ba,
  handle: 'software.product-requirements.business-analyst',
  display_name: 'Business Analyst Agent',
};

const PRODUCT_UNIT_KEY = 'software.product-requirements';

/** Level 3 scene exactly as core-api builds it: the unit as stage, one workstation per position. */
const PRODUCT_DEPARTMENT_SCENE: WorldScene = {
  schema: 'aeos.world-scene/v1',
  scene_id: '01950000-0000-7000-8000-000000000603',
  version: '1.0.0',
  level: 'department_workspace',
  visual_direction: 'isometric_2_5d',
  template_key: 'concept-a-department-workspace',
  scope: {
    enterprise_id: ENTERPRISE_ID,
    company_id: SOFTWARE_ID,
    company_key: 'software',
    org_unit_id: '01950000-0000-7000-8000-000000000702',
    org_unit_key: PRODUCT_UNIT_KEY,
  },
  asset_manifest: CONCEPT_A_MANIFEST,
  locations: [
    {
      location_id: `loc-unit-${PRODUCT_UNIT_KEY}`,
      entity_type: 'org_unit',
      entity_id: '01950000-0000-7000-8000-000000000702',
      entity_key: PRODUCT_UNIT_KEY,
      label: 'Product & Requirements',
      template_key: 'software-interior-stage',
      coords: { x: 0, y: 0, z: 0 },
      bounds: { width: 1376, height: 768 },
    },
    {
      location_id: `loc-ws-${PRODUCT_UNIT_KEY}.business-analyst`,
      entity_type: 'workstation',
      entity_id: '01950000-0000-7000-8000-000000000801',
      entity_key: `${PRODUCT_UNIT_KEY}.business-analyst`,
      label: 'Business Analyst',
      template_key: 'software-interior-stage',
      coords: { x: 120, y: 120, z: 1 },
      bounds: { width: 180, height: 120 },
    },
    {
      location_id: `loc-ws-${PRODUCT_UNIT_KEY}.product-manager`,
      entity_type: 'workstation',
      entity_id: '01950000-0000-7000-8000-000000000802',
      entity_key: `${PRODUCT_UNIT_KEY}.product-manager`,
      label: 'Product Manager',
      template_key: 'software-interior-stage',
      coords: { x: 380, y: 120, z: 1 },
      bounds: { width: 180, height: 120 },
    },
  ],
  characters: [
    {
      ...SOFTWARE_CHARACTERS[1]!,
      home_location_id: `loc-ws-${PRODUCT_UNIT_KEY}.business-analyst`,
    },
  ],
  data_origin: 'production',
};

/** Production projection: only the Business Analyst has a recorded, fresh run (WO-0002). */
const PRODUCT_ACTIVE_PROJECTION: VisualStateProjection = {
  ...IDLE_PROJECTION,
  projected_at: '2026-11-26T05:10:00Z',
  stream_cursor: 'cursor-live-3',
  agents: ACTIVE_DEMO_PROJECTION.agents,
  interactions: ACTIVE_DEMO_PROJECTION.interactions,
};

const DELIVERED_PRODUCT_WORK_ORDER: WorkOrderSummary = {
  ...WORK_ORDERS[1]!,
  id: '01950000-0000-7000-8000-000000000203',
  key: 'WO-0003',
  title: 'Archive Legacy Requirements Glossary',
  state: 'delivered',
  parent_work_order_id: null,
};

function setupWorldMocks(options: { projection?: VisualStateProjection; workOrders?: WorkOrderSummary[] } = {}) {
  const api = installMockApi();
  const projection = options.projection ?? IDLE_PROJECTION;
  const workOrders = options.workOrders ?? WORK_ORDERS;

  api
    .on('get', '/api/v1/companies', { data: WORLD_COMPANIES })
    .on('get', '/api/v1/work_orders', ({ query }) => {
      const orgUnit = query.get('org_unit');
      const data = orgUnit ? workOrders.filter((wo) => wo.responsible_org_unit?.key === orgUnit) : workOrders;
      return { data, meta: { page: 1, per_page: Number(query.get('per_page') ?? 50), total: data.length } };
    })
    .on('get', '/api/v1/world/projection', { data: projection })
    .on('get', '/api/v1/world/scene', ({ query }) => {
      const level = query.get('level') ?? 'enterprise_world';
      if (level === 'department_workspace') {
        // core-api answers 404 for a department outside the principal's visible companies.
        return query.get('company_key') === 'software' && query.get('org_unit_key') === PRODUCT_UNIT_KEY
          ? { data: PRODUCT_DEPARTMENT_SCENE }
          : problem(404, 'Resource not found');
      }
      return { data: level === 'company_interior' ? SOFTWARE_INTERIOR_SCENE : ENTERPRISE_SCENE };
    })
    .on('get', '/api/v1/agents/{handle}', ({ params }) => {
      if (params.handle === BA_AGENT_DETAIL.handle) {
        return { data: BA_AGENT_DETAIL };
      }
      return problem(404, 'Not Found');
    })
    .on('get', '/api/v1/agents/{handle}/latest_run', {
      data: { agent: BA_AGENT_DETAIL, activity_state: 'no_activity_recorded' as const, run: null },
    })
    .on('get', '/api/v1/agents/{handle}/capability_profile', {
      data: { agent: BA_AGENT_DETAIL, current_version: null, skills: [], versions: [] },
    });

  return api;
}

function renderWorldPage(initialEntry = '/world') {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const router = createMemoryRouter(
    [
      { path: '/world', Component: WorldDualViewPage },
      { path: '/agents/:handle', element: <div>Agent profile route</div> },
      { path: '/work-orders/:key', element: <div>Work order route</div> },
    ],
    { initialEntries: [initialEntry] },
  );
  const user = userEvent.setup();
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...rendered, router, user };
}

describe('WorldDualViewPage (Concept A Living World & Operations Network)', () => {
  it('renders Concept A Level 1 Enterprise Campus honestly with No active runs recorded and zero fake activity', async () => {
    setupWorldMocks({ projection: IDLE_PROJECTION });
    renderWorldPage('/world');

    const stageImg = await screen.findByAltText('AEOS Concept A Enterprise World isometric architectural campus');
    expect(stageImg).toHaveAttribute('src', '/world/concept-a/enterprise-world-stage.jpg');
    expect(screen.getByRole('heading', { level: 1, name: 'Enterprise World' })).toBeInTheDocument();

    const healthStatus = screen.getByRole('status');
    expect(healthStatus).toHaveTextContent('Stream: Connected');
    expect(healthStatus).toHaveTextContent('No active runs recorded');
    expect(healthStatus).toHaveTextContent('5 total agents');

    // Interactive campus pins + additional subsidiary strip are both navigable.
    expect(screen.getByRole('button', { name: /AI Holding/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Software & Digital Systems/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Data & AI Solutions/i })).toBeInTheDocument();

    // Zero simulated banner and zero fake working/active badges or arcs.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('active-handoff-arc')).not.toBeInTheDocument();
    expect(screen.queryByText(/\bWorking\b/)).not.toBeInTheDocument();
  });

  it('drills into Software company interior with persistent Concept A portraits and opens the Agent Inspector drawer', async () => {
    const api = setupWorldMocks({ projection: IDLE_PROJECTION });
    const { user, router } = renderWorldPage('/world');

    const softwarePin = await screen.findByRole('button', { name: /Software & Digital Systems/i });
    await user.click(softwarePin);

    await waitFor(() => {
      expect(router.state.location.search).toContain('level=company_interior');
      expect(router.state.location.search).toContain('company=software');
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Software & Digital Systems' })).toBeInTheDocument();
    const interiorImg = screen.getByAltText(/Software & Digital Systems Concept A architectural interior cutaway/i);
    expect(interiorImg).toHaveAttribute('src', '/world/concept-a/software-interior-stage.jpg');

    // Persistent character portrait buttons render with calm stone ring when no activity is recorded.
    const baToken = await screen.findByRole('button', { name: /Business Analyst Agent/i });
    expect(baToken).toHaveAttribute('data-ring-kind', 'stone');
    const baPortrait = within(baToken).getByAltText('Business Analyst Agent');
    expect(baPortrait).toHaveAttribute('src', '/world/concept-a/portrait-business-analyst.jpg');

    // Zero fake handoff arcs when projection has no active interactions.
    expect(screen.queryByTestId('active-handoff-arc')).not.toBeInTheDocument();

    await user.click(baToken);

    const drawer = await screen.findByRole('complementary', { name: /Agent inspector: Business Analyst Agent/i });
    expect(within(drawer).getByAltText('Business Analyst Agent')).toHaveAttribute(
      'src',
      '/world/concept-a/portrait-business-analyst.jpg',
    );
    expect(within(drawer).getByText('software.product-requirements.business-analyst')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /Open full profile/i })).toHaveAttribute(
      'href',
      '/agents/software.product-requirements.business-analyst',
    );

    await waitFor(() => {
      expect(api.calls('/api/v1/agents/{handle}').length).toBeGreaterThan(0);
    });
    expect(await within(drawer).findByText('Requirements engineering')).toBeInTheDocument();
    // Without a recorded run the inspector says so instead of inventing a backend, model or usage (ADR-0014).
    expect(await within(drawer).findByText(/No activity recorded \(no_activity_recorded\)/)).toBeInTheDocument();
    expect(await within(drawer).findByText(/No verified skills\./)).toBeInTheDocument();
    expect(within(drawer).queryByText('Not reported')).not.toBeInTheDocument();

    // Pressing Escape closes the Agent Inspector drawer and removes agent from URL.
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: /Agent inspector/i })).not.toBeInTheDocument();
    });

    // Back button returns to Level 1 Enterprise World.
    await user.click(screen.getByRole('button', { name: 'Back to Enterprise World' }));
    await waitFor(() => {
      expect(router.state.location.search).toContain('level=enterprise_world');
    });
  });

  it('preserves the selected Agent Inspector across Living World -> Operations Network and switches across all 3 distinct graphs', async () => {
    setupWorldMocks({ projection: IDLE_PROJECTION });
    const { user, router } = renderWorldPage(
      '/world?view=world&level=company_interior&company=software&agent=software.product-requirements.business-analyst',
    );

    // Inspector is open in Living World.
    expect(
      await screen.findByRole('complementary', { name: /Agent inspector: Business Analyst Agent/i }),
    ).toBeInTheDocument();

    // Switch to Operations Network — inspector stays mounted and URL preserves agent.
    await user.click(screen.getByRole('button', { name: 'Operations Network' }));
    await waitFor(() => {
      expect(router.state.location.search).toContain('view=network');
      expect(router.state.location.search).toContain('agent=software.product-requirements.business-analyst');
    });

    expect(
      screen.getByRole('complementary', { name: /Agent inspector: Business Analyst Agent/i }),
    ).toBeInTheDocument();

    // Tab 1: Organization Graph (default).
    expect(screen.getByRole('tab', { name: 'Organization Graph', selected: true })).toBeInTheDocument();
    expect(screen.getByText(/Structural reporting hierarchy only/i)).toBeInTheDocument();

    // Tab 2: Work Dependency Graph (parent WO-0001 + child WO-0002 linking back to WO-0001).
    await user.click(screen.getByRole('tab', { name: 'Work Dependency Graph' }));
    const wo1Links = await screen.findAllByRole('link', { name: 'WO-0001' });
    expect(wo1Links.length).toBeGreaterThanOrEqual(2);
    for (const link of wo1Links) {
      expect(link).toHaveAttribute('href', '/work-orders/WO-0001');
    }
    expect(screen.getByRole('link', { name: 'WO-0002' })).toHaveAttribute('href', '/work-orders/WO-0002');
    expect(screen.getByText(/Child of/i)).toBeInTheDocument();

    // Tab 3: Interaction Graph shows honest empty state when no interactions exist.
    await user.click(screen.getByRole('tab', { name: 'Interaction Graph' }));
    expect(await screen.findByText('No live agent interactions recorded yet')).toBeInTheDocument();
  });

  it('renders real evidence-backed Working badge, live SVG handoff arc, and explicit simulated banner when demo_banner_required is true', async () => {
    setupWorldMocks({ projection: ACTIVE_DEMO_PROJECTION });
    renderWorldPage('/world?view=world&level=company_interior&company=software');

    // Unmistakable simulated data warning banner.
    const demoBanner = await screen.findByRole('alert');
    expect(demoBanner).toHaveTextContent('Simulated demonstration data — not operational activity');

    // Truthful active count in toolbar (2 active: BA running + SA reviewing).
    const healthStatus = screen.getByRole('status');
    expect(healthStatus).toHaveTextContent('2 active · 5 total agents');

    // Evidence-backed Working token with emerald ring & Working badge.
    const baToken = await screen.findByRole('button', { name: /Business Analyst Agent.*Working/i });
    expect(baToken).toHaveAttribute('data-ring-kind', 'emerald');
    expect(within(baToken).getByText('Working')).toBeInTheDocument();

    // Evidence-backed Reviewing token with cobalt ring.
    const saToken = screen.getByRole('button', { name: /Solution Architect Agent.*Reviewing/i });
    expect(saToken).toHaveAttribute('data-ring-kind', 'cobalt');

    // Real SVG handoff arc rendered between BA and SA.
    const activeArcs = screen.getAllByTestId('active-handoff-arc');
    expect(activeArcs).toHaveLength(1);
    expect(activeArcs[0]).toHaveAttribute('data-interaction-kind', 'handoff');
  });

  it('suppresses active arcs and active visual states when stream_health is stale', async () => {
    const staleProjection: VisualStateProjection = {
      ...ACTIVE_DEMO_PROJECTION,
      data_origin: 'production',
      demo_banner_required: false,
      stream_health: 'stale',
      agents: ACTIVE_DEMO_PROJECTION.agents.map((a) => ({
        ...a,
        operational_state: 'stale',
        visual_state: 'stale',
        evidence_stale: true,
      })),
      interactions: ACTIVE_DEMO_PROJECTION.interactions.map((i) => ({ ...i, active: false })),
    };

    setupWorldMocks({ projection: staleProjection });
    renderWorldPage('/world?view=world&level=company_interior&company=software');

    const baToken = await screen.findByRole('button', { name: /Business Analyst Agent.*Stale/i });
    expect(baToken).toHaveAttribute('data-ring-kind', 'stale');
    expect(screen.getByRole('status')).toHaveTextContent('Stream: Stale');
    expect(screen.getByRole('status')).toHaveTextContent('No active runs recorded');
    expect(screen.queryByTestId('active-handoff-arc')).not.toBeInTheDocument();
  });

  it('provides an accessible table/list fallback rendering all characters for keyboard and non-animated usage', async () => {
    setupWorldMocks({ projection: IDLE_PROJECTION });
    const { user } = renderWorldPage('/world?view=world&level=company_interior&company=software');

    await screen.findByRole('button', { name: /Business Analyst Agent/i });

    await user.click(screen.getByRole('button', { name: 'List view' }));

    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(1 + SOFTWARE_CHARACTERS.length);
    for (const character of SOFTWARE_CHARACTERS) {
      expect(within(table).getByText(character.display_name)).toBeInTheDocument();
    }

    // One-click Inspect from the accessible table opens the shared Agent Inspector drawer.
    const baRow = within(table).getByText('Business Analyst Agent').closest('tr')!;
    await user.click(within(baRow).getByRole('button', { name: 'Inspect' }));

    expect(
      await screen.findByRole('complementary', { name: /Agent inspector: Business Analyst Agent/i }),
    ).toBeInTheDocument();
  });
});

describe('Living World Level 3 — department workspace (C-17.1-02)', () => {
  const PRODUCT_WORKSPACE_URL = `/world?view=world&level=department_workspace&company=software&department=${PRODUCT_UNIT_KEY}`;

  it('drills from the company interior into a department workspace by keyboard and requests the real department_workspace scene', async () => {
    const api = setupWorldMocks({ projection: IDLE_PROJECTION });
    const { user, router } = renderWorldPage('/world?view=world&level=company_interior&company=software');

    const directory = await screen.findByRole('navigation', { name: 'Departments in Software & Digital Systems' });
    const productEntry = within(directory).getByRole('button', {
      name: 'Product & Requirements — 1 agent, no active runs recorded. Enter department workspace.',
    });
    productEntry.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      const search = new URLSearchParams(router.state.location.search);
      expect(search.get('level')).toBe('department_workspace');
      expect(search.get('company')).toBe('software');
      expect(search.get('department')).toBe(PRODUCT_UNIT_KEY);
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Product & Requirements' })).toBeInTheDocument();
    expect(screen.getByAltText('Product & Requirements Concept A department workspace')).toHaveAttribute(
      'src',
      '/world/concept-a/software-interior-stage.jpg',
    );

    const departmentSceneCalls = api
      .calls('/api/v1/world/scene')
      .filter((call) => call.query.get('level') === 'department_workspace');
    expect(departmentSceneCalls).toHaveLength(1);
    expect(departmentSceneCalls[0]!.query.get('company_key')).toBe('software');
    expect(departmentSceneCalls[0]!.query.get('org_unit_key')).toBe(PRODUCT_UNIT_KEY);

    await waitFor(() => {
      const departmentWorkOrderCalls = api
        .calls('/api/v1/work_orders')
        .filter((call) => call.query.get('org_unit') === PRODUCT_UNIT_KEY);
      expect(departmentWorkOrderCalls).toHaveLength(1);
      expect(departmentWorkOrderCalls[0]!.query.get('per_page')).toBe('200');
    });

    // The agent sits at its own workstation from the scene.
    const baToken = screen.getByRole('button', { name: /^Business Analyst Agent — Business Analyst/ });
    expect(baToken).toHaveStyle({ left: `${((120 + 90) / 1376) * 100}%`, top: `${((120 + 60) / 768) * 100}%` });

    // Keyboard navigation back to the company level.
    const backToCompany = screen.getByRole('button', { name: 'Back to Software & Digital Systems interior' });
    backToCompany.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      const search = new URLSearchParams(router.state.location.search);
      expect(search.get('level')).toBe('company_interior');
      expect(search.get('company')).toBe('software');
      expect(search.has('department')).toBe(false);
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Software & Digital Systems' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Departments in Software & Digital Systems' })).toBeInTheDocument();
  });

  it('shows an honest empty department: no_activity_recorded, no current Work Orders, an unstaffed workstation and zero fabricated activity', async () => {
    setupWorldMocks({ projection: IDLE_PROJECTION, workOrders: [] });
    const { user } = renderWorldPage(PRODUCT_WORKSPACE_URL);

    const baToken = await screen.findByRole('button', {
      name: 'Business Analyst Agent — Business Analyst, No activity recorded',
    });
    expect(baToken).toHaveAttribute('data-ring-kind', 'stone');

    // The vacant position is shown as structure, never as activity.
    const unstaffed = screen.getByTestId('unstaffed-workstation');
    expect(unstaffed).toHaveTextContent('Product Manager');
    expect(unstaffed).toHaveTextContent('No active agent');

    const runsPanel = screen.getByRole('region', { name: 'Current runs' });
    expect(within(runsPanel).getByText('No activity recorded')).toBeInTheDocument();
    expect(within(runsPanel).getByText(/no_activity_recorded/)).toBeInTheDocument();
    expect(within(runsPanel).queryByRole('table')).not.toBeInTheDocument();

    const workOrdersPanel = screen.getByRole('region', { name: 'Current Work Orders' });
    expect(await within(workOrdersPanel).findByText('No current Work Orders')).toBeInTheDocument();
    expect(within(workOrdersPanel).queryByRole('link')).not.toBeInTheDocument();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('active-handoff-arc')).not.toBeInTheDocument();
    // No token or run claims activity (the legend alone names the states).
    expect(screen.queryByRole('button', { name: /Working|Reviewing|Collaborating|Blocked|Stale/ })).not.toBeInTheDocument();
    expect(within(runsPanel).queryByText(/\bWorking\b/)).not.toBeInTheDocument();
    expect(screen.getByText('No active collaboration handoffs recorded')).toBeInTheDocument();

    // List view keeps parity with the floorplan, including the unstaffed position.
    await user.click(screen.getByRole('button', { name: 'List view' }));
    const workstations = screen.getByRole('region', { name: 'Product & Requirements — Workstations' });
    const productManagerRow = within(workstations).getByText('Product Manager').closest('tr')!;
    expect(within(productManagerRow).getByText('No active agent')).toBeInTheDocument();
    const baRow = within(workstations).getByText('Business Analyst Agent').closest('tr')!;
    expect(within(baRow).getAllByText('No activity recorded').length).toBeGreaterThan(0);
    expect(within(baRow).getByText('None recorded')).toBeInTheDocument();
  });

  it('renders recorded department activity: the running agent, its run and Work Order, and only open department Work Orders', async () => {
    setupWorldMocks({
      projection: PRODUCT_ACTIVE_PROJECTION,
      workOrders: [...WORK_ORDERS, DELIVERED_PRODUCT_WORK_ORDER],
    });
    const { user } = renderWorldPage(PRODUCT_WORKSPACE_URL);

    const baToken = await screen.findByRole('button', { name: /Business Analyst Agent.*Working/i });
    expect(baToken).toHaveAttribute('data-ring-kind', 'emerald');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // The recorded run, tied to the Work Order it executes.
    const runsPanel = screen.getByRole('region', { name: 'Current runs' });
    const runRows = within(runsPanel).getAllByRole('row');
    expect(runRows).toHaveLength(2);
    const runRow = runRows[1]!;
    expect(within(runRow).getByText('Business Analyst Agent')).toBeInTheDocument();
    expect(within(runRow).getByText('Working')).toBeInTheDocument();
    expect(within(runRow).getByText(EXECUTION_ID)).toBeInTheDocument();
    expect(await within(runRow).findByRole('link', { name: 'WO-0002' })).toHaveAttribute(
      'href',
      '/work-orders/WO-0002',
    );

    // Only the department's open Work Orders: not another department's, not a delivered one.
    const workOrdersPanel = screen.getByRole('region', { name: 'Current Work Orders' });
    expect(await within(workOrdersPanel).findByRole('link', { name: 'WO-0002' })).toHaveAttribute(
      'href',
      '/work-orders/WO-0002',
    );
    expect(within(workOrdersPanel).queryByRole('link', { name: 'WO-0001' })).not.toBeInTheDocument();
    expect(within(workOrdersPanel).queryByRole('link', { name: 'WO-0003' })).not.toBeInTheDocument();
    expect(within(workOrdersPanel).getByText('1 closed Work Order not shown.')).toBeInTheDocument();

    // The projection's handoff goes to an agent outside this department, so no arc is drawn here.
    expect(screen.queryByTestId('active-handoff-arc')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Solution Architect Agent/ })).not.toBeInTheDocument();

    // Inspect from the run row opens the shared Agent Inspector.
    await user.click(within(runRow).getByRole('button', { name: 'Inspect' }));
    expect(
      await screen.findByRole('complementary', { name: /Agent inspector: Business Analyst Agent/i }),
    ).toBeInTheDocument();
  });

  it('keeps demo data labelled at the department level', async () => {
    setupWorldMocks({ projection: ACTIVE_DEMO_PROJECTION });
    renderWorldPage(PRODUCT_WORKSPACE_URL);

    expect(await screen.findByRole('heading', { level: 1, name: 'Product & Requirements' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Simulated demonstration data — not operational activity');
  });

  it('does not reach a department in a company the user cannot see', async () => {
    const api = setupWorldMocks({ projection: IDLE_PROJECTION });
    const { user, router } = renderWorldPage(
      '/world?view=world&level=department_workspace&company=media&department=media.visual',
    );

    expect(await screen.findByText('Department workspace not found')).toBeInTheDocument();
    const sceneCall = api
      .calls('/api/v1/world/scene')
      .find((call) => call.query.get('level') === 'department_workspace');
    expect(sceneCall?.query.get('org_unit_key')).toBe('media.visual');
    expect(screen.queryByRole('button', { name: /Enter department workspace/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Current runs' })).not.toBeInTheDocument();
    expect(api.calls('/api/v1/work_orders').some((call) => call.query.get('org_unit') === 'media.visual')).toBe(
      false,
    );

    // Navigation back stays available.
    await user.click(screen.getByRole('button', { name: 'Back to Enterprise World' }));
    await waitFor(() => {
      expect(router.state.location.search).toContain('level=enterprise_world');
      expect(router.state.location.search).not.toContain('department=');
    });
  });
});
