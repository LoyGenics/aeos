import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { THEME_STORAGE_KEY } from '../theme/theme';
import { mediaState } from '../test/setup';
import { installDefaultApi, renderApp } from '../test/renderApp';

describe('appearance', () => {
  it('persists the chosen theme and restores it on the next visit', async () => {
    installDefaultApi();
    const first = renderApp('/');

    await first.user.click(await screen.findByRole('button', { name: /account menu/i }));
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('light');

    await first.user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');

    first.unmount();
    delete document.documentElement.dataset.theme;

    const second = renderApp('/');
    await second.user.click(await screen.findByRole('button', { name: /account menu/i }));
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('follows the operating system when set to System', async () => {
    mediaState.prefersDark = true;
    installDefaultApi({ authenticated: false });
    renderApp('/');
    // The sign-in screen offers the same control.
    expect(await screen.findByRole('radio', { name: 'System' })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
