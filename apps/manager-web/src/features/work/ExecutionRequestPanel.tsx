import { Bot, CircleAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAgents, useCreateExecutionRequest, useExecutionRequests } from '../../api/queries';
import type { ExecutionRequest, ExecutionRequestAgents, WorkOrderDetail } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { formatDateTime } from '../../lib/format';
import { formatProblemError } from './workFormat';
import styles from './WorkOrderDetailPage.module.css';

/** The four roles of the Software Company vertical slice and their default role keys. */
const ROLES: ReadonlyArray<{ field: keyof ExecutionRequestAgents; label: string; roleKey: string }> = [
  { field: 'business_analyst', label: 'Business analyst', roleKey: 'business-analyst' },
  { field: 'architect', label: 'Solution architect', roleKey: 'solution-architect' },
  { field: 'engineer', label: 'Engineer', roleKey: 'backend-engineer' },
  { field: 'qa', label: 'Independent QA', roleKey: 'qa-engineer' },
];

const MODELS = [
  { value: 'sonnet', label: 'Claude Sonnet (alias)' },
  { value: 'opus', label: 'Claude Opus (alias)' },
  { value: 'haiku', label: 'Claude Haiku (alias)' },
  { value: '', label: 'CLI default' },
];

const STATUS_TONE: Record<ExecutionRequest['status'], 'neutral' | 'accent' | 'success' | 'danger'> = {
  queued: 'neutral',
  claimed: 'accent',
  started: 'success',
  rejected: 'danger',
};

const STATUS_LABEL: Record<ExecutionRequest['status'], string> = {
  queued: 'Waiting for a workflow worker',
  claimed: 'Claimed by a worker',
  started: 'Workflow started',
  rejected: 'Rejected',
};

function AgentSelect({ companyKey, role, value, onChange }: {
  companyKey: string;
  role: (typeof ROLES)[number];
  value: string;
  onChange: (handle: string) => void;
}) {
  const agents = useAgents({ company: companyKey, role: role.roleKey });
  const options = (agents.data?.data ?? []).map((a) => a.handle);
  const effective = value || options[0] || '';
  return (
    <SelectField label={role.label} value={effective} onChange={(e) => onChange(e.target.value)} disabled={options.length === 0}>
      {options.length === 0 ? <option value="">No {role.roleKey} in this company</option> : null}
      {options.map((handle) => (
        <option key={handle} value={handle}>
          {handle}
        </option>
      ))}
    </SelectField>
  );
}

