import { CircleAlert } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import {
  useActionItems,
  useAssessSkill,
  useCapabilityTransfer,
  useExportSkill,
  useImportPackage,
  useOpenSkill,
  useTransferDecision,
} from '../../api/actionItems';
import { useRegistrySkills, useSession } from '../../api/queries';
import type { ActionItem, AgentCapabilityProfile, AgentSkill, CompanyRef } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { personManageReason } from '../../lib/access';
import { formatProblemError } from '../work/workFormat';
import styles from './SkillsPanel.module.css';
import { TransferImport } from './TransferImport';

/** Independence rules, worded as the Core API enforces them (ADR-0029). */
export const INDEPENDENCE = {
  open:
    'Opening records a candidate skill only: it stays unassessed until an independent person assesses it on held-out work the agent authored. Whoever opens it, and whoever assigned the practice, can never assess it.',
  assess:
    'Verified when at least 4 of 5 held-out cases pass (pass rate at least 80%) with zero regressions, on decided Work Orders the agent authored that are not its practice or earlier evidence. The assessor must be a person who did not assign the practice, open the skill, or import or export its package; agents and services never assess.',
  export:
    'Exporting records you as this package’s exporter: you can never assess an agent that imports it. Each recipient starts as a candidate and is recognized only after an independent person assesses it on work authored after the import.',
  import:
    'Import creates a candidate skill only. You are recorded as the importer and can never assess it; the transfer is recognized only after an independent person assesses this agent on work it authored after the import.',
  quarantine:
    'Quarantine blocks recognition and re-import of this package in the recipient company and suspends a verified recipient skill. Only a person decides this, with a reason.',
  rollback:
    'Rollback revokes the recipient skill and ends the transfer; the history is kept. Only a person decides this, with a reason.',
} as const;

const ASSESSABLE: ReadonlyArray<AgentSkill['status']> = ['candidate', 'assessed', 'suspended'];
const EXPORTABLE: ReadonlyArray<AgentSkill['status']> = ['verified', 'operational'];

function itemReason(item: ActionItem | undefined, fallback: string | null): string | null {
  if (!item) return fallback;
  return item.eligible_to_act ? null : (item.ineligibility_reason ?? 'You are not eligible for this step.');
}

/**
 * The human steps of the capability lifecycle for one agent (ADR-0029), each a
 * form over the existing Core API endpoint. Eligibility comes from the pending
 * action items when one names the step (server-computed independence), and
 * otherwise from the session's grants; the endpoint checks everything again.
 */
export function CapabilityActions({
  handle,
  company,
  profile,
}: {
  handle: string;
  company: CompanyRef | null | undefined;
  profile: AgentCapabilityProfile;
}) {
  const [searchParams] = useSearchParams();
  const session = useSession().data;
  const actionItems = useActionItems();
  const items = (actionItems.data?.data ?? []).filter((item) => item.agent?.handle === handle);
  const requested = searchParams.get('skill');
  const [skillId, setSkillId] = useState<string>(() =>
    profile.skills.some((skill) => skill.id === requested) ? (requested ?? '') : (profile.skills[0]?.id ?? ''),
  );
  const skill = profile.skills.find((candidate) => candidate.id === skillId);
  const selectId = useId();

  return (
    <section className={styles.actions} aria-label="Capability steps">
      <h3 className={styles.actionsTitle}>Human steps</h3>
      <p className={styles.hint}>
        Each step is a person’s decision; agents and services never open, assess, export, import, quarantine or roll back a skill.
      </p>
      {profile.skills.length > 0 ? (
        <div className={styles.stepBox}>
          <label className={fieldStyles.field} htmlFor={selectId}>
            <span className={fieldStyles.label}>Skill</span>
            <select id={selectId} className={fieldStyles.select} value={skillId} onChange={(event) => setSkillId(event.target.value)}>
              {profile.skills.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.skill_key} ({option.status}) · {option.company.short_name}
                </option>
              ))}
            </select>
          </label>
          {skill ? <SkillSteps key={skill.id} handle={handle} skill={skill} items={items} /> : null}
        </div>
      ) : null}
      <OpenSkillForm handle={handle} company={company} items={items} initialPractice={searchParams.get('practice') ?? ''} />
      {personManageReason(session, company) === null ? (
        <section className={styles.stepForm} aria-label="Import a capability package into this agent">
          <span className={styles.stepTitle}>Import a capability package into this agent</span>
          <p className={styles.hint}>{INDEPENDENCE.import}</p>
          <TransferImport handle={handle} />
        </section>
      ) : (
        <ImportForm handle={handle} company={company} />
      )}
    </section>
  );
}

