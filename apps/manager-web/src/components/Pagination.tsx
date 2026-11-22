import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PageMeta } from '../api/types';
import { formatNumber } from '../lib/format';
import { Button } from './Button';
import styles from './Pagination.module.css';

interface PaginationProps {
  meta: PageMeta;
  onPageChange: (page: number) => void;
  noun?: string;
}

export function Pagination({ meta, onPageChange, noun = 'results' }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(meta.total / Math.max(1, meta.per_page)));
  const first = meta.total === 0 ? 0 : (meta.page - 1) * meta.per_page + 1;
  const last = Math.min(meta.total, meta.page * meta.per_page);
  return (
    <nav className={styles.pagination} aria-label="Pagination">
      <p aria-live="polite">
        {meta.total === 0
          ? `No ${noun}`
          : `${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(meta.total)} ${noun}`}
      </p>
      <div className={styles.controls}>
        <Button size="sm" onClick={() => onPageChange(meta.page - 1)} disabled={meta.page <= 1}>
          <ChevronLeft aria-hidden size={14} />
          Previous
        </Button>
        <span className="tabular">
          Page {formatNumber(meta.page)} of {formatNumber(totalPages)}
        </span>
        <Button size="sm" onClick={() => onPageChange(meta.page + 1)} disabled={meta.page >= totalPages}>
          Next
          <ChevronRight aria-hidden size={14} />
        </Button>
      </div>
    </nav>
  );
}
