import { useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import styles from './Field.module.css';

interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  className?: string;
  children: ReactNode;
}

export function SelectField({ label, className, children, ...selectProps }: SelectFieldProps) {
  const id = useId();
  return (
    <div className={[styles.field, className].filter(Boolean).join(' ')}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select id={id} className={styles.select} {...selectProps}>
        {children}
      </select>
    </div>
  );
}
