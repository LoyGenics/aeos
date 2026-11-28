import type { RouteObject } from 'react-router';
import { AuthGate } from '../auth/AuthGate';
import { AgentDetailPage } from '../features/agents/AgentDetailPage';
import { AgentsPage } from '../features/agents/AgentsPage';
import { ApprovalsPage } from '../features/approvals/ApprovalsPage';
import { AuditPage } from '../features/audit/AuditPage';
import { CapabilitiesPage } from '../features/capabilities/CapabilitiesPage';
import { ConnectionsPage } from '../features/connections/ConnectionsPage';
import { EvolutionPage } from '../features/evolution/EvolutionPage';
import { ExperiencePage } from '../features/experience/ExperiencePage';
import { FinopsPage } from '../features/finops/FinopsPage';
import { CompanyPage } from '../features/organization/CompanyPage';
import { OrganizationIndex, OrganizationLayout } from '../features/organization/OrganizationLayout';
import { UnitDetailPage } from '../features/organization/UnitDetailPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { ResearchPage } from '../features/research/ResearchPage';
import { RolesPage } from '../features/roles/RolesPage';
import { GoldenPathsTab } from '../features/standards/GoldenPathsTab';
import { SkillsTab } from '../features/standards/SkillsTab';
import { StandardsLayout } from '../features/standards/StandardsLayout';
import { StandardsTab } from '../features/standards/StandardsTab';
import { NotFoundPage, RouteErrorBoundary } from '../features/system/SystemPages';
import { WorkOrderDetailPage } from '../features/work/WorkOrderDetailPage';
import { WorkOrdersPage } from '../features/work/WorkOrdersPage';
import { WorldDualViewPage } from '../features/world/WorldDualViewPage';

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: AuthGate,
    ErrorBoundary: RouteErrorBoundary,
    children: [
      {
        // Pathless boundary so page crashes render inside the app shell.
        ErrorBoundary: RouteErrorBoundary,
        children: [
          { index: true, Component: OverviewPage },
          { path: 'world', Component: WorldDualViewPage },
          {
            path: 'organization',
            Component: OrganizationLayout,
            children: [
              { index: true, Component: OrganizationIndex },
              { path: 'units/:unitKey', Component: UnitDetailPage },
              { path: ':companyKey', Component: CompanyPage },
            ],
          },
          { path: 'work-orders', Component: WorkOrdersPage },
          { path: 'work-orders/:key', Component: WorkOrderDetailPage },
          { path: 'agents', Component: AgentsPage },
          { path: 'agents/:handle', Component: AgentDetailPage },
          { path: 'roles', Component: RolesPage },
          { path: 'capabilities', Component: CapabilitiesPage },
          { path: 'connections', Component: ConnectionsPage },
          {
            path: 'standards',
            Component: StandardsLayout,
            children: [
              { index: true, Component: StandardsTab },
              { path: 'skills', Component: SkillsTab },
              { path: 'golden-paths', Component: GoldenPathsTab },
            ],
          },
          { path: 'experience', Component: ExperiencePage },
          { path: 'evolution', Component: EvolutionPage },
          { path: 'finops', Component: FinopsPage },
          { path: 'research', Component: ResearchPage },
          { path: 'approvals', Component: ApprovalsPage },
          { path: 'audit', Component: AuditPage },
          { path: '*', Component: NotFoundPage },
        ],
      },
    ],
  },
];