function SkillSteps({ handle, skill, items }: { handle: string; skill: AgentSkill; items: ActionItem[] }) {
  return (
    <>
      {ASSESSABLE.includes(skill.status) ? <AssessForm handle={handle} skill={skill} items={items} /> : null}
      {EXPORTABLE.includes(skill.status) ? <ExportForm handle={handle} skill={skill} /> : null}
      {skill.transfer_id ? <TransferForms handle={handle} skill={skill} transferId={skill.transfer_id} /> : null}
      {!ASSESSABLE.includes(skill.status) && !EXPORTABLE.includes(skill.status) && !skill.transfer_id ? (
        <p className={styles.hint}>No human step is open for a {skill.status} skill.</p>
      ) : null}
    </>
  );
}

interface StepFormProps {
  title: string;
  rule: string;
  confirmLabel: string;
  submitLabel: string;
  ineligible: string | null;
  blocker?: string | null;
  pending: boolean;
  error: unknown;
  success: ReactNode;
  onSubmit: (values: FormData) => void;
  children: ReactNode;
}

/** A person-only step: the rule is stated, must be confirmed, and the form is disabled when the person is not eligible. */
function StepForm({ title, rule, confirmLabel, submitLabel, ineligible, blocker, pending, error, success, onSubmit, children }: StepFormProps) {
  const [confirmed, setConfirmed] = useState(false);
  const ruleId = useId();
  const problem = error ? formatProblemError(error) : null;
  const unavailable = Boolean(ineligible);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable || pending || !confirmed) return;
    onSubmit(new FormData(event.currentTarget));
  }

  return (
    <form className={styles.stepForm} aria-label={title} onSubmit={submit}>
      <h4 className={styles.stepTitle}>{title}</h4>
      <p id={ruleId} className={styles.rule}>
        {rule}
      </p>
      {ineligible ? (
        <p className={styles.ineligible} role="note">
          <CircleAlert aria-hidden size={14} /> Not available to you: {ineligible}
        </p>
      ) : null}
      {blocker ? (
        <p className={styles.ineligible} role="note">
          <CircleAlert aria-hidden size={14} /> Blocked: {blocker}
        </p>
      ) : null}
      <fieldset className={styles.stepFields} disabled={unavailable || pending}>
        {children}
        <label className={styles.confirm}>
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} aria-describedby={ruleId} />
          {confirmLabel}
        </label>
      </fieldset>
      {problem ? (
        <p className={styles.alert} role="alert">
          {[problem.title, problem.detail].filter(Boolean).join('. ')}
        </p>
      ) : null}
      {success ? (
        <p className={styles.hint} role="status">
          {success}
        </p>
      ) : null}
      <Button type="submit" variant="primary" size="sm" disabled={unavailable || pending || !confirmed}>
        {pending ? 'Submitting…' : submitLabel}
      </Button>
    </form>
  );
}

