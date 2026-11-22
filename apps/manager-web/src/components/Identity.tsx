import { Link } from 'react-router';
import type { AgentRef } from '../api/types';
import { initials } from '../lib/format';
import { paths } from '../lib/routes';
import styles from './Identity.module.css';

/** Stable machine key (company key, unit key, agent handle). */
export function KeyText({ children }: { children: string }) {
  return <code className={styles.key}>{children}</code>;
}

export function Avatar({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  return (
    <span aria-hidden className={[styles.avatar, size === 'lg' ? styles.avatarLg : ''].join(' ')}>
      {initials(name)}
    </span>
  );
}

/** Occupant of a position: a link to the agent, or an explicit vacancy. */
export function Occupant({ agent, withAvatar = false }: { agent: AgentRef | null; withAvatar?: boolean }) {
  if (!agent) return <span className={styles.vacant}>Vacant</span>;
  return (
    <Link to={paths.agent(agent.handle)} className={styles.agentLink}>
      {withAvatar ? <Avatar name={agent.display_name} /> : null}
      <span className={styles.agentName}>{agent.display_name}</span>
    </Link>
  );
}
