import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router';
import { createQueryClient } from '../api/queries';
import { App } from '../app/App';
import { routes } from '../app/routes';
import * as fx from './fixtures';
import { installMockApi, problem, type MockApi } from './mockApi';

/** Renders the full app (real routes, providers and API client) at `path`. */
export function renderApp(path = '/') {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const view = render(<App router={router} queryClient={queryClient} />);
  return { ...view, router, queryClient, user };
}

/** Installs a contract-typed mock of every M1 endpoint, backed by fixtures. */
export function installDefaultApi({ authenticated = true }: { authenticated?: boolean } = {}): MockApi {
  const api = installMockApi();
  api
    .on('get', '/api/v1/csrf', { csrf_token: 'csrf-token-1' })
    .on('get', '/api/v1/session', authenticated ? fx.session : problem(401, 'Unauthorized'))
    .on('get', '/api/v1/enterprise', { data: fx.enterprise })
    .on('get', '/api/v1/companies', { data: fx.companies })
    .on('get', '/api/v1/companies/{key}', ({ params }) => {
      if (params.key === 'software') return { data: fx.softwareCompany };
      if (params.key === 'holding') return { data: fx.holdingCompany };
      return problem(404, 'Not Found', { detail: `No company with key ${params.key}` });
    })
    .on('get', '/api/v1/org_units/{key}', ({ params }) =>
      params.key === fx.productRequirementsUnit.key
        ? { data: fx.productRequirementsUnit }
        : problem(404, 'Not Found'),
    )
    .on('get', '/api/v1/agents', ({ query }) => {
      const q = (query.get('q') ?? '').toLowerCase();
      const company = query.get('company');
      const page = Number(query.get('page') ?? '1');
      const matches = fx.agentSummaries.filter(
        (agent) =>
          (!q || agent.display_name.toLowerCase().includes(q) || agent.handle.includes(q)) &&
          (!company || agent.company?.key === company),
      );
      return fx.agentsPage(matches, { page });
    })
    .on('get', '/api/v1/agents/{handle}', ({ params }) =>
      params.handle === fx.businessAnalystDetail.handle
        ? { data: fx.businessAnalystDetail }
        : problem(404, 'Not Found'),
    )
    .on('get', '/api/v1/agents/{handle}/performance', ({ params }) =>
      params.handle === fx.businessAnalystDetail.handle
        ? { data: { ...fx.emptyPerformance(), agent: fx.agents.businessAnalyst, data_origin: 'production' as const } }
        : problem(404, 'Not Found'),
    )
    .on('get', '/api/v1/agents/{handle}/capability_profile', ({ params }) =>
      params.handle === fx.businessAnalystDetail.handle ? { data: fx.emptyCapabilityProfile() } : problem(404, 'Not Found'),
    )
    .on('get', '/api/v1/action_items', fx.actionItemsPage([]))
    .on('get', '/api/v1/roles', ({ query }) => ({
      data: query.get('critical') === 'true' ? fx.roles.filter((role) => role.critical) : fx.roles,
    }))
    .on('get', '/api/v1/capabilities', { data: fx.capabilities })
    .on('get', '/api/v1/search', { data: fx.searchResults })
    .on('get', '/api/v1/blueprint_imports', { data: fx.blueprintImports })
    .on('get', '/api/v1/audit_events', { data: fx.auditEvents })
    .on('get', '/api/v1/registry', { data: fx.registrySummary })
    .on('get', '/api/v1/registry/standards', ({ query }) => {
      const q = (query.get('q') ?? '').toLowerCase();
      const data = fx.registryStandards.filter(
        (standard) =>
          (!query.get('kind') || standard.kind === query.get('kind')) &&
          (!query.get('status') || standard.status === query.get('status')) &&
          (!query.get('domain') || standard.domain === query.get('domain')) &&
          (!q || [standard.key, standard.name, standard.description].some((text) => text.toLowerCase().includes(q))),
      );
      return { data };
    })
    .on('get', '/api/v1/registry/skills', { data: fx.registrySkills })
    .on('get', '/api/v1/registry/golden_paths', { data: fx.registryGoldenPaths });
  return api;
}
