import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_DISCLAIMER } from '../features/agents/AgentDetailPage';
import {
  agents,
  agentsPage,
  agentSummaries,
  compatibilityDryRun,
  importResult,
  session,
  verifiedCapabilityProfile,
  verifiedPerformance,
} from '../test/fixtures';
import { problem } from '../test/mockApi';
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
    expect(candidate).toHaveTextContent('Cross technology');
    expect(candidate).not.toHaveTextContent('Quarantine recommended');
    expect(verified).not.toHaveTextContent('technology');
    expect(within(panel).getByText(/Profile version 2/)).toBeInTheDocument();
    expect(api.calls('/api/v1/agents/{handle}/capability_profile')).toHaveLength(1);
  });

  it('marks a transferred skill whose transfer the negative-transfer monitor flagged', async () => {
    const api = installDefaultApi();
    const verified = verifiedCapabilityProfile.skills[0]!;
    const candidate = verifiedCapabilityProfile.skills[1]!;
    const flagged = {
      ...candidate,
      status: 'suspended' as const,
      transfer: { ...candidate.transfer!, status: 'recognized' as const, compatibility_class: 'same_technology' as const,
                  quarantine_recommended: true, negative_transfer_detected_at: '2026-12-01T10:00:00Z' },
    };
    api.on('get', '/api/v1/agents/{handle}/capability_profile', { data: { ...verifiedCapabilityProfile, skills: [verified, flagged] } });
    renderApp('/agents/software.product-requirements.business-analyst');

    const table = await within(await screen.findByRole('region', { name: 'Verified skills' })).findByRole('table', { name: 'Agent skills' });
    const row = within(table).getAllByRole('row')[2];
    expect(row).toHaveTextContent('Same technology');
    expect(row).toHaveTextContent('Quarantine recommended');
  });

  it('shows the compatibility before import, then imports the package as a candidate', async () => {
    const api = installDefaultApi();
    api
      .on('post', '/api/v1/capability_packages/compatibility', { data: compatibilityDryRun('cross_technology') })
      .on('post', '/api/v1/capability_packages/import', { data: importResult('cross_technology') }, { status: 201 });
    const { user } = renderApp('/agents/software.product-requirements.business-analyst');

    const form = await screen.findByRole('form', { name: 'Import a capability package' });
    const importButton = within(form).getByRole('button', { name: 'Import as candidate' });
    expect(importButton).toBeDisabled();
    await user.click(within(form).getByRole('button', { name: 'Check compatibility' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Enter the id of a capability package stored here.');
    expect(api.calls('/api/v1/capability_packages/compatibility')).toHaveLength(0);

    const packageId = '11111111-1111-4111-8111-111111111111';
    await user.type(within(form).getByRole('textbox', { name: 'Package record id' }), packageId);
    await user.click(within(form).getByRole('button', { name: 'Check compatibility' }));
    const result = await within(form).findByRole('region', { name: 'Compatibility result' });
    expect(result).toHaveTextContent('Cross technology');
    expect(result).toHaveTextContent('without 2 technology-specific item(s)');
    expect(result).toHaveTextContent('at least 5 held-out Work Orders');
    expect(within(result).getByRole('list', { name: 'Compatibility reasons' })).toHaveTextContent('technology.not_used_by_recipient (cross)');
    expect(api.calls('/api/v1/capability_packages/compatibility')[0]!.body).toEqual({
      package_record_id: packageId,
      recipient: { agent_handle: 'software.product-requirements.business-analyst' },
    });
    expect(api.calls('/api/v1/capability_packages/import')).toHaveLength(0);

    await user.click(importButton);
    expect(await within(form).findByRole('status')).toHaveTextContent('Imported as a candidate skill (Cross technology).');
    expect(api.calls('/api/v1/capability_packages/import')).toHaveLength(1);
    await waitFor(() => expect(api.calls('/api/v1/agents/{handle}/capability_profile').length).toBeGreaterThan(1));
  });

  it('never offers the import of an incompatible package and shows why', async () => {
    const api = installDefaultApi();
    api.on('post', '/api/v1/capability_packages/compatibility', { data: compatibilityDryRun('incompatible') });
    const { user } = renderApp('/agents/software.product-requirements.business-analyst');

    const form = await screen.findByRole('form', { name: 'Import a capability package' });
    await user.type(within(form).getByRole('textbox', { name: 'Package record id' }), '11111111-1111-4111-8111-111111111111');
    await user.click(within(form).getByRole('button', { name: 'Check compatibility' }));
    const result = await within(form).findByRole('region', { name: 'Compatibility result' });
    expect(result).toHaveTextContent('Incompatible');
    expect(result).toHaveTextContent('Import is refused for this agent.');
    expect(result).toHaveTextContent('tools.none_available (incompatible)');
    expect(within(form).getByRole('button', { name: 'Import as candidate' })).toBeDisabled();
  });

  it('shows the refusal of a dry run (for example a quarantined package) verbatim', async () => {
    const api = installDefaultApi();
    api.on('post', '/api/v1/capability_packages/compatibility', problem(422, 'Capability operation rejected', {
      detail: 'package is quarantined for software', errors: { problems: ['package.quarantined'] },
    }));
    const { user } = renderApp('/agents/software.product-requirements.business-analyst');

    const form = await screen.findByRole('form', { name: 'Import a capability package' });
    await user.type(within(form).getByRole('textbox', { name: 'Package record id' }), '11111111-1111-4111-8111-111111111111');
    await user.click(within(form).getByRole('button', { name: 'Check compatibility' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Capability operation rejected. package is quarantined for software');
    expect(within(form).getByRole('button', { name: 'Import as candidate' })).toBeDisabled();
  });

  it('offers no import to a person without manage rights on the agent’s company', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/session', { ...session, grants: [{ role: 'viewer', scope_type: 'company', scope_key: 'software' }] });
    renderApp('/agents/software.product-requirements.business-analyst');

    await screen.findByRole('region', { name: 'Verified skills' });
    expect(screen.queryByRole('form', { name: 'Import a capability package' })).not.toBeInTheDocument();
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
