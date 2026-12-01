import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_DISCLAIMER } from '../features/agents/AgentDetailPage';
import { agents, agentsPage, agentSummaries, verifiedCapabilityProfile, verifiedPerformance } from '../test/fixtures';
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

  it('shows an empty verified-contribution panel for an agent without verified work', async () => {
    installDefaultApi();
    renderApp('/agents/software.product-requirements.business-analyst');

    const panel = await screen.findByRole('region', { name: 'Verified contributions' });
    expect(await within(panel).findByText('No verified contributions recorded')).toBeInTheDocument();
    expect(within(panel).getByText(/Workload: 1 assignment/)).toBeInTheDocument();
    expect(within(panel).queryByText(/%/)).not.toBeInTheDocument();
  });

  it('shows verified contributions, separate actual and estimated cost, and evidence-linked recognition', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents/{handle}/performance', {
      data: { ...verifiedPerformance, agent: agents.businessAnalyst, data_origin: 'production' },
    });
    renderApp('/agents/software.product-requirements.business-analyst');

    const panel = await screen.findByRole('region', { name: 'Verified contributions' });
    const metrics = await within(panel).findByLabelText('Verified contribution metrics');
    expect(within(metrics).getByText('Accepted Work Orders').nextSibling).toHaveTextContent('2');
    expect(within(metrics).getByText('1 rejected')).toBeInTheDocument();
    expect(within(metrics).getByText('67% / 67%')).toBeInTheDocument();
    expect(within(metrics).getByText('0.84 USD actual · 0.3 USD estimated')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'WO-0002' })).toHaveAttribute('href', '/work-orders/WO-0002');
    const recognition = within(panel).getByRole('list', { name: 'Recognition' });
    expect(within(recognition).getByText(/First accepted outcome/)).toBeInTheDocument();
    expect(within(recognition).getByRole('link', { name: 'WO-0001' })).toBeInTheDocument();
    expect(api.calls('/api/v1/agents/{handle}/performance')).toHaveLength(1);
  });

  it('shows no skills for an agent without recorded skills, never an implied proficiency', async () => {
    installDefaultApi();
    renderApp('/agents/software.product-requirements.business-analyst');

    const panel = await screen.findByRole('region', { name: 'Verified skills' });
    expect(await within(panel).findByText('No skills recorded')).toBeInTheDocument();
    expect(within(panel).queryByText(/Proficient|Demonstrated/)).not.toBeInTheDocument();
  });

  it('lists skills with status, derived proficiency, evidence and the profile version', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: verifiedCapabilityProfile });
    renderApp('/agents/software.product-requirements.business-analyst');

    const panel = await screen.findByRole('region', { name: 'Verified skills' });
    const table = await within(panel).findByRole('table', { name: 'Agent skills' });
    const [verified, candidate] = within(table).getAllByRole('row').slice(1);
    expect(verified).toHaveTextContent('impact-analysis');
    expect(verified).toHaveTextContent('verified');
    expect(verified).toHaveTextContent('Demonstrated (2/2 held-out)');
    expect(verified).toHaveTextContent('3 record(s), 1 assessment(s)');
    expect(candidate).toHaveTextContent('Unassessed');
    expect(candidate).toHaveTextContent('Transfer');
    expect(within(panel).getByText(/Profile version 2/)).toBeInTheDocument();
    expect(api.calls('/api/v1/agents/{handle}/capability_profile')).toHaveLength(1);
  });

  it('says so when the profile version reason is withheld for a company the viewer cannot see', async () => {
    const api = installDefaultApi();
    const withheld = { ...verifiedCapabilityProfile.current_version!, reason: null, snapshot_withheld: true, snapshot: null };
    api.on('get', '/api/v1/agents/{handle}/capability_profile', {
      data: { ...verifiedCapabilityProfile, current_version: withheld, versions: [withheld] },
    });
    renderApp('/agents/software.product-requirements.business-analyst');

    const panel = await screen.findByRole('region', { name: 'Verified skills' });
    expect(await within(panel).findByText(/Profile version 2 .* reason withheld \(another company\)/)).toBeInTheDocument();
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
