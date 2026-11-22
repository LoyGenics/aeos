import { Search } from 'lucide-react';
import { useId, type InputHTMLAttributes } from 'react';
import styles from './Field.module.css';

interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  hideLabel?: boolean;
  className?: string;
}

export function SearchField({ label, hideLabel, className, ...inputProps }: SearchFieldProps) {
  const id = useId();
  return (
    <div className={[styles.field, className].filter(Boolean).join(' ')}>
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : styles.label}>
        {label}
      </label>
      <div className={styles.searchWrap}>
        <Search aria-hidden size={16} className={styles.searchIcon} />
        <input id={id} type="search" className={[styles.input, styles.searchInput].join(' ')} {...inputProps} />
      </div>
    </div>
  );
}