function OpenSkillForm({
  handle,
  company,
  items,
  initialPractice,
}: {
  handle: string;
  company: CompanyRef | null | undefined;
  items: ActionItem[];
  initialPractice: string;
}) {
  const session = useSession().data;
  const open = useOpenSkill(handle);
  const registry = useRegistrySkills();
  const [practice, setPractice] = useState(initialPractice);
  const listId = useId();
  const item = items.find((candidate) => candidate.step === 'open_skill' && candidate.subject.key === practice.trim());
  const fallback =
    session?.principal.kind === 'ai' ? 'AI agents never open skills; a person opens a candidate from accepted practice.' : personManageReason(session, company);

  return (
    <StepForm
      title="Open a skill from accepted practice"
      rule={item?.acceptance_rule ?? INDEPENDENCE.open}
      confirmLabel="I understand that I will never be able to assess this skill"
      submitLabel="Open candidate skill"
      ineligible={itemReason(item, fallback)}
      blocker={item?.blocker}
      pending={open.isPending}
      error={open.error}
      success={open.isSuccess ? `Candidate skill ${open.data.skill_key} opened; it stays unassessed until an independent person assesses it.` : null}
      onSubmit={(values) =>
        open.mutate({ practice_work_order_key: practice.trim(), skill_key: String(values.get('skill_key') ?? '').trim() })
      }
    >
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Accepted practice Work Order</span>
        <input className={fieldStyles.input} name="practice" required value={practice} onChange={(event) => setPractice(event.target.value)} placeholder="WO-0001" />
      </label>
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Skill key (registry skill or capability)</span>
        <input className={fieldStyles.input} name="skill_key" required list={listId} />
        <datalist id={listId}>
          {(registry.data ?? []).map((entry) => (
            <option key={entry.key} value={entry.key} />
          ))}
        </datalist>
      </label>
    </StepForm>
  );
}

function AssessForm({ handle, skill, items }: { handle: string; skill: AgentSkill; items: ActionItem[] }) {
  const session = useSession().data;
  const assess = useAssessSkill(handle);
  const item = items.find(
    (candidate) =>
      (candidate.step === 'assess_skill' && candidate.subject.id === skill.id) ||
      (candidate.step === 'assess_transfer' && candidate.evidence.some((evidence) => evidence.kind === 'agent_skill' && evidence.ref === skill.id)),
  );

  return (
    <StepForm
      title={`Assess ${skill.skill_key} on held-out work`}
      rule={item?.acceptance_rule ?? INDEPENDENCE.assess}
      confirmLabel="I did not assign this practice, open this skill, or import or export its package"
      submitLabel="Record held-out assessment"
      ineligible={itemReason(item, personManageReason(session, skill.company))}
      blocker={item?.blocker}
      pending={assess.isPending}
      error={assess.error}
      success={
        assess.isSuccess
          ? `Assessment recorded: ${assess.data.status} (${assess.data.proficiency.passed_cases}/${assess.data.proficiency.held_out_cases} held-out cases in the latest passing assessment).`
          : null
      }
      onSubmit={(values) =>
        assess.mutate({
          skillId: skill.id,
          keys: String(values.get('keys') ?? '')
            .split(/[\s,]+/)
            .map((key) => key.trim())
            .filter(Boolean),
        })
      }
    >
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Held-out Work Order keys (one per line)</span>
        <textarea className={`${fieldStyles.input} ${styles.textarea}`} name="keys" required rows={3} />
      </label>
    </StepForm>
  );
}

function ExportForm({ handle, skill }: { handle: string; skill: AgentSkill }) {
  const session = useSession().data;
  const exporter = useExportSkill(handle);
  return (
    <StepForm
      title={`Export ${skill.skill_key} as a capability package`}
      rule={INDEPENDENCE.export}
      confirmLabel="I understand that I can never assess an agent that imports this package"
      submitLabel="Export package"
      ineligible={personManageReason(session, skill.company)}
      pending={exporter.isPending}
      error={exporter.error}
      success={exporter.isSuccess ? `Package ${exporter.data.id} exported (${exporter.data.scope}); import it by this record id.` : null}
      onSubmit={(values) => {
        const scope = String(values.get('scope') ?? 'company');
        if (scope === 'department' || scope === 'company' || scope === 'enterprise' || scope === 'portable') {
          exporter.mutate({ skill_id: skill.id, scope });
        }
      }}
    >
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Scope</span>
        <select className={fieldStyles.select} name="scope" defaultValue="company">
          <option value="department">Department</option>
          <option value="company">Company</option>
          <option value="enterprise">Enterprise</option>
          <option value="portable">Portable (another environment)</option>
        </select>
      </label>
    </StepForm>
  );
}

