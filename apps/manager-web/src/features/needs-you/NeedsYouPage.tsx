import { ArrowRight, CircleAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { useActionItems } from '../../api/actionItems';
import type { ActionItem, ActionItemsMeta } from '../../api/types';
import { Badge } from '../../components/Badge';
import { ButtonLink } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, pluralize } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { evidenceHref, kindMeta, stepLink } from './actionItemKinds';
import styles from './NeedsYouPage.module.css';

export const NEEDS_YOU_NOTE =
  'Human steps waiting in the companies you can see. AEOS never lets an agent or a service approve, accept, verify or assess: each step is performed by a person on the linked page, which checks its rule again.';

export function NeedsYouPage() {
  useDocumentTitle('Needs you');
  const items = useActionItems();
  const [onlyMine, setOnlyMine] = useState(false);
  const toggleId = useId();

  return (
    <>
      <PageHeader eyebrow="Enterprise" title="Needs you" description={NEEDS_YOU_NOTE} />
      {items.isPending ? (
        <LoadingState label="Loading pending human actions" rows={6} />
      ) : items.isError ? (
        <ErrorState error={items.error} resource="Pending human actions" onRetry={() => void items.refetch()} />
      ) : items.data.meta.total === 0 ? (
        <EmptyState
          title="Nothing is waiting for a person"
          description="No approval, acceptance, verification, assessment, practice decision or backend unblock step is pending in the companies you can see."
        />
      ) : (
        <div className={styles.page}>
          <div className={styles.summary} role="status">
            <span>
              {pluralize(items.data.meta.total, 'pending step')} · {items.data.meta.eligible} you can act on
            </span>
            <label className={styles.toggle} htmlFor={toggleId}>
              <input id={toggleId} type="checkbox" checked={onlyMine} onChange={(event) => setOnlyMine(event.target.checked)} />
              Only steps I can act on
            </label>
          </div>
          <Groups items={items.data.data} meta={items.data.meta} onlyMine={onlyMine} />
        </div>
      )}
    </>
  );
}

function Groups({ items, meta, onlyMine }: { items: ActionItem[]; meta: ActionItemsMeta; onlyMine: boolean }) {
  const groups = meta.kinds
    .filter((group) => group.total > 0)
    .map((group) => ({
      ...group,
      items: items.filter((item) => item.kind === group.kind && (!onlyMine || item.eligible_to_act)),
    }))
    .filter((group) => !onlyMine || group.items.length > 0);

  if (groups.length === 0) {
    return <EmptyState compact title="No step you can act on" description="Every pending step needs someone else, or is blocked." />;
  }

  return (
    <>
      {groups.map((group) => {
        const label = kindMeta(group.kind);
        return (
          <Panel
            key={group.kind}
            title={`${label.label} (${group.total})`}
            description={
              group.returned < group.total
                ? `${label.description} Showing the ${group.returned} oldest of ${group.total}.`
                : label.description
            }
          >
            <ul role="list" className={styles.items} aria-label={label.label}>
              {group.items.map((item) => (
                <li key={item.id}>
                  <ActionItemCard item={item} />
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
    </>
  );
}

function ActionItemCard({ item }: { item: ActionItem }) {
  const link = stepLink(item);
  const headingId = useId();
  return (
    <article className={styles.card} aria-labelledby={headingId}>
      <header className={styles.cardHeader}>
        <div className={styles.titleGroup}>
          <div className={styles.badges}>
            {item.eligible_to_act ? (
              <Badge tone="success">
                <ShieldCheck aria-hidden size={13} /> You can act
              </Badge>
            ) : (
              <Badge tone="outline">
                <ShieldOff aria-hidden size={13} /> Not eligible
              </Badge>
            )}
            {item.blocker ? <Badge tone="warning">Blocked</Badge> : null}
          </div>
          <h3 id={headingId} className={styles.title}>
            {item.subject.key ? <KeyText>{item.subject.key}</KeyText> : null}
            <span>{item.title}</span>
          </h3>
        </div>
        <div className={styles.meta}>
          {item.company ? <span>{item.company.name}</span> : <span>Enterprise-wide</span>}
          {item.agent ? <span>Agent: {item.agent.display_name}</span> : null}
          {item.waiting_since ? <span>Waiting since {formatDateTime(item.waiting_since)}</span> : null}
        </div>
      </header>

      <dl className={styles.facts}>
        <div>
          <dt>What to do</dt>
          <dd>{item.action}</dd>
        </div>
        <div>
          <dt>Acceptance rule</dt>
          <dd>{item.acceptance_rule}</dd>
        </div>
        {item.eligible_to_act ? null : (
          <div>
            <dt>Why you cannot act</dt>
            <dd>{item.ineligibility_reason}</dd>
          </div>
        )}
      </dl>

      {item.blocker ? (
        <p className={styles.blocker}>
          <CircleAlert aria-hidden size={14} />
          <span>Blocked: {item.blocker}</span>
        </p>
      ) : null}

      {item.evidence.length > 0 ? (
        <div className={styles.evidence}>
          <h4 className={styles.evidenceTitle}>Evidence</h4>
          <ul role="list" className={styles.evidenceList}>
            {item.evidence.map((evidence) => {
              const href = evidenceHref(evidence, item);
              return (
                <li key={`${evidence.kind}:${evidence.ref}`}>
                  {href ? <Link to={href}>{evidence.label}</Link> : <span className={styles.evidenceText}>{evidence.label}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {link ? (
        <div className={styles.actions}>
          <ButtonLink to={link.to} variant={item.eligible_to_act && !item.blocker ? 'primary' : 'secondary'} size="sm">
            <span>{item.eligible_to_act ? link.label : `View: ${link.label.toLowerCase()}`}</span>
            <ArrowRight aria-hidden size={14} />
          </ButtonLink>
        </div>
      ) : null}
    </article>
  );
}
