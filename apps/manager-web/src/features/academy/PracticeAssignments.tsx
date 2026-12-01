import { useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useCreatePracticeAssignment, usePracticeAssignments } from '../../api/academy';
import { useAgents } from '../../api/queries';
import type { AcademyBrief, AcademyPracticeAssignmentRequest } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { Pagination } from '../../components/Pagination';
import { SelectField } from '../../components/SelectField';
import { ErrorState, LoadingState } from '../../components/States';
import { paths } from '../../lib/routes';
import { formatProblemError, workOrderStateLabel, workOrderStateTone } from '../work/workFormat';
import styles from './AcademyPage.module.css';

export function PracticeAssignments({ brief, canAssign }: { brief: AcademyBrief; canAssign: boolean }) {
  const headingId = useId();
  const [page, setPage] = useState(1);
  const assignments = usePracticeAssignments(brief.id, page);
  return (
    <section className={styles.practice} aria-labelledby={headingId}>
      <h4 id={headingId} className={styles.subheading}>Practice assignments</h4>
      {assignments.isPending ? <LoadingState label="Loading practice assignments" rows={2} /> : assignments.isError ? (
        <ErrorState error={assignments.error} resource="Practice assignments" compact onRetry={() => void assignments.refetch()} />
      ) : assignments.data.data.length === 0 ? <p className={styles.hint}>No practice assignments for this brief version.</p> : (
        <>
          <ul className={styles.practiceList}>
            {assignments.data.data.map((assignment) => {
              const order = assignment.work_order;
              return (
                <li key={assignment.id}>
                  <Link to={paths.workOrder(order.key)}>{order.key} {order.title}</Link>
                  <Badge size="sm" tone={workOrderStateTone(order.state)}>{workOrderStateLabel[order.state]}</Badge>
                  <span className={styles.hint}>{assignment.learner.display_name}</span>
                </li>
              );
            })}
          </ul>
          {assignments.data.meta.total > assignments.data.meta.per_page ? (
            <Pagination meta={assignments.data.meta} onPageChange={setPage} noun="assignments" />
          ) : null}
        </>
      )}
      {canAssign ? <PracticeAssignmentForm brief={brief} onCreated={() => setPage(1)} /> : null}
    </section>
  );
}

function PracticeAssignmentForm({ brief, onCreated }: { brief: AcademyBrief; onCreated: () => void }) {
  const agents = useAgents({ company: brief.company.key, per_page: 200 });
  const create = useCreatePracticeAssignment(brief.id);
  const retryKey = useRef<{ payload: string; key: string } | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  const learners = (agents.data?.data ?? []).filter((agent) => agent.status === 'active' && agent.company?.key === brief.company.key);
  const problem = create.isError ? formatProblemError(create.error) : null;
  const error = validation ?? (problem ? [problem.title, problem.detail].filter(Boolean).join('. ') : null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const read = (key: string) => String(values.get(key) ?? '').trim();
    const body: Omit<AcademyPracticeAssignmentRequest, 'idempotency_key'> = {
      agent_handle: read('agent'),
      title: read('title'),
      objective: read('objective'),
      acceptance_criteria: read('criteria').split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      budget: { limit: read('budget'), token_limit: Number(read('tokens')), max_wall_clock_minutes: Number(read('minutes')) },
    };
    if (body.title.length < 3 || !body.objective) {
      setValidation('Enter a title of at least 3 characters and a learning objective.');
      return;
    }
    if (body.acceptance_criteria.length < 1 || body.acceptance_criteria.length > 20 || body.acceptance_criteria.some((line) => line.length > 1000)) {
      setValidation('Enter 1 to 20 acceptance criteria, one per line, with at most 1000 characters per criterion.');
      return;
    }
    setValidation(null);
    const payload = JSON.stringify(body);
    if (retryKey.current?.payload !== payload) retryKey.current = { payload, key: crypto.randomUUID() };
    create.mutate({ ...body, idempotency_key: retryKey.current.key }, {
      onSuccess: () => {
        form.reset();
        retryKey.current = null;
        onCreated();
      },
    });
  }

  if (agents.isPending) return <LoadingState label="Loading eligible learners" rows={2} />;
  if (agents.isError) return <ErrorState error={agents.error} resource="Eligible learners" compact onRetry={() => void agents.refetch()} />;
  if (learners.length === 0) return <p className={styles.hint}>There are no active learners to choose from in {brief.company.name}.</p>;

  return (
    <form className={styles.practiceForm} onSubmit={submit} aria-label="Assign practice">
      <p className={styles.hint}>Create a draft Work Order. Approval and execution are requested from the Work Order.</p>
      <fieldset className={styles.practiceFields} aria-label="Practice details" disabled={create.isPending}>
        <SelectField label="Learner" name="agent" defaultValue="" required>
          <option value="" disabled>Choose an active agent</option>
          {learners.map((agent) => <option key={agent.id} value={agent.handle}>{agent.display_name} ({agent.handle})</option>)}
        </SelectField>
        <label className={fieldStyles.field}>
          <span className={fieldStyles.label}>Exercise title</span>
          <input className={fieldStyles.input} name="title" required minLength={3} maxLength={200} />
        </label>
        <label className={fieldStyles.field}>
          <span className={fieldStyles.label}>Learning objective</span>
          <textarea className={`${fieldStyles.input} ${styles.practiceTextarea}`} name="objective" required maxLength={4000} rows={3} />
        </label>
        <label className={fieldStyles.field}>
          <span className={fieldStyles.label}>Acceptance criteria (one per line)</span>
          <textarea className={`${fieldStyles.input} ${styles.practiceTextarea}`} name="criteria" required maxLength={20019} rows={4} />
        </label>
        <div className={styles.practiceBudget}>
          <label className={fieldStyles.field}>
            <span className={fieldStyles.label}>Budget (USD)</span>
            <input className={fieldStyles.input} name="budget" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?" required maxLength={20} />
          </label>
          <label className={fieldStyles.field}>
            <span className={fieldStyles.label}>Token limit</span>
            <input className={fieldStyles.input} name="tokens" type="number" required min={1} max={Number.MAX_SAFE_INTEGER} />
          </label>
          <label className={fieldStyles.field}>
            <span className={fieldStyles.label}>Wall clock limit (minutes)</span>
            <input className={fieldStyles.input} name="minutes" type="number" required min={1} max={1440} />
          </label>
        </div>
      </fieldset>
      {error ? <p className={styles.alert} role="alert">{error}</p> : null}
      {create.isSuccess ? <p className={styles.hint} role="status">Draft {create.data.work_order.key} created.</p> : null}
      <Button type="submit" variant="primary" disabled={create.isPending}>
        {create.isPending ? 'Creating draft…' : 'Create practice draft'}
      </Button>
    </form>
  );
}
