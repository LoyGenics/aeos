import type { ComponentProps, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import styles from './Button.module.css';

type Variant = 'primary' | 'secondary' | 'ghost';
type Size = 'sm' | 'md';

interface StyleProps {
  variant?: Variant;
  size?: Size;
  iconOnly?: boolean;
  block?: boolean;
}

function classes({ variant = 'secondary', size = 'md', iconOnly, block }: StyleProps, extra?: string): string {
  return [
    styles.button,
    styles[variant],
    size === 'sm' ? styles.sm : '',
    iconOnly ? styles.iconOnly : '',
    block ? styles.block : '',
    extra ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}

type ButtonProps = StyleProps & ComponentProps<'button'> & { children: ReactNode };

export function Button({ variant, size, iconOnly, block, className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={classes({ variant, size, iconOnly, block }, className)} {...rest} />;
}

type ButtonLinkProps = StyleProps & LinkProps;

export function ButtonLink({ variant, size, iconOnly, block, className, ...rest }: ButtonLinkProps) {
  return (
    <Link
      className={classes({ variant, size, iconOnly, block }, typeof className === 'string' ? className : undefined)}
      {...rest}
    />
  );
}
