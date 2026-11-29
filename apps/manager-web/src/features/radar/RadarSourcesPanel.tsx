import { CircleAlert, ShieldCheck } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useCompanies } from '../../api/queries';
import { useCreateRadarSource, useRadarSources, useRetireRadarSource } from '../../api/scheduling';
import type { RadarSourceKind } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { ErrorState, LoadingState } from '../../components/States';
import { formatDateTime } from '../../lib/format';
import { formatProblemError } from '../work/workFormat';
import styles from './TechnologyRadarPage.module.css';

/** Public endpoints the server accepts for each source kind (HTTPS on the canonical host only). */
export const SOURCE_PRESETS: Record<RadarSourceKind, { key: string; name: string; baseUrl: string; label: string }> = {
  npm_registry: { key: 'npm-registry', name: 'npm registry', baseUrl: 'https://registry.npmjs.org', label: 'npm registry' },
  rubygems_api: { key: 'rubygems', name: 'RubyGems.org API', baseUrl: 'https://rubygems.org', label: 'RubyGems.org API' },
  github_releases: {
    key: 'github-releases',
    name: 'GitHub releases API',
    baseUrl: 'https://api.github.com',
    label: 'GitHub releases (unauthenticated)',
  },
  osv_advisories: {
    key: 'osv',
    name: 'OSV.dev vulnerability API',
    baseUrl: 'https://api.osv.dev',
    label: 'OSV.dev security advisories (npm, RubyGems)',
  },
};

const KINDS = Object.keys(SOURCE_PRESETS) as RadarSourceKind[];

/**
 * Authorized radar sources: the only endpoints a radar scan may fetch. A person
 * who manages the company authorizes or retires them; history is kept.
 */
export function RadarSourcesPanel({ companyFilter }: { companyFilter: string }) {
  const id = useId();
  const companies = useCompanies();
  const sources = useRadarSources({ company: companyFilter || undefined });
  const create = useCreateRadarSource();
  const retire = useRetireRadarSource();
  const companyList = companies.data ?? [];
  const [companyKey, setCompanyKey] = useState('');
  const [kind, setKind] = useState<RadarSourceKind>('npm_registry');
  const [key, setKey] = useState(SOURCE_PRESETS.npm_registry.key);
  const [name, setName] = useState(SOURCE_PRESETS.npm_registry.name);
  const [baseUrl, setBaseUrl] = useState(SOURCE_PRESETS.npm_registry.baseUrl);
  const [note, setNote] = useState('');
  const effectiveCompany = companyKey || companyFilter || companyList[0]?.key || '';
  const list = sources.data ?? [];

  const chooseKind = (next: RadarSourceKind) => {
    setKind(next);
    setKey(SOURCE_PRESETS[next].key);
    setName(SOURCE_PRESETS[next].name);
    setBaseUrl(SOURCE_PRESETS[next].baseUrl);
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending || !effectiveCompany) return;
    create.mutate(
      { company_key: effectiveCompany, key: key.trim(), name: name.trim(), kind, base_url: baseUrl.trim(), note: note.trim() || null },
      { onSuccess: () => setNote('') },
    );
  };

  const error = create.isError ? formatProblemError(create.error) : retire.isError ? formatProblemError(retire.error) : null;

  return (
    <Panel
      title="Authorized sources"
      description="A radar scan fetches only from active sources listed here, over HTTPS on each kind's public host. Retiring a source stops future fetches; entries already recorded keep their evidence."
    >
      {sources.isPending ? (
        <LoadingState label="Loading sources" rows={2} />
      ) : sources.isError ? (
        <ErrorState error={sources.error} resource="Sources" compact onRetry={() => void sources.refetch()} />
      ) : list.length === 0 ? (
        <p className={styles.hint}>No source is authorized yet, so a scan cannot fetch anything.</p>
      ) : (
        <ul role="list" className={styles.sourceList} aria-label="Authorized sources">
          {list.map((source) => (
            <li key={source.id} className={styles.sourceItem}>
              <div className={styles.sourceMeta}>
                <div className={styles.badges}>
                  <Badge tone={source.status === 'active' ? 'success' : 'outline'}>
                    {source.status === 'active' ? 'Active' : 'Retired'}
                  </Badge>
                  <strong>{source.name}</strong> <KeyText>{source.key}</KeyText>
                </div>
                <span className={styles.hint}>
                  {source.base_url} · {source.company.name} · authorized by {source.authorized_by_display}{' '}
                  {formatDateTime(source.authorized_at)}
                  {source.retired_at ? ` · retired ${formatDateTime(source.retired_at)}` : ''}
                </span>
                {source.note ? <span className={styles.hint}>{source.note}</span> : null}
              </div>
              {source.status === 'active' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={retire.isPending}
                  onClick={() => retire.mutate(source.id)}
                  aria-label={`Retire ${source.name}`}
                >
                  Retire
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onSubmit} aria-label="Authorize radar source" className={styles.sourceForm}>
        <SelectField label="Company" value={effectiveCompany} onChange={(e) => setCompanyKey(e.target.value)}>
          {companyList.map((company) => (
            <option key={company.key} value={company.key}>
              {company.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Kind" value={kind} onChange={(e) => chooseKind(e.target.value as RadarSourceKind)}>
          {KINDS.map((option) => (
            <option key={option} value={option}>
              {SOURCE_PRESETS[option].label}
            </option>
          ))}
        </SelectField>
        <div className={fieldStyles.field}>
          <label htmlFor={`${id}-key`} className={fieldStyles.label}>
            Key
          </label>
          <input id={`${id}-key`} className={fieldStyles.input} value={key} onChange={(e) => setKey(e.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={`${id}-name`} className={fieldStyles.label}>
            Name
          </label>
          <input id={`${id}-name`} className={fieldStyles.input} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={`${id}-url`} className={fieldStyles.label}>
            Base URL
          </label>
          <input id={`${id}-url`} className={fieldStyles.input} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={`${id}-note`} className={fieldStyles.label}>
            Note (optional)
          </label>
          <input
            id={`${id}-note`}
            className={fieldStyles.input}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {error ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <span>
              <strong>{error.title}</strong> {error.detail}
            </span>
          </div>
        ) : null}
        <Button type="submit" variant="primary" disabled={create.isPending || !effectiveCompany}>
          <ShieldCheck aria-hidden size={15} /> {create.isPending ? 'Authorizing…' : 'Authorize source'}
        </Button>
      </form>
    </Panel>
  );
}
