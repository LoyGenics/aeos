import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  CircleAlert,
  Cpu,
  KeyRound,
  Plus,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { isApiError, isUnavailableError } from '../../api/client';
import { useCapabilityMatch, useExecutionBackends, useRegisterExecutionBackend } from '../../api/queries';
import type { CapabilityMatchResult, ExecutionBackend } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { Stat, StatGrid } from '../../components/Stat';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { AiConnectionsPanel } from './AiConnectionsPanel';
import styles from './ConnectionsPage.module.css';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readStringArray(record: Record<string, unknown>, key: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

const contractLabel: Record<ExecutionBackend['contract'], string> = {
  model_execution: 'Model Execution',
  agent_session: 'Agent Session',
};

const contractDescription: Record<ExecutionBackend['contract'], string> = {
  model_execution: 'Direct model API inference adapter',
  agent_session: 'Full agent runtime session against a workspace',
};

const availabilityLabel: Record<ExecutionBackend['availability_status'], string> = {
  available: 'Available',
  unavailable: 'Unavailable',
  unverified: 'Unverified',
};

function availabilityTone(status: ExecutionBackend['availability_status']): BadgeTone {
  switch (status) {
    case 'available':
      return 'success';
    case 'unavailable':
      return 'danger';
    case 'unverified':
      return 'warning';
  }
}

const unattendedLabel: Record<ExecutionBackend['unattended_use'], string> = {
  permitted: 'Unattended permitted',
  not_permitted: 'Unattended not permitted',
  unverified: 'Unattended unverified',
};

function unattendedTone(terms: ExecutionBackend['unattended_use']): BadgeTone {
  switch (terms) {
    case 'permitted':
      return 'success';
    case 'not_permitted':
      return 'danger';
    case 'unverified':
      return 'warning';
  }
}

function credentialBoundaryLabel(boundary: string): string {
  switch (boundary) {
    case 'runner_local':
      return 'Runner-local (BYOR)';
    case 'control_plane_secret_store':
      return 'Control plane secret store';
    case 'provider_managed':
      return 'Provider managed';
    default:
      return boundary;
  }
}

function credentialBoundaryDescription(boundary: string): string {
  switch (boundary) {
    case 'runner_local':
      return 'BYOR boundary: credentials stay inside the official client on your runner (runner_local) and are never copied to the Control Plane.';
    case 'control_plane_secret_store':
      return 'Credentials are stored in the Control Plane secret store (control_plane_secret_store).';
    case 'provider_managed':
      return 'Credentials are managed directly by the external provider (provider_managed).';
    default:
      return `Credential boundary: ${boundary}.`;
  }
}

function describeError(error: unknown): { title: string; detail: string | null } {
  if (isUnavailableError(error)) {
    return { title: 'Core API unavailable', detail: 'The AEOS Core API did not respond. Retry shortly.' };
  }
  if (isApiError(error)) {
    return { title: error.problem.title, detail: error.problem.detail ?? `HTTP ${error.status}` };
  }
  return { title: 'Request failed', detail: error instanceof Error ? error.message : 'Unexpected error.' };
}

export function ConnectionsPage() {
  useDocumentTitle('AI Connections & Runners');
  const backends = useExecutionBackends();
  const [showRegister, setShowRegister] = useState(false);

  const items = backends.data ?? [];
  const modelExecutionCount = items.filter((b) => b.contract === 'model_execution').length;
  const agentSessionCount = items.filter((b) => b.contract === 'agent_session').length;
  const availableCount = items.filter((b) => b.availability_status === 'available').length;

  return (
    <>
      <PageHeader
        eyebrow="Work & Workforce"
        title="AI Connections & Runners"
        description="AI connections (credential references, health, quota, cost attribution) and the registered execution backends they bind to, separated by contract category (Model Execution vs Agent Session), credential boundary, verified availability and unattended-use terms."
        actions={
          <Button
            variant={showRegister ? 'secondary' : 'primary'}
            aria-expanded={showRegister}
            onClick={() => setShowRegister((open) => !open)}
          >
            {showRegister ? <X aria-hidden size={16} /> : <Plus aria-hidden size={16} />}
            {showRegister ? 'Close form' : 'Register Backend'}
          </Button>
        }
      />

      <div className={styles.statsSection}>
        <StatGrid label="Execution backend summary">
          <Stat label="Registered backends" value={items.length} hint="Contract-validated descriptors" />
          <Stat label="Model Execution" value={modelExecutionCount} hint="Direct model API adapters" />
          <Stat label="Agent Session" value={agentSessionCount} hint="Workspace-attached agent runners" />
          <Stat label="Available" value={availableCount} hint="Verified available backends" />
        </StatGrid>
      </div>

      <div className={styles.stack}>
        {showRegister ? (
          <RegisterBackendPanel onRegistered={() => setShowRegister(false)} onCancel={() => setShowRegister(false)} />
        ) : null}

        <AiConnectionsPanel />

        <Panel
          title="Execution Backends"
          description="Backends never pretend to have identical capabilities; anything unverified against primary sources is labelled explicitly."
        >
          {backends.isPending ? (
            <LoadingState label="Loading execution backends" rows={5} />
          ) : backends.isError ? (
            <ErrorState
              error={backends.error}
              resource="Execution Backends"
              onRetry={() => void backends.refetch()}
            />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Cable size={20} />}
              title="No execution backends registered"
              description="Register a contract-validated execution backend descriptor to connect a direct model API or bring-your-own agent runner."
            />
          ) : (
            <ul role="list" className={styles.cards} aria-label="Registered execution backends">
              {items.map((backend) => (
                <BackendCard key={backend.id} backend={backend} />
              ))}
            </ul>
          )}
        </Panel>

        <CapabilityMatcherPanel />
      </div>
    </>
  );
}

