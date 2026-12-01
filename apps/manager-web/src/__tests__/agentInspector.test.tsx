import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type { AgentLatestRun } from '../api/types';
import { AgentInspectorDrawer } from '../features/world/AgentInspectorDrawer';
import { agents, businessAnalystDetail, companyRefs, verifiedCapabilityProfile } from '../test/fixtures';
import { installMockApi } from '../test/mockApi';

const HANDLE = businessAnalystDetail.handle;
const LESSON_ID = '00000000-0000-4000-8000-0000000a1001';

const RECORDED: AgentLatestRun = {
  agent: agents.businessAnalyst,
  activity_state: 'recorded',
  run: {
    id: '00000000-0000-4000-8000-0000000a1000',
    status: 'completed',
    work_order_key: 'WO-0001',
    company: companyRefs.software,
    created_at: '2026-11-28T10:00:00Z',
    started_at: '2026-11-28T10:00:05Z',
    ended_at: '2026-11-28T10:12:00Z',
    metadata_recorded: true,
    backend: { key: 'claude-code-cli', contract: 'agent_session', provider: 'anthropic', client_version: '2.1.330' },
    model: { provider: 'anthropic', requested: 'sonnet', resolved: 'claude-sonnet-5-5', pinned: false },
    tools: ['Read', 'Edit', 'Bash'],
    memory_mode: 'consequence_aware',
    skip_experience: false,
    data_origin: 'production',
    usage: [
      { kind: 'input_tokens', unit: 'tokens', measurement: 'actual', amount: '25254', entries: 1 },
      { kind: 'output_tokens', unit: 'tokens', measurement: 'actual', amount: '1256', entries: 1 },
      { kind: 'cost', unit: 'USD', measurement: 'estimated', amount: '0.118', entries: 1 },
      { kind: 'tool_calls', unit: 'calls', measurement: 'unknown', amount: null, entries: 1 },
    ],
    served_lessons: [
      { id: LESSON_ID, version: 2, digest: `sha256:${'ab'.repeat(32)}`, disclosure_level: 'insight', visible: true, key: 'round-at-the-end', title: 'Round once at the end', status: 'verified' },
      { id: '00000000-0000-4000-8000-0000000a1002', version: 1, digest: `sha256:${'cd'.repeat(32)}`, disclosure_level: 'insight', visible: false, key: null, title: null, status: null },
    ],
  },
};

function renderInspector(latest: AgentLatestRun) {
  const api = installMockApi();
  api
    .on('get', '/api/v1/agents/{handle}', { data: businessAnalystDetail })
    .on('get', '/api/v1/agents/{handle}/latest_run', { data: latest })
    .on('get', '/api/v1/agents/{handle}/capability_profile', { data: verifiedCapabilityProfile });
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter(
    [
      {
        path: '/world',
        element: (
          <AgentInspectorDrawer
            agentHandle={HANDLE}
            scene={undefined}
            projection={undefined}
            companies={[]}
            workOrders={[]}
            onClose={() => undefined}
            onSelectAgent={() => undefined}
          />
        ),
      },
    ],
    { initialEntries: ['/world'] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return api;
}

describe('Agent Inspector execution and learning detail (C-18.3-02)', () => {
  it('shows the latest run’s backend, model, tools, usage by measurement class, served lessons and verified skills', async () => {
    renderInspector(RECORDED);

    const run = await screen.findByRole('region', { name: 'Latest run' });
    expect(await within(run).findByText('claude-code-cli')).toBeInTheDocument();
    expect(within(run).getByText(/agent session · 2\.1\.330/)).toBeInTheDocument();
    expect(within(run).getByText('claude-sonnet-5-5 (not pinned)')).toBeInTheDocument();
    expect(within(run).getByRole('link', { name: 'WO-0001' })).toHaveAttribute('href', '/work-orders/WO-0001');
    expect(within(within(run).getByRole('list', { name: 'Tools used' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Read',
      'Edit',
      'Bash',
    ]);
    const usage = within(run).getByLabelText('Recorded usage');
    expect(usage).toHaveTextContent('Input tokens25254 tokens (actual)');
    expect(usage).toHaveTextContent('Cost0.118 USD (estimated)');
    expect(usage).toHaveTextContent('Tool callsunknown (unknown)');

    const lessons = within(run).getByRole('list', { name: 'Lessons served' });
    expect(within(lessons).getByRole('link', { name: 'round-at-the-end v2' })).toHaveAttribute('href', `/experience/lessons/${LESSON_ID}`);
    expect(within(lessons).getByText('Lesson in a company you cannot see (v1)')).toBeInTheDocument();

    const skills = screen.getByRole('region', { name: 'Verified skills' });
    const verified = await within(skills).findByRole('list', { name: 'Verified skills of this agent' });
    expect(within(verified).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['impact-analysis · verified (2/2 held-out)']);
  });

  it('shows no model, tools or usage for a run that has not recorded its metadata yet', async () => {
    renderInspector({
      ...RECORDED,
      run: { ...RECORDED.run!, status: 'running', ended_at: null, metadata_recorded: false, model: null, tools: null, usage: [], served_lessons: [], skip_experience: null, backend: { ...RECORDED.run!.backend, client_version: null } },
    });

    const run = await screen.findByRole('region', { name: 'Latest run' });
    expect(await within(run).findByText(/has not recorded its execution metadata yet/)).toBeInTheDocument();
    expect(within(run).getByText('Not reported')).toBeInTheDocument();
    expect(within(run).getByText('Not reported.')).toBeInTheDocument();
    expect(within(run).getByText('No usage recorded for this run.')).toBeInTheDocument();
    expect(within(run).queryByText(/tokens/)).not.toBeInTheDocument();
  });

  it('reports no_activity_recorded when no run is recorded', async () => {
    renderInspector({ agent: agents.businessAnalyst, activity_state: 'no_activity_recorded', run: null });

    const run = await screen.findByRole('region', { name: 'Latest run' });
    expect(await within(run).findByText(/No activity recorded \(no_activity_recorded\)/)).toBeInTheDocument();
    expect(within(run).queryByText('claude-code-cli')).not.toBeInTheDocument();
  });
});
