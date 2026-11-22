import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { session } from '../test/fixtures';
import { noContent, problem } from '../test/mockApi';
import { installDefaultApi, renderApp } from '../test/renderApp';

async function fillAndSubmit(user: ReturnType<typeof renderApp>['user']) {
  await user.type(await screen.findByLabelText('Email'), 'manager@aeos.test');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery staple');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('authentication', () => {
  it('shows the sign-in screen when the session is missing, then establishes a session with a CSRF header', async () => {
    const api = installDefaultApi({ authenticated: false });
    api.on('post', '/api/v1/session', { ...session, csrf_token: 'csrf-token-2' });
    const { user } = renderApp('/organization/units/software.product-requirements');

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument();

    await fillAndSubmit(user);

    // The app shell renders and keeps the originally requested URL.
    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Product & Requirements' })).toBeInTheDocument();

    const [csrfCall] = api.calls('/api/v1/csrf', 'GET');
    const [signIn] = api.calls('/api/v1/session', 'POST');
    expect(csrfCall).toBeDefined();
    expect(signIn).toBeDefined();
    expect(api.requests.indexOf(csrfCall!)).toBeLessThan(api.requests.indexOf(signIn!));
    expect(signIn!.headers.get('X-CSRF-Token')).toBe('csrf-token-1');
    expect(signIn!.headers.get('Content-Type')).toBe('application/json');
    expect(signIn!.credentials).toBe('same-origin');
    expect(signIn!.body).toEqual({ email: 'manager@aeos.test', password: 'correct horse battery staple' });
    expect(api.unmatched).toEqual([]);
  });

  it('uses the CSRF token issued with the new session for the next non-GET request (sign-out)', async () => {
    const api = installDefaultApi({ authenticated: false });
    api.on('post', '/api/v1/session', { ...session, csrf_token: 'csrf-token-2' });
    api.on('delete', '/api/v1/session', noContent());
    const { user } = renderApp('/');

    await fillAndSubmit(user);
    await user.click(await screen.findByRole('button', { name: /account menu/i }));
    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    const [signOut] = api.calls('/api/v1/session', 'DELETE');
    expect(signOut!.headers.get('X-CSRF-Token')).toBe('csrf-token-2');
    // The stale pre-sign-in token was not reused and no extra token fetch was needed.
    expect(api.calls('/api/v1/csrf', 'GET')).toHaveLength(1);
  });

  it('refetches the CSRF token and retries once when the server rejects it', async () => {
    const api = installDefaultApi({ authenticated: false });
    let tokenRequests = 0;
    api.on('get', '/api/v1/csrf', () => ({ csrf_token: `csrf-token-${++tokenRequests}` }));
    api.on('post', '/api/v1/session', ({ headers }) =>
      headers.get('X-CSRF-Token') === 'csrf-token-2'
        ? session
        : problem(403, 'Forbidden', { type: 'https://aeos.dev/problems/csrf-token-invalid' }),
    );
    const { user } = renderApp('/');

    await fillAndSubmit(user);

    expect(await screen.findByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    const attempts = api.calls('/api/v1/session', 'POST').map((call) => call.headers.get('X-CSRF-Token'));
    expect(attempts).toEqual(['csrf-token-1', 'csrf-token-2']);
  });

  it('explains rate limiting and invalid credentials', async () => {
    const api = installDefaultApi({ authenticated: false });
    api.on('post', '/api/v1/session', problem(429, 'Too Many Requests'));
    const { user } = renderApp('/');

    await fillAndSubmit(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/too many sign-in attempts/i);

    api.on('post', '/api/v1/session', problem(401, 'Unauthorized'));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/email or password is incorrect/i));
  });

  it('shows the signed-in principal in the user menu', async () => {
    installDefaultApi();
    const { user } = renderApp('/');
    await user.click(await screen.findByRole('button', { name: /account menu/i }));
    const menu = screen.getByRole('group', { name: 'Account' });
    expect(within(menu).getByText('manager@aeos.test')).toBeInTheDocument();
    expect(within(menu).getByText('Enterprise admin')).toBeInTheDocument();
  });
});
