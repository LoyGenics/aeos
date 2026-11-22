import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

/**
 * A text filter mirrored to the URL (`?key=`), committed after a debounce.
 * Returns the live input value (`draft`) and the committed value used for queries.
 * Changing the filter resets `?page=`.
 */
export function useDebouncedSearchParam(key: string, delayMs = 250) {
  const [searchParams, setSearchParams] = useSearchParams();
  const committed = searchParams.get(key) ?? '';
  const [draft, setDraft] = useState(committed);
  const [seen, setSeen] = useState(committed);
  const timer = useRef<number | undefined>(undefined);
  // The debounced write must merge into the URL as it is when the timer fires,
  // not as it was when the user typed (other filters may have changed since).
  const latestParams = useRef(searchParams);

  useEffect(() => {
    latestParams.current = searchParams;
  }, [searchParams]);

  // The URL changed from outside (back/forward, a link): adopt it.
  if (committed !== seen) {
    setSeen(committed);
    if (committed !== draft.trim()) setDraft(committed);
  }

  useEffect(() => {
    const pending = timer;
    return () => window.clearTimeout(pending.current);
  }, []);

  const onChange = useCallback(
    (value: string) => {
      setDraft(value);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const next = new URLSearchParams(latestParams.current);
        const trimmed = value.trim();
        if ((next.get(key) ?? '') === trimmed) return;
        if (trimmed) next.set(key, trimmed);
        else next.delete(key);
        next.delete('page');
        setSearchParams(next, { replace: true, preventScrollReset: true });
      }, delayMs);
    },
    [key, delayMs, setSearchParams],
  );

  return { draft, committed, onChange };
}

/** Immediate setter for discrete URL filters (selects, checkboxes, page). Keeps the scroll position. */
export function useSearchParamSetter() {
  const [, setSearchParams] = useSearchParams();
  return useCallback(
    (updates: Record<string, string | null>, options: { resetPage?: boolean } = { resetPage: true }) => {
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        for (const [name, value] of Object.entries(updates)) {
          if (value === null || value === '') next.delete(name);
          else next.set(name, value);
        }
        if (options.resetPage && !('page' in updates)) next.delete('page');
        return next;
      }, { preventScrollReset: true });
    },
    [setSearchParams],
  );
}
