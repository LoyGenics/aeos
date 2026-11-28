/**
 * Typed, same-origin client for the AEOS Core API.
 *
 * - Request/response types are derived from the generated OpenAPI `paths`.
 * - The session cookie is HttpOnly; requests use `credentials: 'same-origin'`.
 * - Every non-GET request carries `X-CSRF-Token`. The token is cached and
 *   discarded whenever the server resets the session (sign-in / sign-out); a
 *   403 `…csrf-token-invalid` problem triggers one refetch-and-retry.
 * - Errors are RFC 9457 problem documents surfaced as `ApiError`.
 */
import type { paths, Problem } from './types';

export type HttpMethod = 'get' | 'post' | 'delete';

type Operation<P extends keyof paths, M extends HttpMethod> = NonNullable<paths[P][M]>;

/** Paths that declare the given method. */
export type PathsWith<M extends HttpMethod> = {
  [P in keyof paths]: [NonNullable<paths[P][M]>] extends [never] ? never : P;
}[keyof paths];

type Responses<O> = O extends { responses: infer R } ? R : never;
type JsonContent<R> = R extends { content: { 'application/json': infer T } } ? T : undefined;

/** JSON body of the 200/201 response (undefined for 204-only operations). */
export type SuccessData<P extends keyof paths, M extends HttpMethod> =
  Responses<Operation<P, M>> extends infer R
    ? R extends { 200: infer S }
      ? JsonContent<S>
      : R extends { 201: infer S }
        ? JsonContent<S>
        : undefined
    : never;

type Parameters_<O> = O extends { parameters: infer X } ? X : never;
type QueryOf<O> = Parameters_<O> extends { query?: infer Q } ? NonNullable<Q> : never;
type PathParamsOf<O> = Parameters_<O> extends { path: infer X } ? NonNullable<X> : never;
type BodyOf<O> = O extends { requestBody?: { content: { 'application/json': infer B } } }
  ? B
  : O extends { requestBody: { content: { 'application/json': infer B } } }
    ? B
    : never;
type BodyOptional<O> = O extends { requestBody: { content: { 'application/json': unknown } } } ? false : true;

export type QueryParams<P extends keyof paths, M extends HttpMethod = 'get'> = QueryOf<Operation<P, M>>;

export type RequestOptions<P extends keyof paths, M extends HttpMethod> = ([
  PathParamsOf<Operation<P, M>>,
] extends [never]
  ? { path?: undefined }
  : { path: PathParamsOf<Operation<P, M>> }) &
  ([QueryOf<Operation<P, M>>] extends [never] ? { query?: undefined } : { query?: QueryOf<Operation<P, M>> }) &
  ([BodyOf<Operation<P, M>>] extends [never]
    ? { body?: undefined }
    : BodyOptional<Operation<P, M>> extends true
      ? { body?: BodyOf<Operation<P, M>> }
      : { body: BodyOf<Operation<P, M>> }) & {
    signal?: AbortSignal;
  };

type OptionsArg<P extends keyof paths, M extends HttpMethod> =
  object extends RequestOptions<P, M> ? [options?: RequestOptions<P, M>] : [options: RequestOptions<P, M>];

/** A failed request, carrying the server's problem document (or a synthesized one). */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
    this.status = problem.status;
    this.problem = problem;
  }

  get isCsrfInvalid(): boolean {
    return this.status === 403 && this.problem.type.endsWith('csrf-token-invalid');
  }
}

/** The request never reached the API (offline, DNS, refused connection). */
export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super('The AEOS Core API could not be reached.', { cause });
    this.name = 'NetworkError';
  }
}

export function isApiError(error: unknown, status?: number): error is ApiError {
  return error instanceof ApiError && (status === undefined || error.status === status);
}

/** True when the API is down or misbehaving rather than rejecting the request. */
export function isUnavailableError(error: unknown): boolean {
  return error instanceof NetworkError || (error instanceof ApiError && error.status >= 500);
}

// ---------------------------------------------------------------------------
// CSRF token cache
// ---------------------------------------------------------------------------

let csrfToken: string | null = null;
let csrfRequest: Promise<string> | null = null;

export function setCsrfToken(token: string | null | undefined): void {
  csrfToken = token ?? null;
  csrfRequest = null;
}

export function clearCsrfToken(): void {
  setCsrfToken(null);
}

async function ensureCsrfToken(): Promise<string> {
  if (csrfToken) return csrfToken;
  csrfRequest ??= send('get', '/api/v1/csrf', {}).then(
    (body) => {
      csrfToken = body.csrf_token;
      csrfRequest = null;
      return body.csrf_token;
    },
    (error: unknown) => {
      csrfRequest = null;
      throw error;
    },
  );
  return csrfRequest;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

function buildUrl(template: string, pathParams?: Record<string, unknown>, query?: Record<string, unknown>): string {
  const path = template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = pathParams?.[name];
    if (value === undefined || value === null || value === '') {
      throw new Error(`Missing path parameter "${name}" for ${template}`);
    }
    return encodeURIComponent(String(value));
  });
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

function isProblem(value: unknown): value is Problem {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.title === 'string' && typeof candidate.status === 'number';
}

async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('json')) {
    try {
      body = await response.json();
    } catch {
      body = null;
    }
  }
  if (isProblem(body)) {
    return new ApiError({ ...body, type: body.type || 'about:blank', status: body.status || response.status });
  }
  return new ApiError({
    type: 'about:blank',
    title: response.statusText || `HTTP ${response.status}`,
    status: response.status,
  });
}

async function send<P extends PathsWith<M>, M extends HttpMethod>(
  method: M,
  path: P,
  options: RequestOptions<P, M>,
  attempt = 0,
): Promise<SuccessData<P, M>> {
  const { path: pathParams, query, body, signal } = options as {
    path?: Record<string, unknown>;
    query?: Record<string, unknown>;
    body?: unknown;
    signal?: AbortSignal;
  };

  const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' };
  if (method !== 'get') headers['X-CSRF-Token'] = await ensureCsrfToken();
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(buildUrl(path, pathParams, query), {
      method: method.toUpperCase(),
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new NetworkError(error);
  }

  if (!response.ok) {
    const error = await toApiError(response);
    if (method !== 'get' && attempt === 0 && error.isCsrfInvalid) {
      clearCsrfToken();
      return send(method, path, options, attempt + 1);
    }
    throw error;
  }

  if (response.status === 204) return undefined as SuccessData<P, M>;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as SuccessData<P, M>;
}

export const api = {
  get<P extends PathsWith<'get'>>(path: P, ...[options]: OptionsArg<P, 'get'>) {
    return send('get', path, (options ?? {}) as RequestOptions<P, 'get'>);
  },
  post<P extends PathsWith<'post'>>(path: P, ...[options]: OptionsArg<P, 'post'>) {
    return send('post', path, (options ?? {}) as RequestOptions<P, 'post'>);
  },
  delete<P extends PathsWith<'delete'>>(path: P, ...[options]: OptionsArg<P, 'delete'>) {
    return send('delete', path, (options ?? {}) as RequestOptions<P, 'delete'>);
  },
};
