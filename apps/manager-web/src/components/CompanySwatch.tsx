import type { CSSProperties } from 'react';
import styles from './CompanySwatch.module.css';

const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;

/** Small identity swatch. Only well-formed hex colors from the API are applied. */
export function CompanySwatch({ color, size = 'md' }: { color: string | null | undefined; size?: 'md' | 'lg' }) {
  const style = color && HEX_COLOR.test(color) ? ({ '--swatch': color } as CSSProperties) : undefined;
  return <span aria-hidden className={[styles.swatch, size === 'lg' ? styles.lg : ''].join(' ')} style={style} />;
}
