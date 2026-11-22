import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { installDefaultApi, renderApp } from '../test/renderApp';

describe('organization explorer', () => {
  it('opens the holding first and lists the holding before subsidiaries', async () => {
    installDefaultApi();
    renderApp('/organization');

    expect(await screen.findByRole('heading', { level: 1, name: 'AI Holding' })).toBeInTheDocument();
    const companyNav = screen.getByRole('navigation', { name: 'Companies' });
    const links = within(companyNav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining('Holding'),
      expect.stringContaining('Software'),
      expect.stringContaining('Media'),
    ]);
    expect(links[0]).toHaveAttribute('aria-current', 'page');

    // Executive domains are expanded by default; their offices are visible.
    const domains = screen.getByRole('list', { name: 'Executive domains' });
    expect(within(domains).getByRole('button', { name: /Executive & Strategy/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(within(domains).getByRole('button', { name: /Group Executive Office/ })).toBeInTheDocument();

    // Holding -> company drill-down via the subsidiaries section.
    expect(screen.getByRole('heading', { name: 'Subsidiaries' })).toBeInTheDocument();
  });

  it('drills from company to department to unit detail to agent', async () => {
    installDefaultApi();
    const { user } = renderApp('/organization');

    await screen.findByRole('heading', { level: 1, name: 'AI Holding' });
    await user.click(within(screen.getByRole('navigation', { name: 'Companies' })).getByRole('link', { name: /Software/ }));

    // Company header
    expect(await screen.findByRole('heading', { level: 1, name: 'Software & Digital Systems' })).toBeInTheDocument();
    expect(screen.getByText('Phần mềm & Hệ thống số')).toHaveAttribute('lang', 'vi');
    expect(screen.getByText('Vietnamese')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Software CEO Agent' }).length).toBeGreaterThan(0);
    expect(screen.getByText('Group CEO', { selector: 'dd' })).toBeInTheDocument();

    // Department tree: collapsed by default, expand with the disclosure button.
    const tree = screen.getByRole('list', { name: 'Departments' });
    const department = within(tree).getByRole('button', { name: /Product & Requirements/ });
    expect(department).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Business Analyst Agent' })).not.toBeInTheDocument();

    await user.click(department);
    expect(department).toHaveAttribute('aria-expanded', 'true');
    const positions = screen.getByRole('list', { name: 'Positions in Product & Requirements' });
    expect(within(positions).getByRole('link', { name: 'Business Analyst Agent' })).toBeInTheDocument();
    expect(within(positions).getByText('Vacant')).toBeInTheDocument();

    // Keyboard: the disclosure collapses again with Enter.
    department.focus();
    await user.keyboard('{Enter}');
    expect(department).toHaveAttribute('aria-expanded', 'false');

    // Drill into the department page.
    await user.click(screen.getByRole('link', { name: 'Open Product & Requirements' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Product & Requirements' })).toBeInTheDocument();
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumb).getByRole('link', { name: 'Organization' })).toHaveAttribute('href', '/organization');
    expect(within(breadcrumb).getByRole('link', { name: 'Software & Digital Systems' })).toHaveAttribute(
      'href',
      '/organization/software',
    );
    expect(screen.getByText('PRD, requirements, user stories, scope, acceptance criteria')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Requirements engineering' })).toBeInTheDocument();
    // Company list keeps the unit's company selected.
    expect(
      within(screen.getByRole('navigation', { name: 'Companies' })).getByRole('link', { name: /Software/ }),
    ).toHaveAttribute('aria-current', 'page');

    // Department -> agent
    const table = screen.getByRole('table');
    await user.click(within(table).getByRole('link', { name: 'Business Analyst Agent' }));
    expect(await screen.findByRole('heading', { level: 1, name: /Business Analyst Agent/ })).toBeInTheDocument();
  });

  it('shows a not-found state for unknown companies', async () => {
    installDefaultApi();
    renderApp('/organization/unknown-co');
    expect(await screen.findByText('Company not found')).toBeInTheDocument();
  });
});
