import { Archive, CircleAlert, KeyRound, Link2, Plus, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useAiConnections, useCompanies, useCreateAiConnection, useExecutionBackends, useRetireAiConnection } from '../../api/queries';
import type {
  AiConnection,
  AiConnectionAuthMethod,
  AiConnectionCapability,
  AiConnectionCreateRequest,
  AiConnectionHealth,
  AiConnectionQuota,
} from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatProblemError } from '../work/workFormat';
import styles from './ConnectionsPage.module.css';

/** Same rule core-api and the database enforce: a reference to where a credential lives, never a secret. */
export const CREDENTIAL_REF_PATTERN = /^(env:[A-Z_][A-Z0-9_]{0,127}|keychain:[A-Za-z0-9][A-Za-z0-9 ._@/-]{0,127}|cli:[a-z0-9][a-z0-9._-]{0,63})$/;

export const AUTH_METHOD_LABELS: Record<AiConnectionAuthMethod, string> = {
  api_key_env: 'API key (environment variable)',
  official_cli_login: 'Official CLI login',
  oauth_via_official_tool: 'OAuth via official tool',
  byor: 'Bring your own runner',
  local_model: 'Local model',
};

const REF_KINDS: Record<AiConnectionAuthMethod, ReadonlyArray<string | null>> = {
  api_key_env: ['env'],
  official_cli_login: ['cli'],
  oauth_via_official_tool: ['cli', 'keychain'],
  byor: ['cli', 'keychain', 'env', null],
  local_model: [null],
};

export const CAPABILITY_LABELS: Record<AiConnectionCapability, string> = {
  coding_agent_session: 'Coding agent session',
  structured_text: 'Structured text',
  vision: 'Vision',
  image_generation: 'Image generation',
  speech_synthesis: 'Speech synthesis',
  video_generation: 'Video generation',
  embedding: 'Embedding',
  research: 'Research',
};

const HEALTH: Record<AiConnectionHealth, { label: string; tone: BadgeTone }> = {
  healthy: { label: 'Healthy', tone: 'success' },
  degraded: { label: 'Degraded', tone: 'warning' },
  unhealthy: { label: 'Unhealthy', tone: 'danger' },
  unknown: { label: 'Health unknown', tone: 'outline' },
};

const QUOTA: Record<AiConnectionQuota, { label: string; tone: BadgeTone }> = {
  available: { label: 'Quota available', tone: 'success' },
  limited: { label: 'Quota limited', tone: 'warning' },
  exhausted: { label: 'Quota exhausted', tone: 'danger' },
  unknown: { label: 'Quota unknown', tone: 'outline' },
};

/** Client-side check mirroring the server; returns an error message or null. */
export function credentialRefProblem(authMethod: AiConnectionAuthMethod, ref: string): string | null {
  const trimmed = ref.trim();
  const allowed = REF_KINDS[authMethod];
  if (trimmed === '') return allowed.includes(null) ? null : `${AUTH_METHOD_LABELS[authMethod]} needs a credential reference.`;
  if (!CREDENTIAL_REF_PATTERN.test(trimmed)) {
    return 'Enter a reference such as env:OPENAI_API_KEY, keychain:label or cli:codex — never the secret itself.';
  }
  const kind = trimmed.split(':', 1)[0] ?? '';
  if (!allowed.includes(kind)) return `${AUTH_METHOD_LABELS[authMethod]} cannot use a ${kind}: reference.`;
  if (kind !== 'env' && /[A-Za-z0-9_-]{32,}/.test(trimmed)) return 'This looks like a secret; store only where the credential lives.';
  return null;
}

function performanceText(connection: AiConnection): string {
  const perf = connection.backend_performance;
  if (!perf || perf.completed + perf.unsuccessful === 0) return 'No recorded runs';
  return `${perf.completed} completed, ${perf.unsuccessful} unsuccessful (last ${perf.window_days} days)`;
}

function pricingText(connection: AiConnection): string {
  const { input_per_mtok_usd: input, output_per_mtok_usd: output } = connection.pricing;
  if (connection.billing_mode !== 'metered_api') return connection.billing_mode.replaceAll('_', ' ');
  if (!input || !output) return 'metered (price not configured)';
  return `metered: $${input} in / $${output} out per million tokens`;
}

