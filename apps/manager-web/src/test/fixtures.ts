/**
 * Contract-typed fixtures. Structure (keys, names) mirrors
 * organization/blueprints/aeos-org-blueprint.v0.3.0.yaml; counts and agent
 * display names are invented for tests and carry no meaning.
 */
import type {
  ActivitySnapshot,
  AgentDetail,
  AgentRef,
  AgentSummary,
  AuditEvent,
  BlueprintImport,
  Capability,
  CompanyDetail,
  CompanyRef,
  CompanySummary,
  EnterpriseOverview,
  OrgUnitDetail,
  OrgUnitNode,
  PageMeta,
  PositionSummary,
  Role,
  SearchResult,
  SessionResponse,
} from '../api/types';

const T0 = '2026-11-20T09:30:00Z';
let idCounter = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++idCounter).padStart(12, '0')}`;

export const noActivity: ActivitySnapshot = {
  state: 'no_activity_recorded',
  last_verified_activity_at: null,
  execution_backend: null,
  model: null,
};

function agentRef(handle: string, displayName: string): AgentRef {
  return { id: uuid(), handle, display_name: displayName, status: 'active' };
}

function position(
  key: string,
  title: string,
  role: { key: string; title: string },
  occupant: AgentRef | null,
  options: { isHead?: boolean; reportsTo?: { key: string; title: string } | null } = {},
): PositionSummary {
  return {
    key,
    title,
    role,
    is_head: options.isHead ?? false,
    lifecycle_state: 'active',
    occupant,
    reports_to: options.reportsTo ?? null,
  };
}

// ---------------------------------------------------------------------------
// Session & enterprise
// ---------------------------------------------------------------------------

export const session: SessionResponse = {
  principal: { id: uuid(), kind: 'human', display_name: 'Morgan Lee', email: 'manager@aeos.test' },
  enterprise: { id: uuid(), key: 'aeos', name: 'AEOS Holding' },
  grants: [{ role: 'enterprise_admin', scope_type: 'enterprise', scope_key: 'aeos' }],
};

export const enterprise: EnterpriseOverview = {
  id: uuid(),
  key: 'aeos',
  name: 'AEOS Holding',
  blueprint: {
    key: 'aeos-holding',
    version: '0.3.0',
    status: 'derived',
    source_sha256: '3a1f24c36b11a85c20ac324a3461d3d311b67f0eb2d0b1d2c203e39aaad28350',
    imported_at: T0,
  },
  counts: {
    companies: 13,
    subsidiaries: 12,
    executive_domains: 7,
    offices: 23,
    departments: 109,
    positions: 347,
    agents: 347,
    vacant_positions: 0,
    capabilities: 109,
    roles: 280,
    critical_role_gaps: 1,
  },
};

// ---------------------------------------------------------------------------
// Agents (refs)
// ---------------------------------------------------------------------------

export const agents = {
  groupCeo: agentRef('holding.group-ceo', 'Group CEO Agent'),
  chiefOfStaff: agentRef('holding.ex.group-executive-office.chief-of-staff', 'Chief of Staff Agent'),
  strategyDirector: agentRef('holding.ex.strategy-portfolio-management.strategy-director', 'Strategy Director Agent'),
  groupCto: agentRef('holding.te.group-cto', 'Group CTO Agent'),
  chiefArchitect: agentRef(
    'holding.te.enterprise-architecture-office.chief-enterprise-architect',
    'Chief Enterprise Architect Agent',
  ),
  softwareCeo: agentRef('software.company-ceo', 'Software CEO Agent'),
  softwareCto: agentRef('software.company-cto', 'Software CTO Agent'),
  solutionArchitect: agentRef(
    'software.solution-system-architecture.solution-architect',
    'Solution Architect Agent',
  ),
  productManager: agentRef('software.product-requirements.product-manager', 'Product Manager Agent'),
  businessAnalyst: agentRef('software.product-requirements.business-analyst', 'Business Analyst Agent'),
  mediaCeo: agentRef('media.company-ceo', 'Media CEO Agent'),
};

const groupCeoPosition = { key: 'holding.group-ceo', title: 'Group CEO' };
const softwareCeoPosition = { key: 'software.company-ceo', title: 'Software CEO' };

// ---------------------------------------------------------------------------
// Companies
// ---------------------------------------------------------------------------

export const companyRefs: Record<'holding' | 'software' | 'media', CompanyRef> = {
  holding: { key: 'holding', name: 'AI Holding', short_name: 'Holding', kind: 'holding', color: '#254C83' },
  software: {
    key: 'software',
    name: 'Software & Digital Systems',
    short_name: 'Software',
    kind: 'subsidiary',
    color: '#2563EB',
  },
  media: { key: 'media', name: 'Entertainment & Media', short_name: 'Media', kind: 'subsidiary', color: '#9759B6' },
};

const holdingCeo = position('holding.group-ceo', 'Group CEO', { key: 'group-ceo', title: 'Group CEO' }, agents.groupCeo, {
  isHead: true,
});
const softwareCeo = position(
  'software.company-ceo',
  'Software CEO',
  { key: 'company-ceo', title: 'Company CEO' },
  agents.softwareCeo,
  { isHead: true, reportsTo: groupCeoPosition },
);
const mediaCeo = position('media.company-ceo', 'Media CEO', { key: 'company-ceo', title: 'Company CEO' }, agents.mediaCeo, {
  isHead: true,
  reportsTo: groupCeoPosition,
});

export const companies: CompanySummary[] = [
  {
    id: uuid(),
    key: 'holding',
    kind: 'holding',
    number: null,
    name: 'AI Holding',
    short_name: 'Holding',
    category: 'Group governance',
    color: '#254C83',
    lifecycle_state: 'active',
    localized_names: {},
    ceo: holdingCeo,
    counts: { units: 30, departments: 0, positions: 80, agents: 80 },
  },
  {
    id: uuid(),
    key: 'software',
    kind: 'subsidiary',
    number: '01',
    name: 'Software & Digital Systems',
    short_name: 'Software',
    category: 'Web · Mobile · Desktop · APIs · Applications',
    color: '#2563EB',
    lifecycle_state: 'active',
    localized_names: { vi: 'Phần mềm & Hệ thống số' },
    ceo: softwareCeo,
    counts: { units: 10, departments: 10, positions: 30, agents: 29 },
  },
  {
    id: uuid(),
    key: 'media',
    kind: 'subsidiary',
    number: '02',
    name: 'Entertainment & Media',
    short_name: 'Media',
    category: 'Video · Image · Audio · Animation · Interactive',
    color: '#9759B6',
    lifecycle_state: 'active',
    localized_names: { vi: 'Giải trí & Truyền thông' },
    ceo: mediaCeo,
    counts: { units: 9, departments: 9, positions: 25, agents: 25 },
  },
];

function unit(
  key: string,
  kind: OrgUnitNode['kind'],
  name: string,
  positions: PositionSummary[],
  children: OrgUnitNode[] = [],
  extra: Partial<OrgUnitNode> = {},
): OrgUnitNode {
  return {
    key,
    kind,
    name,
    code: null,
    number: null,
    mandate: null,
    color: null,
    lifecycle_state: 'active',
    positions,
    children,
    ...extra,
  };
}

const softwareDepartments: OrgUnitNode[] = [
  unit(
    'software.solution-system-architecture',
    'department',
    'Solution & System Architecture',
    [
      position(
        'software.solution-system-architecture.solution-architect',
        'Solution Architect',
        { key: 'solution-architect', title: 'Solution Architect' },
        agents.solutionArchitect,
        { reportsTo: softwareCeoPosition },
      ),
    ],
    [],
    { number: 1, mandate: 'Solution blueprints, system boundaries, API contracts and project-level architecture' },
  ),
  unit(
    'software.product-requirements',
    'department',
    'Product & Requirements',
    [
      position(
        'software.product-requirements.product-manager',
        'Product Manager',
        { key: 'product-manager', title: 'Product Manager' },
        agents.productManager,
        { isHead: true, reportsTo: softwareCeoPosition },
      ),
      position(
        'software.product-requirements.business-analyst',
        'Business Analyst',
        { key: 'business-analyst', title: 'Business Analyst' },
        agents.businessAnalyst,
        { reportsTo: softwareCeoPosition },
      ),
      position(
        'software.product-requirements.product-analyst',
        'Product Analyst',
        { key: 'product-analyst', title: 'Product Analyst' },
        null,
        { reportsTo: softwareCeoPosition },
      ),
    ],
    [],
    { number: 2, mandate: 'PRD, requirements, user stories, scope, acceptance criteria' },
  ),
];

export const softwareCompany: CompanyDetail = {
  ...(companies[1] as CompanySummary),
  root_unit: unit(
    'software',
    'company_root',
    'Software & Digital Systems',
    [
      softwareCeo,
      position(
        'software.company-cto',
        'Company CTO',
        { key: 'company-cto', title: 'Company CTO' },
        agents.softwareCto,
        { reportsTo: softwareCeoPosition },
      ),
    ],
    softwareDepartments,
  ),
};

export const holdingCompany: CompanyDetail = {
  ...(companies[0] as CompanySummary),
  root_unit: unit(
    'holding.executive-council',
    'company_root',
    'Group Executive Council',
    [holdingCeo],
    [
      unit(
        'holding.ex',
        'executive_domain',
        'Executive & Strategy',
        [],
        [
          unit(
            'holding.ex.group-executive-office',
            'office',
            'Group Executive Office',
            [
              position(
                'holding.ex.group-executive-office.chief-of-staff',
                'Chief of Staff',
                { key: 'chief-of-staff', title: 'Chief of Staff' },
                agents.chiefOfStaff,
                { reportsTo: groupCeoPosition },
              ),
            ],
            [],
            { mandate: 'Enterprise priorities, executive decisions, oversight and corporate governance' },
          ),
          unit(
            'holding.ex.strategy-portfolio-management',
            'office',
            'Strategy & Portfolio Management',
            [
              position(
                'holding.ex.strategy-portfolio-management.strategy-director',
                'Strategy Director',
                { key: 'strategy-director', title: 'Strategy Director' },
                agents.strategyDirector,
                { reportsTo: groupCeoPosition },
              ),
            ],
          ),
        ],
        { code: 'EX', color: '#254C83' },
      ),
      unit(
        'holding.te',
        'executive_domain',
        'Technology & Platform',
        [
          position('holding.te.group-cto', 'Group CTO', { key: 'group-cto', title: 'Group CTO' }, agents.groupCto, {
            isHead: true,
            reportsTo: groupCeoPosition,
          }),
        ],
        [
          unit('holding.te.enterprise-architecture-office', 'office', 'Enterprise Architecture Office', [
            position(
              'holding.te.enterprise-architecture-office.chief-enterprise-architect',
              'Chief Enterprise Architect',
              { key: 'chief-enterprise-architect', title: 'Chief Enterprise Architect' },
              agents.chiefArchitect,
              { reportsTo: { key: 'holding.te.group-cto', title: 'Group CTO' } },
            ),
          ]),
        ],
        { code: 'TE', color: '#326FD1' },
      ),
    ],
  ),
};

const productRequirements = softwareDepartments[1] as OrgUnitNode;

export const productRequirementsUnit: OrgUnitDetail = {
  key: productRequirements.key,
  kind: 'department',
  code: null,
  number: 2,
  name: productRequirements.name,
  mandate: productRequirements.mandate,
  color: null,
  lifecycle_state: 'active',
  company: companyRefs.software,
  ancestors: [{ key: 'software', kind: 'company_root', name: 'Software & Digital Systems' }],
  head: productRequirements.positions[0] ?? null,
  positions: productRequirements.positions,
  children: [],
  capabilities: [{ key: 'software.requirements-engineering', name: 'Requirements engineering' }],
};

// ---------------------------------------------------------------------------
// Agent directory & detail
// ---------------------------------------------------------------------------

function agentSummary(
  ref: AgentRef,
  role: { key: string; title: string },
  company: CompanyRef,
  orgUnit: { key: string; kind: OrgUnitNode['kind']; name: string },
  positionTitle: string,
): AgentSummary {
  return {
    id: ref.id,
    handle: ref.handle,
    display_name: ref.display_name,
    status: 'active',
    kind: 'ai',
    origin: 'initial_staffing',
    role,
    company,
    org_unit: orgUnit,
    position: { key: ref.handle, title: positionTitle },
    activity: noActivity,
  };
}

const productRequirementsRef = {
  key: 'software.product-requirements',
  kind: 'department' as const,
  name: 'Product & Requirements',
};

export const agentSummaries: AgentSummary[] = [
  agentSummary(
    agents.groupCeo,
    { key: 'group-ceo', title: 'Group CEO' },
    companyRefs.holding,
    { key: 'holding.executive-council', kind: 'company_root', name: 'Group Executive Council' },
    'Group CEO',
  ),
  agentSummary(
    agents.softwareCeo,
    { key: 'company-ceo', title: 'Company CEO' },
    companyRefs.software,
    { key: 'software', kind: 'company_root', name: 'Software & Digital Systems' },
    'Software CEO',
  ),
  agentSummary(
    agents.productManager,
    { key: 'product-manager', title: 'Product Manager' },
    companyRefs.software,
    productRequirementsRef,
    'Product Manager',
  ),
  agentSummary(
    agents.businessAnalyst,
    { key: 'business-analyst', title: 'Business Analyst' },
    companyRefs.software,
    productRequirementsRef,
    'Business Analyst',
  ),
  agentSummary(
    agents.mediaCeo,
    { key: 'company-ceo', title: 'Company CEO' },
    companyRefs.media,
    { key: 'media', kind: 'company_root', name: 'Entertainment & Media' },
    'Media CEO',
  ),
];

export function agentsPage(data: AgentSummary[], meta: Partial<PageMeta> = {}) {
  return { data, meta: { page: 1, per_page: 50, total: data.length, ...meta } };
}

export const businessAnalystDetail: AgentDetail = {
  ...(agentSummaries[3] as AgentSummary),
  created_at: T0,
  positions: [
    {
      position: productRequirements.positions[1] as PositionSummary,
      org_unit: productRequirementsRef,
      company: companyRefs.software,
      primary: true,
      started_at: T0,
      ended_at: null,
    },
  ],
  reporting_chain: [
    { position_key: 'software.company-ceo', title: 'Software CEO', occupant: agents.softwareCeo },
    { position_key: 'holding.group-ceo', title: 'Group CEO', occupant: agents.groupCeo },
  ],
  capabilities: [{ key: 'software.requirements-engineering', name: 'Requirements engineering' }],
};

// ---------------------------------------------------------------------------
// Roles, capabilities, search
// ---------------------------------------------------------------------------

function role(key: string, title: string, critical: boolean, positionCount: number, staffed: number): Role {
  return {
    key,
    title,
    family: critical ? 'Leadership' : 'Product',
    critical,
    aliases: [],
    description: null,
    responsibilities: [],
    position_count: positionCount,
    staffed_count: staffed,
  };
}

export const roles: Role[] = [
  role('group-ceo', 'Group CEO', true, 1, 1),
  role('chief-risk-officer', 'Chief Risk Officer', true, 0, 0),
  role('product-manager', 'Product Manager', false, 1, 1),
  role('business-analyst', 'Business Analyst', false, 1, 1),
  role('product-analyst', 'Product Analyst', false, 1, 0),
];

export const capabilities: Capability[] = [
  {
    key: 'software.requirements-engineering',
    name: 'Requirements engineering',
    description: 'PRD, requirements, user stories, scope, acceptance criteria',
    taxonomy_status: 'provisional',
    source: 'aeos-holding@0.3.0',
    owners: [{ org_unit: productRequirementsRef, company: companyRefs.software, accountability: 'owner' }],
  },
];

export const searchResults: SearchResult[] = [
  {
    type: 'company',
    key: 'software',
    title: 'Software & Digital Systems',
    subtitle: 'Subsidiary 01',
    company_key: 'software',
  },
  {
    type: 'agent',
    key: 'software.product-requirements.business-analyst',
    title: 'Business Analyst Agent',
    subtitle: 'Business Analyst · Product & Requirements',
    company_key: 'software',
  },
  {
    type: 'org_unit',
    key: 'software.solution-system-architecture',
    title: 'Solution & System Architecture',
    subtitle: 'Department · Software',
    company_key: 'software',
  },
];

// ---------------------------------------------------------------------------
// Governance
// ---------------------------------------------------------------------------

export const blueprintImports: BlueprintImport[] = [
  {
    id: uuid(),
    blueprint_key: 'aeos-holding',
    version: '0.3.0',
    status: 'derived',
    source_sha256: '3a1f24c36b11a85c20ac324a3461d3d311b67f0eb2d0b1d2c203e39aaad28350',
    outcome: 'applied',
    stats: { companies_created: 13, org_units_created: 139 },
    imported_at: T0,
    imported_by: 'system',
  },
];

export const auditEvents: AuditEvent[] = [
  {
    id: uuid(),
    action: 'organization.blueprint_imported',
    actor: { type: 'system', display_name: 'Blueprint importer' },
    subject_type: 'Blueprint',
    subject_key: 'aeos-holding@0.3.0',
    data: { outcome: 'applied' },
    correlation_id: 'c0ffee00-0000-4000-8000-000000000001',
    occurred_at: T0,
  },
];
