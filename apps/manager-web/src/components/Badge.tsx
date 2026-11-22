import type { ReactNode } from 'react';
import styles from './Badge.module.css';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'outline';

interface BadgeProps {
  tone?: BadgeTone;
  size?: 'sm' | 'md';
  title?: string;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', size = 'md', title, children }: BadgeProps) {
  const className = [styles.badge, styles[tone], size === 'sm' ? styles.small : ''].filter(Boolean).join(' ');
  return (
    <span className={className} title={title}>
      {children}
    </span>
  );
}