export function AiConnectionsPanel() {
  const [status, setStatus] = useState<'active' | 'retired'>('active');
  const [showForm, setShowForm] = useState(false);
  const connections = useAiConnections(status);
  const items = connections.data ?? [];

  return (
    <Panel
      title="AI Connections"
      description="How AEOS reaches each provider: several connections per provider, each naming where its credential lives (an environment variable, a keychain label or the official CLI's own login) — never the credential itself. Retired connections are kept for history."
      actions={
        <div className={styles.panelActions}>
          <div role="group" aria-label="Connection status" className={styles.segmented}>
            {(['active', 'retired'] as const).map((value) => (
              <Button key={value} variant={status === value ? 'primary' : 'ghost'} aria-pressed={status === value} onClick={() => setStatus(value)}>
                {value === 'active' ? 'Active' : 'Retired'}
              </Button>
            ))}
          </div>
          <Button variant={showForm ? 'secondary' : 'primary'} aria-expanded={showForm} onClick={() => setShowForm((open) => !open)}>
            {showForm ? <X aria-hidden size={16} /> : <Plus aria-hidden size={16} />}
            {showForm ? 'Close form' : 'Add connection'}
          </Button>
        </div>
      }
    >
      {showForm ? <AddConnectionForm onDone={() => setShowForm(false)} /> : null}

      {connections.isPending ? (
        <LoadingState label="Loading AI connections" rows={3} />
      ) : connections.isError ? (
        <ErrorState error={connections.error} resource="AI connections" onRetry={() => void connections.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Link2 size={20} />}
          title={status === 'active' ? 'No active AI connections' : 'No retired AI connections'}
          description={
            status === 'active'
              ? 'Add a connection to route work to an API key, an official CLI login or a local model. Until then the router only sees registered backends and treats them as unclassified.'
              : 'Retired connections appear here with the reason they were retired.'
          }
        />
      ) : (
        <ul role="list" className={styles.cards} aria-label="AI connections">
          {items.map((connection) => (
            <ConnectionCard key={connection.id} connection={connection} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ConnectionCard({ connection }: { connection: AiConnection }) {
  const [retiring, setRetiring] = useState(false);
  const [reason, setReason] = useState('');
  const retire = useRetireAiConnection();
  const reasonId = useId();
  const health = HEALTH[connection.health_status];
  const quota = QUOTA[connection.quota_status];
  const modelDefaults = Object.entries(connection.model_defaults);
  const retireError = retire.isError ? formatProblemError(retire.error) : null;

  const onRetire = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (retire.isPending || reason.trim() === '') return;
    retire.mutate({ key: connection.key, reason: reason.trim() }, { onSuccess: () => setRetiring(false) });
  };

  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.badgeRow}>
          <Badge tone="accent">{AUTH_METHOD_LABELS[connection.auth_method]}</Badge>
          {connection.status === 'retired' ? (
            <Badge tone="outline">Retired</Badge>
          ) : (
            <>
              <Badge tone={health.tone}>{health.label}</Badge>
              <Badge tone={quota.tone}>{quota.label}</Badge>
            </>
          )}
        </div>
        <h3 className={styles.cardTitle}>{connection.display_name}</h3>
        <div className={styles.cardSub}>
          <KeyText>{connection.key}</KeyText>
          <span>·</span>
          <span>{connection.provider}</span>
        </div>
      </div>

      <dl className={styles.facts}>
        <div>
          <dt>Credential reference (no secret stored)</dt>
          <dd>{connection.credential_ref ? <KeyText>{connection.credential_ref}</KeyText> : 'None (no credential needed)'}</dd>
        </div>
        <div>
          <dt>Cost attributed to</dt>
          <dd>{connection.cost_company.name}</dd>
        </div>
        <div>
          <dt>Capabilities</dt>
          <dd>
            <div className={styles.chips}>
              {connection.capabilities.map((capability) => (
                <span key={capability} className={styles.chip}>
                  {CAPABILITY_LABELS[capability]}
                </span>
              ))}
            </div>
          </dd>
        </div>
        <div>
          <dt>Execution backend</dt>
          <dd>{connection.execution_backend_key ? <KeyText>{connection.execution_backend_key}</KeyText> : 'Not bound'}</dd>
        </div>
        <div>
          <dt>Model defaults</dt>
          <dd>{modelDefaults.length > 0 ? modelDefaults.map(([capability, model]) => `${capability}: ${model}`).join(', ') : '—'}</dd>
        </div>
        <div>
          <dt>Data and risk limits</dt>
          <dd>
            up to {connection.max_data_classification} data, {connection.max_risk} risk · residency {connection.data_residency ?? 'unknown'}
          </dd>
        </div>
        <div>
          <dt>Billing</dt>
          <dd>{pricingText(connection)}</dd>
        </div>
        <div>
          <dt>Recorded runs on backend</dt>
          <dd>{performanceText(connection)}</dd>
        </div>
      </dl>

      {connection.health_detail ? <p className={styles.termsNote}>Last health check: {connection.health_detail}</p> : null}
      {connection.status === 'retired' ? (
        <p className={styles.termsNote}>Retired: {connection.retirement_reason}</p>
      ) : retiring ? (
        <form className={styles.retireForm} onSubmit={onRetire} aria-label={`Retire ${connection.key}`}>
          <div className={fieldStyles.field}>
            <label htmlFor={reasonId} className={fieldStyles.label}>
              Retirement reason
            </label>
            <input id={reasonId} className={fieldStyles.input} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </div>
          {retireError ? (
            <div className={styles.alert} role="alert">
              <CircleAlert aria-hidden size={16} /> <strong>{retireError.title}</strong> {retireError.detail}
            </div>
          ) : null}
          <div className={styles.formActions}>
            <Button type="submit" variant="primary" disabled={retire.isPending || reason.trim() === ''}>
              {retire.isPending ? 'Retiring…' : 'Confirm retirement'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setRetiring(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className={styles.formActions}>
          <Button variant="secondary" onClick={() => setRetiring(true)}>
            <Archive aria-hidden size={15} /> Retire
          </Button>
        </div>
      )}
    </li>
  );
}

function AddConnectionForm({ onDone }: { onDone: () => void }) {
  const create = useCreateAiConnection();
  const companies = useCompanies();
  const backends = useExecutionBackends();
  const companyList = companies.data ?? [];
  const backendList = backends.data ?? [];
  const ids = { key: useId(), name: useId(), provider: useId(), ref: useId(), residency: useId() };
  const [key, setKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [provider, setProvider] = useState('');
  const [authMethod, setAuthMethod] = useState<AiConnectionAuthMethod>('api_key_env');
  const [credentialRef, setCredentialRef] = useState('');
  const [capabilities, setCapabilities] = useState<AiConnectionCapability[]>([]);
  const [companyKey, setCompanyKey] = useState('');
  const [backendKey, setBackendKey] = useState('');
  const [residency, setResidency] = useState('');
  const [classification, setClassification] = useState<AiConnectionCreateRequest['max_data_classification']>('internal');
  const [maxRisk, setMaxRisk] = useState<AiConnectionCreateRequest['max_risk']>('high');
  const [billing, setBilling] = useState<AiConnectionCreateRequest['billing_mode']>('unknown');
  const [formError, setFormError] = useState<string | null>(null);
  const effectiveCompany = companyKey || companyList[0]?.key || '';
  const serverProblem = create.isError ? formatProblemError(create.error) : null;

  const toggleCapability = (capability: AiConnectionCapability) =>
    setCapabilities((current) => (current.includes(capability) ? current.filter((c) => c !== capability) : [...current, capability]));

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    if (!key.trim() || !displayName.trim() || !provider.trim()) return setFormError('Key, display name and provider are required.');
    if (capabilities.length === 0) return setFormError('Choose at least one capability.');
    const refProblem = credentialRefProblem(authMethod, credentialRef);
    if (refProblem) return setFormError(refProblem);
    if (!effectiveCompany) return setFormError('Choose the company the cost is attributed to.');
    setFormError(null);
    const body: AiConnectionCreateRequest = {
      key: key.trim(),
      display_name: displayName.trim(),
      provider: provider.trim(),
      auth_method: authMethod,
      credential_ref: credentialRef.trim() || null,
      capabilities,
      cost_company_key: effectiveCompany,
      execution_backend_key: backendKey || null,
      data_residency: residency.trim() || null,
      max_data_classification: classification,
      max_risk: maxRisk,
      billing_mode: billing,
    };
    create.mutate(body, { onSuccess: onDone });
  };

  return (
    <form className={styles.registerForm} onSubmit={onSubmit} noValidate aria-label="Add AI connection">
      <div className={styles.formGrid}>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.key} className={fieldStyles.label}>
            Key
          </label>
          <input id={ids.key} className={fieldStyles.input} value={key} placeholder="openai-api-primary" onChange={(e) => setKey(e.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.name} className={fieldStyles.label}>
            Display name
          </label>
          <input id={ids.name} className={fieldStyles.input} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.provider} className={fieldStyles.label}>
            Provider
          </label>
          <input id={ids.provider} className={fieldStyles.input} value={provider} placeholder="openai" onChange={(e) => setProvider(e.target.value)} />
        </div>
        <SelectField label="Auth method" value={authMethod} onChange={(e) => setAuthMethod(e.target.value as AiConnectionAuthMethod)}>
          {(Object.keys(AUTH_METHOD_LABELS) as AiConnectionAuthMethod[]).map((method) => (
            <option key={method} value={method}>
              {AUTH_METHOD_LABELS[method]}
            </option>
          ))}
        </SelectField>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.ref} className={fieldStyles.label}>
            Credential reference
          </label>
          <input
            id={ids.ref}
            className={fieldStyles.input}
            value={credentialRef}
            placeholder="env:OPENAI_API_KEY"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${ids.ref}-help`}
            onChange={(e) => setCredentialRef(e.target.value)}
          />
          <span id={`${ids.ref}-help`} className={styles.muted}>
            <KeyRound aria-hidden size={12} /> env:VARIABLE_NAME, keychain:label or cli:binary — the secret itself never leaves the runner.
          </span>
        </div>
        <SelectField label="Cost attributed to" value={effectiveCompany} onChange={(e) => setCompanyKey(e.target.value)}>
          {companyList.map((company) => (
            <option key={company.key} value={company.key}>
              {company.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Execution backend" value={backendKey} onChange={(e) => setBackendKey(e.target.value)}>
          <option value="">Not bound</option>
          {backendList.map((backend) => (
            <option key={backend.key} value={backend.key}>
              {backend.key}
            </option>
          ))}
        </SelectField>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.residency} className={fieldStyles.label}>
            Data residency
          </label>
          <input id={ids.residency} className={fieldStyles.input} value={residency} placeholder="us, eu, local" onChange={(e) => setResidency(e.target.value)} />
        </div>
        <SelectField label="Maximum data classification" value={classification} onChange={(e) => setClassification(e.target.value as typeof classification)}>
          <option value="internal">Internal</option>
          <option value="confidential">Confidential</option>
          <option value="restricted">Restricted</option>
        </SelectField>
        <SelectField label="Maximum risk" value={maxRisk} onChange={(e) => setMaxRisk(e.target.value as typeof maxRisk)}>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </SelectField>
        <SelectField label="Billing" value={billing} onChange={(e) => setBilling(e.target.value as typeof billing)}>
          <option value="unknown">Unknown</option>
          <option value="metered_api">Metered API</option>
          <option value="subscription">Subscription</option>
          <option value="local_compute">Local compute</option>
          <option value="free_tier">Free tier</option>
        </SelectField>
      </div>

      <fieldset className={styles.capabilityFieldset}>
        <legend className={fieldStyles.label}>Capabilities</legend>
        {(Object.keys(CAPABILITY_LABELS) as AiConnectionCapability[]).map((capability) => (
          <label key={capability} className={styles.checkbox}>
            <input type="checkbox" checked={capabilities.includes(capability)} onChange={() => toggleCapability(capability)} />
            {CAPABILITY_LABELS[capability]}
          </label>
        ))}
      </fieldset>

      {formError ? (
        <div className={styles.alert} role="alert">
          <CircleAlert aria-hidden size={16} />
          <span>{formError}</span>
        </div>
      ) : null}
      {serverProblem ? (
        <div className={styles.alert} role="alert">
          <CircleAlert aria-hidden size={16} />
          <div className={styles.alertBody}>
            <span className={styles.alertTitle}>{serverProblem.title}</span>
            {serverProblem.detail ? <span>{serverProblem.detail}</span> : null}
          </div>
        </div>
      ) : null}

      <div className={styles.formActions}>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {create.isPending ? 'Adding…' : 'Add connection'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} disabled={create.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