function TransferForms({ handle, skill, transferId }: { handle: string; skill: AgentSkill; transferId: string }) {
  const session = useSession().data;
  const transfer = useCapabilityTransfer(transferId);
  const decision = useTransferDecision(handle);
  const [last, setLast] = useState<'quarantine' | 'rollback' | null>(null);
  if (transfer.isPending) return <p className={styles.hint}>Loading the transfer…</p>;
  if (transfer.isError) return <p className={styles.alert} role="alert">{formatProblemError(transfer.error).title}</p>;
  const record = transfer.data;
  const ineligible = personManageReason(session, record.recipient_company);
  const submit = (kind: 'quarantine' | 'rollback') => (values: FormData) => {
    setLast(kind);
    decision.mutate({ id: record.id, decision: kind, reason: String(values.get('reason') ?? '').trim() });
  };

  return (
    <div className={styles.transfer}>
      <p className={styles.hint}>
        Transfer of {record.package.skill_key} into {record.recipient_company.name}:{' '}
        <Badge size="sm" tone="neutral">
          {record.status.replace('_', ' ')}
        </Badge>
        {record.quarantined ? (
          <Badge size="sm" tone="warning">
            quarantined
          </Badge>
        ) : null}
      </p>
      {!record.quarantined && record.status !== 'rolled_back' ? (
        <StepForm
          title={`Quarantine the ${skill.skill_key} package`}
          rule={INDEPENDENCE.quarantine}
          confirmLabel="I am a person deciding this quarantine, with a reason"
          submitLabel="Quarantine package"
          ineligible={ineligible}
          pending={decision.isPending && last === 'quarantine'}
          error={last === 'quarantine' ? decision.error : null}
          success={null}
          onSubmit={submit('quarantine')}
        >
          <ReasonField />
        </StepForm>
      ) : null}
      {record.status === 'pending_assessment' || record.status === 'recognized' ? (
        <StepForm
          title={`Roll back the ${skill.skill_key} transfer`}
          rule={INDEPENDENCE.rollback}
          confirmLabel="I am a person deciding this rollback, with a reason"
          submitLabel="Roll back transfer"
          ineligible={ineligible}
          pending={decision.isPending && last === 'rollback'}
          error={last === 'rollback' ? decision.error : null}
          success={null}
          onSubmit={submit('rollback')}
        >
          <ReasonField />
        </StepForm>
      ) : null}
    </div>
  );
}

function ReasonField() {
  return (
    <label className={fieldStyles.field}>
      <span className={fieldStyles.label}>Reason</span>
      <input className={fieldStyles.input} name="reason" required maxLength={2000} />
    </label>
  );
}

function ImportForm({ handle, company }: { handle: string; company: CompanyRef | null | undefined }) {
  const session = useSession().data;
  const importer = useImportPackage(handle);
  return (
    <StepForm
      title="Import a capability package into this agent"
      rule={INDEPENDENCE.import}
      confirmLabel="I understand that I will never be able to assess this transfer"
      submitLabel="Import package"
      ineligible={personManageReason(session, company)}
      pending={importer.isPending}
      error={importer.error}
      success={
        importer.isSuccess
          ? `${importer.data.transfers.length} transfer(s) pending assessment${importer.data.skipped.length > 0 ? `, ${importer.data.skipped.length} recipient(s) skipped` : ''}.`
          : null
      }
      onSubmit={(values) => {
        const reason = String(values.get('reason') ?? '').trim();
        importer.mutate({ package_record_id: String(values.get('package') ?? '').trim(), reason: reason || null });
      }}
    >
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Package record id</span>
        <input className={fieldStyles.input} name="package" required pattern="[0-9a-fA-F-]{36}" />
      </label>
      <label className={fieldStyles.field}>
        <span className={fieldStyles.label}>Reason (optional)</span>
        <input className={fieldStyles.input} name="reason" maxLength={2000} />
      </label>
    </StepForm>
  );
}
