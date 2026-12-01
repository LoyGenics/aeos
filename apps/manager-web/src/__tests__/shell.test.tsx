import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { problem } from '../test/mockApi';
import { installDefaultApi, renderApp } from '../test/renderApp';

describe('app shell', () => {
  it('renders all API-backed AEOS Human Manager modules as active navigation links', async () => {
    installDefaultApi();
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Primary' });

    const activeLinks: [string, string][] = [
      ['Enterprise Overview', '/'],
      ['Needs you', '/needs-you'],
      ['Living World', '/world?view=world'],
      ['Operations Network', '/world?view=network'],
      ['Organization Explorer', '/organization'],
      ['Work Orders', '/work-orders'],
      ['Customer Requests', '/customer-requests'],
      ['Agents & Skills', '/agents'],
      ['AI Connections & Runners', '/connections'],
      ['Scheduled Operations', '/schedules'],
      ['Standards & Compliance', '/standards'],
      ['Experience & Learning', '/experience'],
      ['Technology Radar', '/technology-radar'],
      ['Organization Evolution', '/evolution'],
      ['Costs & FinOps', '/finops'],
      ['Research Observatory', '/research'],
      ['Approvals', '/approvals'],
      ['Audit & Security', '/audit'],
    ];

    for (const [name, href] of activeLinks) {
      const link = within(nav).getByRole('link', { name });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute('href', href);
    }

    expect(within(nav).queryByText('Planned')).not.toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Enterprise Overview' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows enterprise identity, derived blueprint provenance and structural counts', async () => {
    installDefaultApi();
    renderApp('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'AEOS Holding' })).toBeInTheDocument();
    expect(screen.getByText('Not the canonical blueprint')).toBeInTheDocument();
    expect(screen.getByText(/derived from the v0\.3 demo export/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Blueprint 0\.3\.0 · Derived/ })).toBeInTheDocument();
    const counts = screen.getByRole('region', { name: 'Structural counts' });
    expect(within(counts).getByText('Departments').closest('div')).toHaveTextContent('109');
    expect(within(counts).getByText('Critical-role gaps').closest('div')).toHaveTextContent('1');
  });

  it('shows an API-unavailable screen when the session request fails', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/session', problem(503, 'Service Unavailable'));
    renderApp('/');
    expect(await screen.findByText('Can’t reach the AEOS Core API')).toBeInTheDocument();
  });

  it('returns to the sign-in screen when any request reports an expired session', async () => {
    const api = installDefaultApi();
    api.on('get', '/api/v1/enterprise', problem(401, 'Unauthorized'));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('lists blueprint imports and audit events', async () => {
    installDefaultApi();
    renderApp('/audit');
    expect(await screen.findByText('organization.blueprint_imported')).toBeInTheDocument();
    const imports = screen.getByRole('region', { name: 'Blueprint imports' });
    expect(within(imports).getByText('Applied')).toBeInTheDocument();
    expect(within(imports).getByText('aeos-holding')).toBeInTheDocument();
  });
});
