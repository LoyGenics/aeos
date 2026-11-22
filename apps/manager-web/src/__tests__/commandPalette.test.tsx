import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { installDefaultApi, renderApp } from '../test/renderApp';

describe('command palette', () => {
  it('opens with Ctrl+K, searches after two characters and navigates with the keyboard', async () => {
    const api = installDefaultApi();
    const { user, router } = renderApp('/');
    await screen.findByRole('navigation', { name: 'Primary' });

    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Search the organization' });
    const input = within(dialog).getByRole('combobox');
    expect(input).toHaveFocus();

    await user.type(input, 's');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Type at least 2 characters');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(api.calls('/api/v1/search')).toHaveLength(0);

    await user.type(input, 'o');
    const options = await within(dialog).findAllByRole('option');
    expect(options).toHaveLength(3);
    const searchCall = api.calls('/api/v1/search').at(-1)!;
    expect(searchCall.query.get('q')).toBe('so');
    expect(searchCall.query.get('limit')).toBe('20');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', options[0]!.id);

    await user.keyboard('{ArrowDown}');
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', options[1]!.id);

    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/agents/software.product-requirements.business-analyst'),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: /Business Analyst Agent/ })).toBeInTheDocument();
  });

  it('opens from the top bar, routes a clicked result and closes with Escape', async () => {
    installDefaultApi();
    const { user, router } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: /search companies, units, agents, roles/i }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'software');
    await user.click(await within(dialog).findByRole('option', { name: /Software & Digital Systems/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/organization/software'));

    await user.keyboard('{Meta>}k{/Meta}');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
