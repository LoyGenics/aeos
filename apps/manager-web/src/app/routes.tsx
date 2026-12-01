import type { RouteObject } from 'react-router';
import { AuthGate } from '../auth/AuthGate';
import { SplashScreen } from '../auth/SignInScreen';
import { NotFoundPage, RouteErrorBoundary } from '../features/system/SystemPages';

// The shell (auth gate, app layout, error and not-found pages) is eager; every
// page is a route-level chunk loaded through React Router's `lazy`, so the
// router fetches it during navigation (no Suspense waterfall) and a failed
// chunk load surfaces in the nearest RouteErrorBoundary (ADR-0015).

function AppLoading() {
  return <SplashScreen label="Loading AEOS…" />;
}

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: AuthGate,
    ErrorBoundary: RouteErrorBoundary,
    HydrateFallback: AppLoading,
    children: [
      {
        // Pathless boundary so page crashes render inside the app shell.
        ErrorBoundary: RouteErrorBoundary,
        children: [
          {
            index: true,
            lazy: () => import('../features/overview/OverviewPage').then((m) => ({ Component: m.OverviewPage })),
          },
          {
            path: 'needs-you',
            lazy: () => import('../features/needs-you/NeedsYouPage').then((m) => ({ Component: m.NeedsYouPage })),
          },
          {
            path: 'world',
            lazy: () => import('../features/world/WorldDualViewPage').then((m) => ({ Component: m.WorldDualViewPage })),
          },
          {
            path: 'organization',
            lazy: () =>
              import('../features/organization/OrganizationLayout').then((m) => ({ Component: m.OrganizationLayout })),
            children: [
              {
                index: true,
                lazy: () =>
                  import('../features/organization/OrganizationLayout').then((m) => ({ Component: m.OrganizationIndex })),
              },
              {
                path: 'units/:unitKey',
                lazy: () =>
                  import('../features/organization/UnitDetailPage').then((m) => ({ Component: m.UnitDetailPage })),
              },
              {
                path: ':companyKey',
                lazy: () => import('../features/organization/CompanyPage').then((m) => ({ Component: m.CompanyPage })),
              },
            ],
          },
          {
            path: 'work-orders',
            lazy: () => import('../features/work/WorkOrdersPage').then((m) => ({ Component: m.WorkOrdersPage })),
          },
          {
            path: 'work-orders/:key',
            lazy: () => import('../features/work/WorkOrderDetailPage').then((m) => ({ Component: m.WorkOrderDetailPage })),
          },
          {
            path: 'customer-requests',
            lazy: () =>
              import('../features/customers/CustomerRequestsPage').then((m) => ({ Component: m.CustomerRequestsPage })),
          },
          {
            path: 'customer-requests/:key',
            lazy: () =>
              import('../features/customers/CustomerRequestDetailPage').then((m) => ({
                Component: m.CustomerRequestDetailPage,
              })),
          },
          {
            path: 'agents',
            lazy: () => import('../features/agents/AgentsPage').then((m) => ({ Component: m.AgentsPage })),
          },
          {
            path: 'agents/:handle',
            lazy: () => import('../features/agents/AgentDetailPage').then((m) => ({ Component: m.AgentDetailPage })),
          },
          {
            path: 'roles',
            lazy: () => import('../features/roles/RolesPage').then((m) => ({ Component: m.RolesPage })),
          },
          {
            path: 'capabilities',
            lazy: () => import('../features/capabilities/CapabilitiesPage').then((m) => ({ Component: m.CapabilitiesPage })),
          },
          {
            path: 'connections',
            lazy: () => import('../features/connections/ConnectionsPage').then((m) => ({ Component: m.ConnectionsPage })),
          },
          {
            path: 'standards',
            lazy: () => import('../features/standards/StandardsLayout').then((m) => ({ Component: m.StandardsLayout })),
            children: [
              {
                index: true,
                lazy: () => import('../features/standards/StandardsTab').then((m) => ({ Component: m.StandardsTab })),
              },
              {
                path: 'skills',
                lazy: () => import('../features/standards/SkillsTab').then((m) => ({ Component: m.SkillsTab })),
              },
              {
                path: 'golden-paths',
                lazy: () => import('../features/standards/GoldenPathsTab').then((m) => ({ Component: m.GoldenPathsTab })),
              },
            ],
          },
          {
            path: 'experience',
            lazy: () => import('../features/experience/ExperiencePage').then((m) => ({ Component: m.ExperiencePage })),
          },
          {
            path: 'experience/lessons/:lessonId',
            lazy: () => import('../features/experience/LessonDetailPage').then((m) => ({ Component: m.LessonDetailPage })),
          },
          {
            path: 'evolution',
            lazy: () => import('../features/evolution/EvolutionPage').then((m) => ({ Component: m.EvolutionPage })),
          },
          {
            path: 'finops',
            lazy: () => import('../features/finops/FinopsPage').then((m) => ({ Component: m.FinopsPage })),
          },
          {
            path: 'research',
            lazy: () => import('../features/research/ResearchPage').then((m) => ({ Component: m.ResearchPage })),
          },
          {
            path: 'approvals',
            lazy: () => import('../features/approvals/ApprovalsPage').then((m) => ({ Component: m.ApprovalsPage })),
          },
          {
            path: 'schedules',
            lazy: () => import('../features/schedules/SchedulesPage').then((m) => ({ Component: m.SchedulesPage })),
          },
          {
            path: 'technology-radar',
            lazy: () => import('../features/radar/TechnologyRadarPage').then((m) => ({ Component: m.TechnologyRadarPage })),
          },
          {
            path: 'academy',
            lazy: () => import('../features/academy/AcademyPage').then((m) => ({ Component: m.AcademyPage })),
          },
          {
            path: 'audit',
            lazy: () => import('../features/audit/AuditPage').then((m) => ({ Component: m.AuditPage })),
          },
          { path: '*', Component: NotFoundPage },
        ],
      },
    ],
  },
];
