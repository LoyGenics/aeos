import type { RouteObject } from 'react-router';
import { AuthGate } from '../auth/AuthGate';
import { AgentDetailPage } from '../features/agents/AgentDetailPage';
import { AgentsPage } from '../features/agents/AgentsPage';
import { AuditPage } from '../features/audit/AuditPage';
import { CapabilitiesPage } from '../features/capabilities/CapabilitiesPage';
import { CompanyPage } from '../features/organization/CompanyPage';
import { OrganizationIndex, OrganizationLayout } from '../features/organization/OrganizationLayout';
import { UnitDetailPage } from '../features/organization/UnitDetailPage';
import { OverviewPage } from '../features/overview/OverviewPage';
import { RolesPage } from '../features/roles/RolesPage';
import { GoldenPathsTab } from '../features/standards/GoldenPathsTab';
import { SkillsTab } from '../features/standards/SkillsTab';
import { StandardsLayout } from '../features/standards/StandardsLayout';
import { StandardsTab } from '../features/standards/StandardsTab';
import { NotFoundPage, RouteErrorBoundary } from '../features/system/SystemPages';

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
          {
            path: 'organization',
            Component: OrganizationLayout,
            children: [
              { index: true, Component: OrganizationIndex },
              { path: 'units/:unitKey', Component: UnitDetailPage },
              { path: ':companyKey', Component: CompanyPage },
            ],
          },
          { path: 'agents', Component: AgentsPage },
          { path: 'agents/:handle', Component: AgentDetailPage },
          { path: 'roles', Component: RolesPage },
          { path: 'capabilities', Component: CapabilitiesPage },
          {
            path: 'standards',
            Component: StandardsLayout,
            children: [
              { index: true, Component: StandardsTab },
              { path: 'skills', Component: SkillsTab },
              { path: 'golden-paths', Component: GoldenPathsTab },
            ],
          },
          { path: 'audit', Component: AuditPage },
          { path: '*', Component: NotFoundPage },
        ],
      },
    ],
  },
];
