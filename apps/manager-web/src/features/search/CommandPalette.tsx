import { BadgeCheck, Bot, Building2, Network, Search, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { SEARCH_MIN_LENGTH, useSearch } from '../../api/queries';
import type { SearchResult } from '../../api/types';
import { Button } from '../../components/Button';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { searchResultHref } from '../../lib/routes';
import styles from './CommandPalette.module.css';

export const SEARCH_DEBOUNCE_MS = 200;

const typeMeta: Record<SearchResult['type'], { label: string; Icon: LucideIcon }> = {
  company: { label: 'Company', Icon: Building2 },
  org_unit: { label: 'Unit', Icon: Network },
  agent: { label: 'Agent', Icon: Bot },
  role: { label: 'Role', Icon: BadgeCheck },
};

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  if (!open) return null;
  return <PaletteDialog onClose={onClose} />;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const term = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  const search = useSearch(term);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const titleId = useId();

  const ready = term.length >= SEARCH_MIN_LENGTH && query.trim().length >= SEARCH_MIN_LENGTH;
  const results = ready && search.data ? search.data : [];
  const active = results.length > 0 ? Math.min(activeIndex, results.length - 1) : -1;
  const optionId = (index: number) => `${listboxId}-option-${index}`;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
  });

  const select = (result: SearchResult) => {
    onClose();
    navigate(searchResultHref(result));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        onClose();
        return;
      case 'ArrowDown':
        if (results.length === 0) return;
        event.preventDefault();
        setActiveIndex((active + 1) % results.length);
        return;
      case 'ArrowUp':
        if (results.length === 0) return;
        event.preventDefault();
        setActiveIndex((active - 1 + results.length) % results.length);
        return;
      case 'Enter': {
        const result = results[active];
        if (result && document.activeElement === inputRef.current) {
          event.preventDefault();
          select(result);
        }
        return;
      }
      case 'Tab': {
        // Keep focus inside the dialog: input <-> close button.
        event.preventDefault();
        const next = document.activeElement === inputRef.current ? closeRef.current : inputRef.current;
        next?.focus();
        return;
      }
    }
  };

  let status: string;
  if (query.trim().length < SEARCH_MIN_LENGTH) status = `Type at least ${SEARCH_MIN_LENGTH} characters to search.`;
  else if (!ready || (search.isFetching && results.length === 0)) status = 'Searching…';
  else if (search.isError) status = 'Search is unavailable right now.';
  else if (results.length === 0) status = `No matches for “${term}”.`;
  else status = `${results.length} ${results.length === 1 ? 'result' : 'results'}`;

  return (
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        <h2 id={titleId} className="visually-hidden">
          Search the organization
        </h2>
        <div className={styles.inputRow}>
          <Search aria-hidden size={18} className={styles.inputIcon} />
          <input
            ref={inputRef}
            className={styles.input}
            type="text"
            role="combobox"
            aria-label="Search companies, units, agents and roles"
            aria-expanded={results.length > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? optionId(active) : undefined}
            placeholder="Search companies, units, agents, roles…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
          <Button ref={closeRef} variant="ghost" size="sm" iconOnly className={styles.close} onClick={onClose}>
            <X aria-hidden size={16} />
            <span className="visually-hidden">Close search</span>
          </Button>
        </div>
        <div className={styles.body}>
          <ul id={listboxId} role="listbox" aria-label="Search results" className={styles.list}>
            {results.map((result, index) => {
              const { label, Icon } = typeMeta[result.type];
              return (
                <li
                  key={`${result.type}:${result.key}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  className={styles.option}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => index !== active && setActiveIndex(index)}
                  onClick={() => select(result)}
                >
                  <span className={styles.optionIcon} aria-hidden>
                    <Icon size={16} />
                  </span>
                  <span className={styles.optionText}>
                    <span className={styles.optionTitle}>{result.title}</span>
                    {result.subtitle ? <span className={styles.optionSubtitle}>{result.subtitle}</span> : null}
                  </span>
                  <span className={styles.optionType}>{label}</span>
                </li>
              );
            })}
          </ul>
          <p className={results.length > 0 ? 'visually-hidden' : styles.status} role="status" aria-live="polite">
            {status}
          </p>
        </div>
        <div className={styles.footer} aria-hidden>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            navigate
          </span>
          <span>
            <kbd>↵</kbd>
            open
          </span>
          <span>
            <kbd>esc</kbd>
            close
          </span>
        </div>
      </div>
    </div>
  );
}
