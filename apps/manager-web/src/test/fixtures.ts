/**
 * Contract-typed fixtures. Structure (keys, names) mirrors
 * organization/blueprints/aeos-org-blueprint.v0.3.0.yaml; counts and agent
 * display names are invented for tests and carry no meaning.
 */
import type {
  ActionItem,
  ActionItemKind,
  ActionItemsMeta,
  ActivitySnapshot,
  AgentCapabilityProfile,
  AgentDetail,
  AgentPerformance,
  AgentRef,
  AgentSummary,
  AuditEvent,
  BlueprintImport,
  Capability,
  CapabilityCompatibilityDryRun,
  CapabilityCompatibilityReason,
  CapabilityImportResult,
  CompanyDetail,
  CompanyRef,
  CompanySummary,
  EnterpriseOverview,
  OrgUnitDetail,
  OrgUnitNode,
  PageMeta,
  PositionSummary,
  RegistryGoldenPath,
  RegistrySkill,
  RegistryStandard,
  RegistrySummary,
  RegistryVersion,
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

/** An agent with no verified contributions: every metric empty, nothing invented. */
export function emptyPerformance(): AgentPerformance {
  return {
    accepted_work_orders: { count: 0, work_orders: [] },
    qa_verified_runs: { accepted: 0, rejected: 0 },
    regressions_introduced: { total: 0, open: 0 },
    rework_cycles: 0,
    prediction_accuracy: {
      assessed_effects: 0,
      materialized: 0,
      partially_materialized: 0,
      not_materialized: 0,
      unpredicted_regressions: 0,
      awaiting_assessment: 0,
      precision: null,
      recall: null,
    },
    cost_per_accepted_outcome: [],
    independent_reviews: 0,
    workload: { active_assignments: 1, active_runs: 0, open_work_orders: 0 },
    has_verified_contributions: false,
    achievements: [],
    evidence: [],
  };
}

/** An agent without skills: no profile version, nothing invented. */
export function emptyCapabilityProfile(): AgentCapabilityProfile {
  return { agent: agents.businessAnalyst, current_version: null, skills: [], versions: [] };
}

const TRANSFER_ID = uuid();

const skillBase = {
  agent: agents.businessAnalyst,
  company: companyRefs.software,
  status_reason: null,
  environment_fingerprints: [],
  known_weaknesses: [],
  practice_work_order_key: 'WO-0007',
  transfer_id: null,
  transfer: null,
  verified_at: null,
  created_at: T0,
  updated_at: T0,
};

export const verifiedCapabilityProfile: AgentCapabilityProfile = {
  agent: agents.businessAnalyst,
  current_version: {
    version: 2,
    reason: 'impact-analysis: candidate → verified',
    digest: `sha256:${'ab'.repeat(32)}`,
    skill_count: 2,
    created_by_principal_id: uuid(),
    created_at: T0,
    snapshot_withheld: false,
    snapshot: {},
  },
  skills: [
    {
      ...skillBase,
      id: uuid(),
      skill_key: 'impact-analysis',
      skill_source: 'registry_skill',
      registry_version: '0.2.0',
      registry_digest: `sha256:${'cd'.repeat(32)}`,
      status: 'verified',
      origin: 'practice',
      proficiency: { level: 'demonstrated', assessment_id: uuid(), held_out_cases: 2, passed_cases: 2, pass_rate: '1' },
      evidence_count: 3,
      assessment_count: 1,
      verified_at: T0,
    },
    {
      ...skillBase,
      id: uuid(),
      skill_key: 'software.qa',
      skill_source: 'capability',
      registry_version: null,
      registry_digest: null,
      status: 'candidate',
      origin: 'transfer',
      proficiency: { level: 'unassessed', assessment_id: null, held_out_cases: 0, passed_cases: 0, pass_rate: null },
      evidence_count: 0,
      assessment_count: 0,
      practice_work_order_key: null,
      transfer_id: TRANSFER_ID,
      transfer: {
        id: TRANSFER_ID,
        status: 'pending_assessment',
        compatibility_class: 'cross_technology',
        quarantine_recommended: false,
        negative_transfer_detected_at: null,
      },
    },
  ],
  versions: [],
};

/** The import of a stored package into the business analyst as a candidate. */
export function importResult(klass: 'same_technology' | 'cross_technology'): CapabilityImportResult {
  const dryRun = compatibilityDryRun(klass);
  const packageId = uuid();
  return {
    package: {
      id: packageId, package_id: dryRun.package.package_id, digest: dryRun.package.digest, origin: 'exported', scope: 'enterprise',
      skill_key: 'impact-analysis', source_skill_id: uuid(), created_by_principal_id: uuid(), created_at: T0, document: {},
      lesson_count: 0, case_count: 1,
    },
    transfers: [
      {
        id: uuid(), status: 'pending_assessment',
        package: { id: packageId, digest: dryRun.package.digest, origin: 'exported', scope: 'enterprise', skill_key: 'impact-analysis' },
        recipient_agent: agents.businessAnalyst, recipient_company: companyRefs.software, recipient_skill_id: uuid(),
        recipient_skill_status: 'candidate', source_kind: 'same_enterprise', source_company: companyRefs.media, scope: 'enterprise',
        compatibility: dryRun.evaluations[0]!.compatibility!, compatibility_class: klass, negative_transfer: false,
        negative_transfer_detected_at: null, negative_transfer_finding: null, quarantine_recommended: false,
        cost: { source_practice: 'unknown', recipient_assessment: 'unknown' }, imported_by_principal_id: uuid(), decided_at: null,
        regressed_at: null, quarantined: false, quarantined_at: null, quarantine_reason: null, rolled_back_at: null, created_at: T0,
      },
    ],
    skipped: [],
  };
}

/** Dry run of an import into the business analyst (ADR-0034); nothing is recorded. */
export function compatibilityDryRun(
  klass: 'same_technology' | 'cross_technology' | 'incompatible',
): CapabilityCompatibilityDryRun {
  const reasons: CapabilityCompatibilityReason[] =
    klass === 'same_technology'
      ? [{ code: 'domain.differs', effect: 'informational', subject: null, message: 'the skill was verified in another domain', package_values: ['media'], recipient_values: ['software'] }]
      : klass === 'cross_technology'
        ? [{ code: 'technology.not_used_by_recipient', effect: 'cross', subject: null, message: 'the package was verified on python, which the recipient’s recent work does not use', package_values: ['python'], recipient_values: ['ruby'] }]
        : [{ code: 'tools.none_available', effect: 'incompatible', subject: null, message: 'none of the tools the skill was verified with appears in the recipient’s recent runs', package_values: ['shell'], recipient_values: ['web_search'] }];
  return {
    package: { package_id: uuid(), digest: `sha256:${'ef'.repeat(32)}`, skill_key: 'impact-analysis', scope: 'enterprise', source_kind: 'same_enterprise' },
    recipient_company: companyRefs.software,
    evaluations: [
      {
        recipient_agent: agents.businessAnalyst,
        outcome: klass === 'incompatible' ? 'refused' : klass === 'cross_technology' ? 'import_as_cross_technology_candidate' : 'import_as_candidate',
        skip_reason: klass === 'incompatible' ? 'incompatible' : null,
        compatibility: {
          compatible: false,
          recipient_environment: null,
          differences: [],
          class: klass,
          rules_version: 1,
          package_technologies: klass === 'cross_technology' ? ['python'] : ['ruby'],
          recipient_technologies: ['ruby'],
          recipient_run_ids: [uuid()],
          reasons,
          withheld: klass === 'cross_technology'
            ? [
                { pointer: '/dependencies/runtimes/0', kind: 'runtime', reason: 'source technology python' },
                { pointer: '/lessons/0', kind: 'lesson', reason: 'applies only to python', lesson_key: 'django-signals' },
              ]
            : [],
        },
      },
    ],
  };
}

export const verifiedPerformance: AgentPerformance = {
  ...emptyPerformance(),
  accepted_work_orders: { count: 2, work_orders: [
    { key: 'WO-0001', title: 'Round invoice discounts to the nearest cent', state: 'accepted' },
    { key: 'WO-0002', title: 'Guard discount range', state: 'delivered' },
  ] },
  qa_verified_runs: { accepted: 2, rejected: 1 },
  regressions_introduced: { total: 1, open: 0 },
  rework_cycles: 1,
  prediction_accuracy: {
    assessed_effects: 3,
    materialized: 2,
    partially_materialized: 0,
    not_materialized: 1,
    unpredicted_regressions: 1,
    awaiting_assessment: 0,
    precision: 0.666667,
    recall: 0.666667,
  },
  cost_per_accepted_outcome: [
    { measurement: 'actual', currency: 'USD', event_count: 4, total: '1.68', per_accepted_outcome: '0.84' },
    { measurement: 'estimated', currency: 'USD', event_count: 4, total: '0.6', per_accepted_outcome: '0.3' },
  ],
  has_verified_contributions: true,
  achievements: [
    {
      key: 'first_accepted_outcome',
      title: 'First accepted outcome',
      description: 'A Work Order this agent authored was accepted by an independent person.',
      earned_at: '2026-11-28T12:00:00Z',
      evidence: [{ kind: 'work_order', id: uuid(), key: 'WO-0001' }],
    },
  ],
  evidence: [],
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

// ---------------------------------------------------------------------------
// Standards & skills registry (structure mirrors governance/standards/registry.v1.yaml;
// counts, digests and the verified skill are invented for tests)
// ---------------------------------------------------------------------------

const T1 = '2026-11-22T08:15:00Z';
const digest = (seed: string) => `sha256:${seed.repeat(64).slice(0, 64)}`;

function versions(...entries: [string, string][]): RegistryVersion[] {
  return entries.map(([version, status], index) => ({
    version,
    status,
    digest: digest(`${index + 1}${version.replaceAll('.', '')}`),
    released_at: T1,
  }));
}

export const registrySummary: RegistrySummary = {
  registry_version: '0.2.0',
  digest: 'sha256:1acdf02fbeb74bf314d0ff6d4a981bf60682cd57e8938dd43bb5688788564eb3',
  imported_at: T1,
  outcome: 'applied',
  imported_by: 'system',
  counts: { standards: 5, policies: 2, rules: 3, enforced: 2, documented: 2, proposed: 1, skills: 2, golden_paths: 1 },
};

function standard(
  fields: Pick<RegistryStandard, 'key' | 'kind' | 'name' | 'status' | 'domain'> & Partial<RegistryStandard>,
): RegistryStandard {
  return {
    version: '1.0.0',
    digest: digest('ab'),
    retired: false,
    versions: versions(['1.0.0', fields.status]),
    description: `${fields.name}.`,
    applies_when: {},
    guidance: [],
    sources: [],
    owner: 'technical-lead',
    quality_checks: [],
    deprecated: false,
    ...fields,
  };
}

export const registryStandards: RegistryStandard[] = [
  standard({
    key: 'STD-GEN-001',
    kind: 'policy',
    name: 'No secrets in source control',
    status: 'documented',
    domain: 'security',
    version: '1.1.0',
    versions: versions(['1.1.0', 'documented'], ['1.0.0', 'documented']),
    owner: 'security-engineer',
    guidance: [
      'Never commit credentials, API keys, tokens, private keys or production connection strings.',
      'Never print secrets in logs, test output, events or agent transcripts.',
    ],
    sources: [
      {
        title: 'OWASP Secrets Management Cheat Sheet',
        location: 'https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html',
        reviewed: true,
        reviewed_at: '2026-11-22',
      },
    ],
  }),
  standard({
    key: 'STD-GEN-003',
    kind: 'policy',
    name: 'Independent review for high-risk changes',
    status: 'documented',
    domain: 'governance',
    applies_when: { risk_levels: ['high', 'critical'] },
    guidance: ['High-risk changes require approval from an independent reviewer.'],
  }),
  standard({
    key: 'STD-SEC-001',
    kind: 'rule',
    name: 'Static security analysis for Rails',
    status: 'enforced',
    domain: 'security',
    applies_when: { technologies: [{ name: 'rails' }], project_types: ['service'] },
    guidance: ['Run Brakeman with zero warnings before merging.'],
    quality_checks: [
      { command: 'bin/brakeman --quiet --no-pager --exit-on-warn --exit-on-error', tool: 'brakeman', runs_in_ci: true },
    ],
    sources: [
      {
        title: 'OWASP Ruby on Rails Cheat Sheet',
        location: 'https://cheatsheetseries.owasp.org/cheatsheets/Ruby_on_Rails_Cheat_Sheet.html',
        reviewed: true,
        reviewed_at: '2026-11-22',
      },
      { title: 'Brakeman documentation', location: 'https://brakemanscanner.org/docs/', version: '8.1.1', reviewed: false },
    ],
  }),
  standard({
    key: 'STD-TS-001',
    kind: 'rule',
    name: 'Strict TypeScript',
    status: 'enforced',
    domain: 'engineering',
    applies_when: { technologies: [{ name: 'typescript', range: '>=5.0' }] },
    guidance: ['Keep `strict` enabled and run `tsc --noEmit` with zero errors.'],
    quality_checks: [{ command: 'pnpm typecheck', tool: 'tsc', runs_in_ci: true }],
    sources: [
      { title: 'TSConfig reference', location: 'https://www.typescriptlang.org/tsconfig/', reviewed: true, reviewed_at: '2026-11-22' },
    ],
  }),
  standard({
    key: 'STD-PY-001',
    kind: 'rule',
    name: 'Locked Python dependencies with uv',
    status: 'proposed',
    domain: 'engineering',
    applies_when: { technologies: [{ name: 'python', range: '>=3.12' }], task_types: ['dependency_update'] },
    quality_checks: [{ command: 'uv sync --locked', tool: 'uv', runs_in_ci: false }],
    sources: [{ title: 'uv documentation', location: 'docs/research/uv.md', reviewed: false }],
  }),
];

export const registrySkills: RegistrySkill[] = [
  {
    key: 'independent-verification',
    version: '0.1.0',
    status: 'candidate',
    digest: digest('0f'),
    retired: false,
    versions: versions(['0.1.0', 'candidate']),
    title: 'Independent verification',
    description: 'Verifies delivered work against its acceptance criteria using executed evidence.',
    trust: 'internal',
    owner_role: 'qa-engineer',
    applies_when: { roles: ['qa-engineer', 'independent-evaluator'], task_types: ['review'] },
    evaluation: { method: 'deterministic', evaluator: 'verification-report/v1', case_count: 5, evidence_count: 0 },
    files: ['SKILL.md', 'references/report-example.json'],
  },
  {
    key: 'requirements-analysis',
    version: '0.2.0',
    status: 'verified',
    digest: digest('7c'),
    retired: false,
    versions: versions(['0.2.0', 'verified'], ['0.1.0', 'candidate']),
    title: 'Requirements analysis',
    description: 'Turns a request into testable acceptance criteria.',
    trust: 'internal',
    owner_role: 'business-analyst',
    applies_when: { task_types: ['requirements'] },
    evaluation: { method: 'deterministic', evaluator: 'requirements-analysis/v1', case_count: 4, evidence_count: 6 },
    files: ['SKILL.md'],
  },
];

export const registryGoldenPaths: RegistryGoldenPath[] = [
  {
    key: 'rails-api-postgresql',
    version: '0.1.0',
    status: 'candidate',
    digest: digest('2b'),
    retired: false,
    versions: versions(['0.1.0', 'candidate']),
    title: 'Rails 8.1 JSON API on PostgreSQL',
    description: 'API-only Rails service with PostgreSQL, Minitest, RuboCop, Brakeman and bundler-audit.',
    project_type: 'service',
    technologies: [
      { name: 'ruby', version: '3.4.13' },
      { name: 'rails', version: '8.1.4.1' },
      { name: 'postgresql', version: '18' },
    ],
    standards: ['STD-SEC-001', 'STD-RAILS-001'],
    verification: [
      {
        description: 'Brakeman (STD-SEC-001)',
        command: ['bin/brakeman', '--quiet', '--no-pager', '--exit-on-warn', '--exit-on-error'],
        env: {},
        timeout_seconds: null,
      },
      { description: 'Minitest', command: ['bin/rails', 'test'], env: { RAILS_ENV: 'test' }, timeout_seconds: 600 },
    ],
  },
];

// ---------------------------------------------------------------------------
// Pending human actions ("Needs you")
// ---------------------------------------------------------------------------

const ACTION_ITEM_KINDS: ActionItemKind[] = [
  'work_order_approval',
  'work_order_acceptance',
  'lesson_verification',
  'lesson_review',
  'skill_assessment',
  'transfer_assessment',
  'practice_decision',
  'backend_unblock',
];

export function actionItem(overrides: Partial<ActionItem> & Pick<ActionItem, 'kind' | 'step'>): ActionItem {
  const id = uuid();
  return {
    id: `${overrides.kind}:${overrides.subject?.id ?? id}`,
    subject: { type: 'approval', id, key: 'WO-0003' },
    title: 'Round invoice discounts to the nearest cent',
    company: companyRefs.software,
    agent: null,
    action: 'Approve or reject the before execution approval of WO-0003 on the Approvals page.',
    acceptance_rule: 'A person with manage rights on Software & Digital Systems decides; agents and services never approve (ADR-0018).',
    evidence: [],
    eligible_to_act: true,
    ineligibility_reason: null,
    blocker: null,
    waiting_since: T0,
    ...overrides,
  };
}

export function actionItemsPage(items: ActionItem[], totals: Partial<Record<ActionItemKind, number>> = {}): { data: ActionItem[]; meta: ActionItemsMeta } {
  const kinds = ACTION_ITEM_KINDS.map((kind) => {
    const ofKind = items.filter((item) => item.kind === kind);
    return {
      kind,
      total: totals[kind] ?? ofKind.length,
      returned: ofKind.length,
      eligible: ofKind.filter((item) => item.eligible_to_act).length,
    };
  });
  return {
    data: items,
    meta: {
      total: kinds.reduce((sum, group) => sum + group.total, 0),
      returned: items.length,
      eligible: items.filter((item) => item.eligible_to_act).length,
      limit_per_kind: 100,
      kinds,
    },
  };
}
