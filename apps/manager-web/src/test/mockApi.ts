/**
 * In-memory stand-in for the Core API: stubs `fetch`, routes requests by
 * OpenAPI path template and records every call for assertions. Reply bodies
 * are type-checked against the generated contract types.
 */
import { vi } from 'vitest';
import type { HttpMethod, PathsWith, SuccessData } from '../api/client';
import type { Problem } from '../api/types';

export interface RecordedRequest {
  method: string;
  url: URL;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  credentials: RequestCredentials | undefined;
}

class MockReply {
  readonly status: number;
  readonly body: unknown;
  readonly contentType: string;

  constructor(status: number, body?: unknown, contentType = 'application/json') {
    this.status = status;
    this.body = body;
    this.contentType = contentType;
  }
}

/** RFC 9457 problem response. */
export function problem(status: number, title: string, extra: Partial<Problem> = {}): MockReply {
  return new MockReply(status, { type: 'about:blank', title, status, ...extra }, 'application/problem+json');
}

export function noContent(): MockReply {
  return new MockReply(204);
}

type Reply<T> = T | MockReply | ((request: RecordedRequest) => T | MockReply);

interface Route {
  method: string;
  template: string;
  pattern: RegExp;
  names: string[];
  reply: Reply<unknown>;
  status: number;
}

function compile(template: string): { pattern: RegExp; names: string[] } {
  const names: string[] = [];
  const source = template.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_match, name: string) => {
    names.push(name);
    return '([^/]+)';
  });
  return { pattern: new RegExp(`^${source}$`), names };
}

export class MockApi {
  readonly requests: RecordedRequest[] = [];
  readonly unmatched: RecordedRequest[] = [];
  private routes: Route[] = [];

  /** Register (or replace) a handler. Later registrations win. */
  on<M extends HttpMethod, P extends PathsWith<M>>(
    method: M,
    template: P,
    reply: Reply<SuccessData<P, M>>,
    options: { status?: number } = {},
  ): this {
    const { pattern, names } = compile(template);
    this.routes.unshift({
      method: method.toUpperCase(),
      template,
      pattern,
      names,
      reply: reply as Reply<unknown>,
      status: options.status ?? (method === 'post' ? 201 : 200),
    });
    return this;
  }

  /** Requests to a template (e.g. '/api/v1/agents'), optionally filtered by method. */
  calls(template: string, method?: string): RecordedRequest[] {
    return this.requests.filter(
      (request) => (method === undefined || request.method === method) && matchTemplate(template, request.path),
    );
  }

  readonly fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const base: RecordedRequest = {
      method,
      url,
      path: url.pathname,
      params: {},
      query: url.searchParams,
      headers,
      body,
      credentials: init.credentials,
    };

    for (const route of this.routes) {
      if (route.method !== method) continue;
      const match = route.pattern.exec(url.pathname);
      if (!match) continue;
      const params = Object.fromEntries(route.names.map((name, index) => [name, decodeURIComponent(match[index + 1] ?? '')]));
      const request = { ...base, params };
      this.requests.push(request);
      const result = typeof route.reply === 'function' ? (route.reply as (r: RecordedRequest) => unknown)(request) : route.reply;
      const reply = result instanceof MockReply ? result : new MockReply(route.status, result);
      return toResponse(reply);
    }

    this.requests.push(base);
    this.unmatched.push(base);
    return toResponse(problem(501, `Unmocked request: ${method} ${url.pathname}`));
  });
}

function matchTemplate(template: string, path: string): boolean {
  return compile(template).pattern.test(path);
}

function toResponse(reply: MockReply): Response {
  if (reply.status === 204 || reply.body === undefined) return new Response(null, { status: reply.status });
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'Content-Type': reply.contentType },
  });
}

/** Creates a MockApi and installs it as global `fetch` for the current test. */
export function installMockApi(): MockApi {
  const api = new MockApi();
  vi.stubGlobal('fetch', api.fetch);
  return api;
}
