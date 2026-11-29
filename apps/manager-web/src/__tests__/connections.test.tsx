import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../api/queries';
import type { AiConnection, AiConnectionCreateRequest } from '../api/types';
import { credentialRefProblem } from '../features/connections/AiConnectionsPanel';
import { ConnectionsPage } from '../features/connections/ConnectionsPage';
import * as fx from '../test/fixtures';
import { installMockApi, problem } from '../test/mockApi';

// Fake, key-shaped values assembled at runtime so no credential-like literal is committed.
const FAKE_OPENAI_KEY = ['sk', 'proj', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('-');
const FAKE_ANTHROPIC_KEY = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz'].join('-');

function renderConnections() {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const router = createMemoryRouter([{ path: '/connections', Component: ConnectionsPage }], { initialEntries: ['/connections'] });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user };
}

function makeConnection(overrides: Partial<AiConnection> = {}): AiConnection {
  return {
    id: '44444444-4444-4444-8444-444444444401',
    key: 'gemini-google-login',
    display_name: 'Gemini CLI (Google login)',
    provider: 'google',
    auth_method: 'official_cli_login',
    credential_ref: 'cli:gemini',
    execution_backend_key: 'gemini-cli',
    capabilities: ['coding_agent_session', 'structured_text'],
    model_defaults: { coding_agent_session: 'gemini-3-pro' },
    data_residency: null,
    max_data_classification: 'internal',
    max_risk: 'high',
    billing_mode: 'subscription',
    pricing: { input_per_mtok_usd: null, output_per_mtok_usd: null },
    cost_company: fx.companyRefs.software,
    health_status: 'unknown',
    health_detail: null,
    health_checked_at: null,
    quota_status: 'unknown',
    quota_detail: null,
    quota_resets_at: null,
    status: 'active',
    retired_at: null,
    retired_by_principal_id: null,
    retirement_reason: null,
    created_by_principal_id: '22222222-2222-4222-8222-222222222222',
    backend_performance: { window_days: 90, completed: 0, unsuccessful: 0 },
    created_at: '2026-11-29T08:00:00Z',
    updated_at: '2026-11-29T08:00:00Z',
    ...overrides,
  };
}