function BackendCard({ backend }: { backend: ExecutionBackend }) {
  const displayName = readString(backend.descriptor, 'display_name') ?? backend.key;
  const availability = isRecord(backend.descriptor.availability) ? backend.descriptor.availability : null;
  const availabilityReason = availability ? readString(availability, 'reason') : null;
  const terms = isRecord(backend.descriptor.terms) ? backend.descriptor.terms : null;
  const termsNotes = terms ? readString(terms, 'notes') : null;
  const executionModes = readStringArray(backend.descriptor, 'execution_modes');
  const isByor = backend.credential_boundary === 'runner_local';

  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <div className={styles.badgeRow}>
          <Badge tone={backend.contract === 'agent_session' ? 'accent' : 'outline'}>
            {backend.contract === 'agent_session' ? <Terminal aria-hidden size={12} /> : <Cpu aria-hidden size={12} />}
            {contractLabel[backend.contract]}
          </Badge>
          <Badge tone={availabilityTone(backend.availability_status)}>
            {availabilityLabel[backend.availability_status]}
          </Badge>
          <Badge tone={unattendedTone(backend.unattended_use)}>{unattendedLabel[backend.unattended_use]}</Badge>
        </div>

        <h3 className={styles.cardTitle}>{displayName}</h3>
        <div className={styles.cardSub}>
          <KeyText>{backend.key}</KeyText>
          <span>·</span>
          <span>{contractDescription[backend.contract]}</span>
        </div>
      </div>

      <dl className={styles.facts}>
        <div>
          <dt>Provider</dt>
          <dd>{backend.provider}</dd>
        </div>
        <div>
          <dt>Integration</dt>
          <dd>
            <KeyText>{backend.integration}</KeyText>
          </dd>
        </div>
        <div>
          <dt>Credential boundary</dt>
          <dd>
            <Badge tone={isByor ? 'success' : 'neutral'} size="sm">
              <KeyRound aria-hidden size={11} />
              {credentialBoundaryLabel(backend.credential_boundary)}
            </Badge>
          </dd>
        </div>
        <div>
          <dt>Execution modes</dt>
          <dd>
            {executionModes.length > 0 ? (
              <div className={styles.chips}>
                {executionModes.map((mode) => (
                  <span key={mode} className={styles.chip}>
                    {mode}
                  </span>
                ))}
              </div>
            ) : (
              '—'
            )}
          </dd>
        </div>
      </dl>

      <div className={[styles.boundaryNote, isByor ? styles.boundaryByor : ''].filter(Boolean).join(' ')}>
        <KeyRound aria-hidden size={14} />
        <span>{credentialBoundaryDescription(backend.credential_boundary)}</span>
      </div>

      {availabilityReason ? <p className={styles.termsNote}>Availability: {availabilityReason}</p> : null}
      {termsNotes ? <p className={styles.termsNote}>Terms: {termsNotes}</p> : null}
    </li>
  );
}

