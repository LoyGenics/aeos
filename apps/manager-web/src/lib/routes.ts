import type { OrgUnitKind, SearchResult } from '../api/types';

/** Central route builders so links and the router agree on URL shapes. */
export const paths = {
  overview: () => '/',
  organization: () => '/organization',
  company: (companyKey: string) => `/organization/${encodeURIComponent(companyKey)}`,
  unit: (unitKey: string) => `/organization/units/${encodeURIComponent(unitKey)}`,
  agents: () => '/agents',
  agent: (handle: string) => `/agents/${encodeURIComponent(handle)}`,
  /** The agent page with a capability step preselected (practice to open a skill from, skill or transfer to assess). */
  agentCapability: (handle: string, step: { practice?: string; skill?: string }) => {
    const query = new URLSearchParams();
    if (step.practice) query.set('practice', step.practice);
    if (step.skill) query.set('skill', step.skill);
    return `/agents/${encodeURIComponent(handle)}?${query.toString()}#verified-skills`;
  },
  needsYou: () => '/needs-you',
  roles: () => '/roles',
  role: (roleKey: string) => `/roles?role=${encodeURIComponent(roleKey)}`,
  capabilities: () => '/capabilities',
  capabilitiesSearch: (q: string) => `/capabilities?q=${encodeURIComponent(q)}`,
  audit: () => '/audit',
  standards: () => '/standards',
  standardsFiltered: (filters: Record<string, string>) => `/standards?${new URLSearchParams(filters).toString()}`,
  standard: (key: string) => `/standards#${standardAnchor(key)}`,
  skills: () => '/standards/skills',
  goldenPaths: () => '/standards/golden-paths',
  world: (view: 'world' | 'network' = 'world') => `/world?view=${view}`,
  workOrders: () => '/work-orders',
  workOrder: (key: string) => `/work-orders/${encodeURIComponent(key)}`,
  customerRequests: () => '/customer-requests',
  customerRequest: (key: string) => `/customer-requests/${encodeURIComponent(key)}`,
  approvals: () => '/approvals',
  connections: () => '/connections',
  experience: () => '/experience',
  lesson: (id: string) => `/experience/lessons/${encodeURIComponent(id)}`,
  evolution: () => '/evolution',
  finops: () => '/finops',
  research: () => '/research',
  schedules: () => '/schedules',
  technologyRadar: () => '/technology-radar',
  academy: () => '/academy',
};

/** DOM id of a standard's card on the Standards tab (also its URL fragment). */
export function standardAnchor(key: string): string {
  return `standard-${key}`;
}

/** A company root unit is presented as the company page itself. */
export function unitHref(unit: { key: string; kind: OrgUnitKind }, companyKey: string): string {
  return unit.kind === 'company_root' ? paths.company(companyKey) : paths.unit(unit.key);
}

export function searchResultHref(result: SearchResult): string {
  switch (result.type) {
    case 'company':
      return paths.company(result.key);
    case 'org_unit':
      return paths.unit(result.key);
    case 'agent':
      return paths.agent(result.key);
    case 'role':
      return paths.role(result.key);
  }
}
