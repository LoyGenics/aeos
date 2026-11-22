import { api, clearCsrfToken, isApiError, setCsrfToken } from './client';
import type { paths, SessionResponse } from './types';

export type SignInCredentials =
  paths['/api/v1/session']['post']['requestBody']['content']['application/json'];

/** Current principal, or `null` when the browser has no valid session (401). */
export async function fetchSession(signal?: AbortSignal): Promise<SessionResponse | null> {
  try {
    return await api.get('/api/v1/session', { signal });
  } catch (error) {
    if (isApiError(error, 401)) return null;
    throw error;
  }
}

/**
 * Signs in. The server resets the session, so the cached CSRF token is replaced
 * with the one returned in the response (or dropped, forcing a refetch).
 */
export async function signIn(credentials: SignInCredentials): Promise<SessionResponse> {
  const session = await api.post('/api/v1/session', { body: credentials });
  setCsrfToken(session.csrf_token);
  return session;
}

/** Signs out. The server resets the session, invalidating the cached CSRF token. */
export async function signOut(): Promise<void> {
  try {
    await api.delete('/api/v1/session');
  } finally {
    clearCsrfToken();
  }
}