function RegisterBackendPanel({ onRegistered, onCancel }: { onRegistered: () => void; onCancel: () => void }) {
  const registerBackend = useRegisterExecutionBackend();
  const [descriptorJson, setDescriptorJson] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const jsonId = useId();

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (registerBackend.isPending) return;

    const trimmed = descriptorJson.trim();
    if (!trimmed) {
      setParseError('Paste a valid aeos.execution-backend/v1 JSON descriptor.');
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      setParseError('Descriptor must be valid JSON.');
      return;
    }

    if (!isRecord(parsed)) {
      setParseError('Descriptor JSON must be an object.');
      return;
    }

    setParseError(null);
    registerBackend.mutate(parsed, {
      onSuccess: () => {
        setDescriptorJson('');
        onRegistered();
      },
    });
  };

  const serverProblem = registerBackend.isError ? describeError(registerBackend.error) : null;

  return (
    <Panel
      title="Register Execution Backend"
      description="Submit a contract-validated aeos.execution-backend/v1 descriptor (POST /api/v1/execution_backends)."
    >
      <form className={styles.registerForm} onSubmit={onSubmit} noValidate>
        {parseError ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <span>{parseError}</span>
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

        <div className={fieldStyles.field}>
          <label htmlFor={jsonId} className={fieldStyles.label}>
            Backend descriptor JSON
          </label>
          <textarea
            id={jsonId}
            className={styles.jsonArea}
            placeholder='{"schema": "aeos.execution-backend/v1", "key": "claude-code-local", "contract": "agent_session", ...}'
            value={descriptorJson}
            onChange={(event) => setDescriptorJson(event.target.value)}
          />
        </div>

        <div className={styles.formActions}>
          <Button type="submit" variant="primary" disabled={registerBackend.isPending}>
            {registerBackend.isPending ? 'Registering…' : 'Register descriptor'}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={registerBackend.isPending}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function CapabilityMatcherPanel() {
  const [input, setInput] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const inputId = useId();

  const matchQuery = useCapabilityMatch(committedQuery);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = input
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .join(',');
    setCommittedQuery(normalized);
  };

  return (
    <Panel
      title="Capability Matcher"
      description="Resolve comma-separated capability keys to owning companies, departments and active staffed agents (GET /api/v1/capabilities/match)."
    >
      <form className={styles.matcherForm} onSubmit={onSubmit}>
        <div className={[fieldStyles.field, styles.matcherInputWrap].join(' ')}>
          <label htmlFor={inputId} className={fieldStyles.label}>
            Capability keys
          </label>
          <input
            id={inputId}
            className={fieldStyles.input}
            type="text"
            placeholder="software-architecture, qa-testing"
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        </div>
        <Button type="submit" variant="primary" disabled={!input.trim()}>
          <Search aria-hidden size={15} />
          Match capabilities
        </Button>
        {committedQuery ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setInput('');
              setCommittedQuery('');
            }}
          >
            Clear
          </Button>
        ) : null}
      </form>

      {!committedQuery ? (
        <p className={styles.muted}>
          Enter one or more comma-separated capability keys to inspect matching companies, departments, agents and
          unmatched capability gaps.
        </p>
      ) : matchQuery.isPending ? (
        <LoadingState label="Matching capabilities" rows={4} />
      ) : matchQuery.isError ? (
        <ErrorState
          error={matchQuery.error}
          resource="Capability match"
          compact
          onRetry={() => void matchQuery.refetch()}
        />
      ) : (
        <CapabilityMatchResults result={matchQuery.data} />
      )}
    </Panel>
  );
}

function CapabilityMatchResults({ result }: { result: CapabilityMatchResult }) {
  return (
    <div className={styles.matcherResults}>
      {result.unmatched.length > 0 ? (
        <div className={styles.gapBanner} role="status">
          <AlertTriangle aria-hidden size={16} />
          <strong>Unmatched capability gaps:</strong>
          {result.unmatched.map((key) => (
            <KeyText key={key}>{key}</KeyText>
          ))}
        </div>
      ) : (
        <div className={styles.okBanner} role="status">
          <CheckCircle2 aria-hidden size={16} />
          <span>All {result.requested.length} requested capabilities matched the registry.</span>
        </div>
      )}

      {result.matches.length === 0 ? (
        <p className={styles.muted}>No registered capabilities matched the requested keys.</p>
      ) : (
        result.matches.map((match) => (
          <div key={match.capability.key} className={styles.matchCard}>
            <div className={styles.matchHeader}>
              <span className={styles.matchTitle}>{match.capability.name}</span>
              <KeyText>{match.capability.key}</KeyText>
              <Badge tone={match.capability.taxonomy_status === 'reviewed' ? 'success' : 'warning'} size="sm">
                {match.capability.taxonomy_status === 'reviewed' ? 'Reviewed' : 'Provisional'}
              </Badge>
            </div>

            {match.candidates.length === 0 ? (
              <p className={styles.muted}>Registered capability has no currently staffed active agents.</p>
            ) : (
              <div className={tableStyles.wrap}>
                <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
                  <thead>
                    <tr>
                      <th scope="col">Company</th>
                      <th scope="col">Department / Unit</th>
                      <th scope="col">Agent</th>
                      <th scope="col">Role</th>
                      <th scope="col">Accountability</th>
                    </tr>
                  </thead>
                  <tbody>
                    {match.candidates.map((candidate) => (
                      <tr key={`${match.capability.key}-${candidate.org_unit.key}-${candidate.agent.id}`}>
                        <td data-label="Company">
                          <Link to={paths.company(candidate.company.key)}>{candidate.company.name}</Link>
                        </td>
                        <td data-label="Department / Unit">
                          <Link to={paths.unit(candidate.org_unit.key)}>{candidate.org_unit.name}</Link>
                        </td>
                        <td data-label="Agent">
                          <Link to={paths.agent(candidate.agent.handle)} className={tableStyles.primary}>
                            {candidate.agent.display_name}
                          </Link>
                          <span className={tableStyles.secondary}>
                            <KeyText>{candidate.agent.handle}</KeyText>
                          </span>
                        </td>
                        <td data-label="Role">
                          <KeyText>{candidate.agent.role_key}</KeyText>
                        </td>
                        <td data-label="Accountability">
                          <Badge tone={candidate.accountability === 'owner' ? 'accent' : 'outline'} size="sm">
                            {candidate.accountability}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}
