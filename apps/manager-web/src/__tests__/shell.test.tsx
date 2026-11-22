import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { problem } from '../test/mockApi';
import { installDefaultApi, renderApp } from '../test/renderApp';

describe('app shell', () => {
  it('renders planned modules as unavailable items, not links', async () => {
    installDefaultApi();
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Primary' });

    for (const name of [
      'Enterprise Overview',
      'Organization Explorer',
      'Agents & Skills',
      'Standards & Compliance',
      'Audit & Security',
    ]) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }

    const planned = [
      'Activity Network',
      'Work Orders',
      'AI Connections & Runners',
      'Organization Evolution',
      'Costs & FinOps',
      'Research Observatory',
      'Approvals',
    ];
    for (const name of planned) {
      expect(within(nav).queryByRole('link', { name: new RegExp(name) })).not.toBeInTheDocument();
      const item = within(nav).getByText(name).closest('[aria-disabled="true"]');
      expect(item).not.toBeNull();
      expect(item!.tagName).not.toBe('A');
      expect(item).toHaveAttribute('title', expect.stringMatching(/Planned for Milestones? \d/));
      expect(item).toHaveTextContent('Planned');
    }
    expect(within(nav).getByRole('link', { name: 'Enterprise Overview' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Standards & Compliance' })).toHaveAttribute('href', '/standards');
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
