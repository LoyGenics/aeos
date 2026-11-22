import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_DISCLAIMER } from '../features/agents/AgentDetailPage';
import { agentsPage, agentSummaries } from '../test/fixtures';
import { installDefaultApi, renderApp } from '../test/renderApp';

describe('agents & skills', () => {
  it('searches and filters the agent directory through the API', async () => {
    const api = installDefaultApi();
    const { user, router } = renderApp('/agents');

    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(1 + agentSummaries.length);
    expect(api.calls('/api/v1/agents')[0]!.query.get('per_page')).toBe('50');

    await user.type(screen.getByRole('searchbox', { name: 'Search agents' }), 'analyst');
    await waitFor(() => expect(api.calls('/api/v1/agents').at(-1)!.query.get('q')).toBe('analyst'));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2));
    expect(screen.getByRole('link', { name: 'Business Analyst Agent' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?q=analyst');

    await user.clear(screen.getByRole('searchbox', { name: 'Search agents' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Company' }), 'media');
    await waitFor(() => {
      const last = api.calls('/api/v1/agents').at(-1)!;
      expect(last.query.get('company')).toBe('media');
      expect(last.query.get('q')).toBeNull();
    });
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2));
    expect(screen.getByRole('link', { name: 'Media CEO Agent' })).toBeInTheDocument();
  });

  it('paginates with the meta returned by the API', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents', ({ query }) =>
      agentsPage(agentSummaries.slice(0, 2), { page: Number(query.get('page') ?? '1'), per_page: 2, total: 5 }),
    );
    const { user } = renderApp('/agents');

    expect(await screen.findByText('1–2 of 5 agents')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(api.calls('/api/v1/agents').at(-1)!.query.get('page')).toBe('2'));
    expect(await screen.findByText('3–4 of 5 agents')).toBeInTheDocument();
  });

  it('renders agent activity honestly and labels unit capabilities', async () => {
    installDefaultApi();
    renderApp('/agents/software.product-requirements.business-analyst');

    expect(await screen.findByRole('heading', { level: 1, name: /Business Analyst Agent/ })).toBeInTheDocument();
    expect(screen.getAllByText('No execution recorded').length).toBeGreaterThan(0);
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    expect(screen.queryByText(/running|idle/i)).not.toBeInTheDocument();
    expect(screen.getByText(CAPABILITY_DISCLAIMER)).toBeInTheDocument();

    // Reporting chain is rendered top-down, ending with the agent itself.
    const items = within(screen.getByRole('list', { name: 'Reporting chain' })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Group CEO'),
      expect.stringContaining('Software CEO'),
      expect.stringContaining('this agent'),
    ]);
  });

  it('highlights critical roles with zero positions as capability gaps', async () => {
    const api = installDefaultApi();
    const { user } = renderApp('/roles');

    const gapRow = (await screen.findByText('Chief Risk Officer')).closest('tr')!;
    expect(within(gapRow).getByText(/Capability gap/)).toBeInTheDocument();
    expect(screen.getByText('1', { selector: 'strong' }).parentElement).toHaveTextContent('1 critical-role gap');

    await user.click(screen.getByRole('checkbox', { name: 'Critical roles only' }));
    await waitFor(() => expect(api.calls('/api/v1/roles').at(-1)!.query.get('critical')).toBe('true'));
    await waitFor(() => expect(screen.queryByText('Product Manager')).not.toBeInTheDocument());
  });

  it('marks provisional capability taxonomy', async () => {
    installDefaultApi();
    renderApp('/capabilities');
    expect(await screen.findByText('Provisional taxonomy')).toBeInTheDocument();
    const row = screen.getByText('Requirements engineering').closest('tr')!;
    expect(within(row).getByText('Provisional')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Product & Requirements' })).toHaveAttribute(
      'href',
      '/organization/units/software.product-requirements',
    );
  });
});
