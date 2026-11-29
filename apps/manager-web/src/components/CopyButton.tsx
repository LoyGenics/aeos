import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './Button';
import styles from './CopyButton.module.css';

type CopyState = 'idle' | 'copied' | 'failed';

/** Copies `value` to the clipboard and announces the result. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const pending = timer;
    return () => window.clearTimeout(pending.current);
  }, []);

  const copy = async () => {
    window.clearTimeout(timer.current);
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    timer.current = window.setTimeout(() => setState('idle'), 2500);
  };

  return (
    <span className={styles.wrap}>
      <Button size="sm" variant="ghost" iconOnly onClick={() => void copy()} title={label}>
        {state === 'copied' ? <Check aria-hidden size={14} /> : <Copy aria-hidden size={14} />}
        <span className="visually-hidden">{label}</span>
      </Button>
      <span className={[styles.status, state === 'failed' ? styles.failed : ''].join(' ')} role="status">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : ''}
      </span>
    </span>
  );
}