export function ExecutionRequestPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const requests = useExecutionRequests(workOrder.key);
  const create = useCreateExecutionRequest(workOrder.key);
  const defaults = Object.fromEntries(ROLES.map((r) => [r.field, ''])) as unknown as ExecutionRequestAgents;
  const [agents, setAgents] = useState<ExecutionRequestAgents>(defaults);
  const [repositoryKey, setRepositoryKey] = useState('');
  const [model, setModel] = useState('sonnet');
  const [skipExperience, setSkipExperience] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const companyKey = workOrder.company.key;
  const practice = workOrder.academy_practice;

  // Default handles come from the first agent of each role; the select shows it until changed.
  const roleAgents = {
    business_analyst: useAgents({ company: companyKey, role: 'business-analyst' }).data?.data[0]?.handle ?? '',
    architect: useAgents({ company: companyKey, role: 'solution-architect' }).data?.data[0]?.handle ?? '',
    engineer: useAgents({ company: companyKey, role: 'backend-engineer' }).data?.data[0]?.handle ?? '',
    qa: useAgents({ company: companyKey, role: 'qa-engineer' }).data?.data[0]?.handle ?? '',
  };
  const effectiveAgents: ExecutionRequestAgents = {
    business_analyst: agents.business_analyst || roleAgents.business_analyst,
    architect: agents.architect || roleAgents.architect,
    engineer: practice?.learner.handle ?? (agents.engineer || roleAgents.engineer),
    qa: agents.qa || roleAgents.qa,
  };

  const list = requests.data ?? [];
  const active = list.find((r) => r.status === 'queued' || r.status === 'claimed');
  const executable = workOrder.state === 'approved' || workOrder.state === 'queued';

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending || practice?.learner_eligible === false) return;
    if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(repositoryKey.trim())) {
      setValidation('Enter the key of a repository registered on the workflow worker (lowercase letters, digits, dot, dash, underscore).');
      return;
    }
    if (Object.values(effectiveAgents).some((h) => !h)) {
      setValidation('Choose an agent for every role.');
      return;
    }
    if (new Set(Object.values(effectiveAgents)).size !== 4) {
      setValidation('The four roles need four different agents; QA must be independent from the engineer.');
      return;
    }
    setValidation(null);
    create.mutate({ repository_key: repositoryKey.trim(), agents: effectiveAgents, model: model || null, skip_experience: skipExperience });
  };

  return (
    <Panel
      title="Run with AI agents"
      description="Ask a workflow worker to run this approved Work Order: business analyst, architect, engineer, then independent QA. Results come back here as agent runs."
    >
      {list.length > 0 ? (
        <ul role="list" className={styles.list} aria-label="Execution requests">
          {list.map((r) => (
            <li key={r.id} className={styles.itemCard}>
              <div>
                <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>{' '}
                <KeyText>{r.repository_key}</KeyText> · {r.model ?? 'CLI default'}
                {r.skip_experience ? ' · without prior experience' : ''} · requested {formatDateTime(r.created_at)}
              </div>
              {r.workflow_id ? <div className={styles.muted}>Workflow {r.workflow_id}</div> : null}
              {r.status_reason ? <div className={styles.muted}>{r.status_reason}</div> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {!executable ? (
        <p className={styles.muted}>Available once a person has approved this Work Order (state Approved or Queued).</p>
      ) : active ? (
        <p className={styles.muted}>A request is in progress. Requests stay queued until a workflow worker with the repository registered picks them up.</p>
      ) : practice?.learner_eligible === false ? (
        <p className={styles.muted}>{practice.learner.display_name} must be active and hold a position in {workOrder.company.name} before you request this practice run.</p>
      ) : (
        <form onSubmit={onSubmit} aria-label="Request AI execution">
          <div className={fieldStyles.field}>
            <label htmlFor="execution-repository-key" className={fieldStyles.label}>
              Repository key
            </label>
            <input
              id="execution-repository-key"
              className={fieldStyles.input}
              value={repositoryKey}
              onChange={(e) => setRepositoryKey(e.target.value)}
              placeholder={practice ? "Registered practice repository" : "e.g. invoice-utils"}
              autoComplete="off"
            />
          </div>
          {ROLES.map((role) => role.field === 'engineer' && practice ? (
            <p key={role.field} className={styles.muted}>Engineer for this practice run is {practice.learner.display_name} ({practice.learner.handle}).</p>
          ) : (
            <AgentSelect
              key={role.field}
              companyKey={companyKey}
              role={role}
              value={agents[role.field]}
              onChange={(handle) => setAgents((current) => ({ ...current, [role.field]: handle }))}
            />
          ))}
          <SelectField label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
            {MODELS.map((m) => (
              <option key={m.label} value={m.value}>
                {m.label}
              </option>
            ))}
          </SelectField>
          <div className={fieldStyles.field}>
            <label className={fieldStyles.checkbox}>
              <input
                type="checkbox"
                checked={skipExperience}
                onChange={(e) => setSkipExperience(e.target.checked)}
                aria-describedby="execution-skip-experience-help"
              />
              Run without prior experience
            </label>
            <span id="execution-skip-experience-help" className={styles.muted}>
              The agents receive no verified lessons from earlier work (memory off), for example as a baseline to compare against.
            </span>
          </div>
          {validation || create.isError ? (
            <div className={styles.alert} role="alert">
              <CircleAlert aria-hidden size={16} />
              <div className={styles.alertBody}>
                <span className={styles.alertTitle}>{validation ?? formatProblemError(create.error).title}</span>
                {!validation && create.isError ? <span>{formatProblemError(create.error).detail}</span> : null}
              </div>
            </div>
          ) : null}
          <Button type="submit" disabled={create.isPending}>
            <Bot aria-hidden size={16} /> {create.isPending ? 'Requesting…' : 'Request AI execution'}
          </Button>
        </form>
      )}
    </Panel>
  );
}