describe('AI connections on the AI Connections & Runners page', () => {
  it('lists credential references honestly: unknown health stays unknown and no runs are not shown as success', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/ai_connections', ({ query }) => ({
        data:
          query.get('status') === 'retired'
            ? [makeConnection({ key: 'old-openai', display_name: 'Old OpenAI key', status: 'retired', retirement_reason: 'Key rotated', auth_method: 'api_key_env', credential_ref: 'env:OPENAI_API_KEY' })]
            : [
                makeConnection(),
                makeConnection({
                  id: '44444444-4444-4444-8444-444444444402',
                  key: 'openai-api-primary',
                  display_name: 'OpenAI API (primary)',
                  provider: 'openai',
                  auth_method: 'api_key_env',
                  credential_ref: 'env:OPENAI_API_KEY',
                  execution_backend_key: null,
                  health_status: 'healthy',
                  health_detail: 'probe ok',
                  quota_status: 'limited',
                  billing_mode: 'metered_api',
                  pricing: { input_per_mtok_usd: '1.25', output_per_mtok_usd: '10' },
                  backend_performance: null,
                }),
              ],
      }));
    const { user } = renderConnections();

    const list = await screen.findByRole('list', { name: 'AI connections' });
    const gemini = within(list).getByText('Gemini CLI (Google login)').closest('li') as HTMLElement;
    expect(within(gemini).getByText('cli:gemini')).toBeInTheDocument();
    expect(within(gemini).getByText('Credential reference (no secret stored)')).toBeInTheDocument();
    expect(within(gemini).getByText('Health unknown')).toBeInTheDocument();
    expect(within(gemini).getByText('Quota unknown')).toBeInTheDocument();
    expect(within(gemini).getByText('No recorded runs')).toBeInTheDocument();
    expect(within(gemini).queryByText('Healthy')).not.toBeInTheDocument();

    const openai = within(list).getByText('OpenAI API (primary)').closest('li') as HTMLElement;
    expect(within(openai).getByText('Healthy')).toBeInTheDocument();
    expect(within(openai).getByText('Quota limited')).toBeInTheDocument();
    expect(within(openai).getByText('metered: $1.25 in / $10 out per million tokens')).toBeInTheDocument();
    expect(within(openai).getByText('Not bound')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retired' }));
    expect(await screen.findByText('Retired: Key rotated')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Retire$/ })).not.toBeInTheDocument();
    expect(api.calls('/api/v1/ai_connections').map((r) => r.query.get('status'))).toEqual(['active', 'retired']);
  });

  it('adds a connection with a reference and refuses secrets before anything is sent', async () => {
    const api = installMockApi();
    let posted: AiConnectionCreateRequest | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-conn' })
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/ai_connections', { data: [] })
      .on('post', '/api/v1/ai_connections', ({ body }) => {
        posted = body as AiConnectionCreateRequest;
        return { data: makeConnection({ key: posted.key, display_name: posted.display_name, credential_ref: posted.credential_ref ?? null }) };
      });
    const { user } = renderConnections();

    expect(await screen.findByText('No active AI connections')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add connection' }));
    const form = screen.getByRole('form', { name: 'Add AI connection' });
    await user.type(within(form).getByLabelText('Key'), 'openai-api-primary');
    await user.type(within(form).getByLabelText('Display name'), 'OpenAI API (primary)');
    await user.type(within(form).getByLabelText('Provider'), 'openai');
    await user.click(within(form).getByLabelText('Structured text'));
    await user.type(within(form).getByLabelText('Credential reference'), FAKE_OPENAI_KEY);
    await waitFor(() => expect(within(form).getByLabelText('Cost attributed to')).toHaveValue('holding'));
    await user.click(within(form).getByRole('button', { name: 'Add connection' }));

    expect(await within(form).findByRole('alert')).toHaveTextContent(/never the secret itself/);
    expect(api.calls('/api/v1/ai_connections', 'POST')).toHaveLength(0);

    await user.clear(within(form).getByLabelText('Credential reference'));
    await user.type(within(form).getByLabelText('Credential reference'), 'env:OPENAI_API_KEY');
    await user.selectOptions(within(form).getByLabelText('Cost attributed to'), 'software');
    await user.click(within(form).getByRole('button', { name: 'Add connection' }));

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({
      key: 'openai-api-primary',
      provider: 'openai',
      auth_method: 'api_key_env',
      credential_ref: 'env:OPENAI_API_KEY',
      capabilities: ['structured_text'],
      cost_company_key: 'software',
      execution_backend_key: null,
      max_data_classification: 'internal',
    });
    expect(api.calls('/api/v1/ai_connections', 'POST')[0]?.headers.get('X-CSRF-Token')).toBe('csrf-conn');
  });

  it('shows the server problem when the control plane rejects a connection', async () => {
    const api = installMockApi();
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-conn' })
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/companies', { data: fx.companies })
      .on('get', '/api/v1/ai_connections', { data: [] })
      .on('post', '/api/v1/ai_connections', problem(422, 'Validation failed', { detail: 'Key has already been taken' }));
    const { user } = renderConnections();

    await user.click(await screen.findByRole('button', { name: 'Add connection' }));
    const form = screen.getByRole('form', { name: 'Add AI connection' });
    await user.type(within(form).getByLabelText('Key'), 'dup');
    await user.type(within(form).getByLabelText('Display name'), 'Duplicate');
    await user.type(within(form).getByLabelText('Provider'), 'local');
    await user.selectOptions(within(form).getByLabelText('Auth method'), 'local_model');
    await user.click(within(form).getByLabelText('Embedding'));
    await waitFor(() => expect(within(form).getByLabelText('Cost attributed to')).toHaveValue('holding'));
    await user.click(within(form).getByRole('button', { name: 'Add connection' }));

    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('Validation failed');
    expect(alert).toHaveTextContent('Key has already been taken');
  });

  it('retires a connection with a reason; nothing is ever deleted', async () => {
    const api = installMockApi();
    let retired = false;
    let reason: string | null = null;
    api
      .on('get', '/api/v1/csrf', { csrf_token: 'csrf-conn' })
      .on('get', '/api/v1/execution_backends', { data: [] })
      .on('get', '/api/v1/ai_connections', ({ query }) => ({
        data: (query.get('status') === 'retired') === retired ? [makeConnection(retired ? { status: 'retired', retirement_reason: reason } : {})] : [],
      }))
      .on('post', '/api/v1/ai_connections/{key}/retire', ({ body, params }) => {
        reason = (body as { reason: string }).reason;
        retired = true;
        return { data: makeConnection({ key: params['key'] ?? '', status: 'retired', retirement_reason: reason }) };
      });
    const { user } = renderConnections();

    const card = (await screen.findByText('Gemini CLI (Google login)')).closest('li') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Retire' }));
    const form = within(card).getByRole('form', { name: 'Retire gemini-google-login' });
    expect(within(form).getByRole('button', { name: 'Confirm retirement' })).toBeDisabled();
    await user.type(within(form).getByLabelText('Retirement reason'), 'Moving to an API key connection');
    await user.click(within(form).getByRole('button', { name: 'Confirm retirement' }));

    await waitFor(() => expect(reason).toBe('Moving to an API key connection'));
    expect(api.calls('/api/v1/ai_connections/{key}/retire')[0]?.params['key']).toBe('gemini-google-login');
    expect(await screen.findByText('No active AI connections')).toBeInTheDocument();
    expect(api.requests.some((r) => r.method === 'DELETE')).toBe(false);
  });

  it('checks credential references the same way the server does', () => {
    expect(credentialRefProblem('api_key_env', 'env:OPENAI_API_KEY')).toBeNull();
    expect(credentialRefProblem('api_key_env', 'cli:codex')).toMatch(/cannot use a cli: reference/);
    expect(credentialRefProblem('official_cli_login', '')).toMatch(/needs a credential reference/);
    expect(credentialRefProblem('local_model', '')).toBeNull();
    expect(credentialRefProblem('oauth_via_official_tool', `keychain:${FAKE_ANTHROPIC_KEY}`)).toMatch(/looks like a secret/);
    expect(credentialRefProblem('byor', 'AIzaSyD-abcdefghijklmnopqrstuvwxyz012345')).toMatch(/never the secret itself/);
  });
});
