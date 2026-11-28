/**
 * Server-Sent Events subscription to the Living World projection
 * (GET /api/v1/world/stream, ADR-0015). Each `projection` event carries the
 * same `{ data }` document as GET /api/v1/world/projection, so it is written
 * straight into the TanStack Query cache entry the REST query owns.
 *
 * The EventSource is same-origin (through the dev proxy in development), so the
 * HttpOnly session cookie is sent without `withCredentials`.
 */
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { VisualStateProjection } from './types';

/**
 * `connecting` — opening or reconnecting (EventSource retries on its own);
 * `open` — receiving pushes; `unavailable` — no EventSource support or the
 * server refused the stream. Callers poll whenever the state is not `open`.
 */
export type WorldStreamState = 'connecting' | 'open' | 'unavailable';

export const WORLD_STREAM_PATH = '/api/v1/world/stream';

export function worldStreamUrl(query: Record<string, unknown> = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${WORLD_STREAM_PATH}?${qs}` : WORLD_STREAM_PATH;
}

function parseProjectionEvent(raw: unknown): VisualStateProjection | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as { data?: unknown };
    const data = parsed.data as Partial<VisualStateProjection> | undefined;
    if (!data || data.schema !== 'aeos.visual-state-projection/v1' || !Array.isArray(data.agents)) return null;
    return data as VisualStateProjection;
  } catch {
    return null;
  }
}

/**
 * Keeps `queryKey` up to date from the projection stream and reports the
 * connection state so the REST query can fall back to polling.
 */
export function useWorldProjectionStream(queryKey: QueryKey, query: Record<string, unknown> = {}): WorldStreamState {
  const queryClient = useQueryClient();
  const supported = typeof globalThis.EventSource === 'function';
  const [state, setState] = useState<WorldStreamState>(supported ? 'connecting' : 'unavailable');
  const url = worldStreamUrl(query);
  const keyHash = JSON.stringify(queryKey);

  useEffect(() => {
    if (!supported) return undefined;
    const key = JSON.parse(keyHash) as QueryKey;
    const source = new EventSource(url);

    const onOpen = () => setState('open');
    const onProjection = (event: MessageEvent) => {
      const projection = parseProjectionEvent(event.data);
      if (projection) queryClient.setQueryData(key, projection);
    };
    const onError = () => {
      // CLOSED: the server refused the stream (401/403/422, wrong content type)
      // and EventSource will not retry. CONNECTING: it is reconnecting, e.g.
      // after the server's bounded stream lifetime elapsed.
      setState(source.readyState === EventSource.CLOSED ? 'unavailable' : 'connecting');
    };

    source.addEventListener('open', onOpen);
    source.addEventListener('projection', onProjection as EventListener);
    source.addEventListener('error', onError);
    return () => {
      source.removeEventListener('open', onOpen);
      source.removeEventListener('projection', onProjection as EventListener);
      source.removeEventListener('error', onError);
      source.close();
    };
  }, [supported, url, keyHash, queryClient]);

  return state;
}
