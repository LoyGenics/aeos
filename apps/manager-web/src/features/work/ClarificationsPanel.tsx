import { CircleAlert, MessageCircleQuestion } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useAnswerClarification, useWorkOrderClarifications } from '../../api/queries';
import type { WorkOrderClarification, WorkOrderDetail } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { ErrorState } from '../../components/States';
import { formatDateTime, shortHash } from '../../lib/format';
import { paths } from '../../lib/routes';
import { formatProblemError } from './workFormat';
import pageStyles from './WorkOrderDetailPage.module.css';
import styles from './ClarificationsPanel.module.css';

const ANSWER_MAX = 4000;

/**
 * Business Analyst questions about the Work Order and the requester's answers (ADR-0032).
 * Questions and answers are requester-facing data shown as plain text. The answer form is
 * offered only when core-api says the viewer may answer (`meta.can_answer`); core-api still
 * decides every request.
 */
export function ClarificationsPanel({ workOrder }: { workOrder: WorkOrderDetail }) {
  const clarifications = useWorkOrderClarifications(workOrder.key);
  const blockedForClarification = workOrder.blocked_reason_code === 'clarification_required';

  if (clarifications.isPending) return null;
  if (clarifications.isError) {
    return (
      <Panel title="Business analyst questions">
        <ErrorState error={clarifications.error} resource="Clarification questions" onRetry={() => void clarifications.refetch()} />
      </Panel>
    );
  }

  const { data: questions, meta } = clarifications.data;
  // Nothing was asked and nothing waits: no empty panel.
  if (questions.length === 0 && !blockedForClarification) return null;

  return (
    <Panel
      title="Business analyst questions"
      description="Questions the business analyst asked about this request. Answers are recorded as new revisions; nothing is edited."
    >
      {blockedForClarification ? <BlockedBanner openBlocking={meta.open_blocking_count} /> : null}
      <ul role="list" className={pageStyles.list} aria-label="Business analyst questions">
        {questions.map((question) => (
          <ClarificationItem key={question.id} workOrderKey={workOrder.key} question={question} canAnswer={meta.can_answer} />
        ))}
      </ul>
      {!meta.can_answer && meta.open_count > 0 ? (
        <p className={pageStyles.muted}>
          Only a person who can change this Work Order answers, while it is draft, clarifying or blocked.
        </p>
      ) : null}
    </Panel>
  );
}

function BlockedBanner({ openBlocking }: { openBlocking: number }) {
  return (
    <div className={styles.banner} role="status">
      <CircleAlert aria-hidden size={16} />
      <div className={styles.bannerBody}>
        <span className={styles.bannerTitle}>Blocked for clarification</span>
        {openBlocking > 0 ? (
          <span>
            The business analyst asked {openBlocking} blocking question{openBlocking === 1 ? '' : 's'} that the requester has not
            answered. Next step: answer every blocking question below.
          </span>
        ) : (
          <span>Every blocking question is answered.</span>
        )}
        <span>
          Then unblock the Work Order to <strong>Clarifying</strong> and mark it <strong>Ready</strong>: the requirements changed,
          so it needs a new approval before another run (it cannot go back to the queue directly).
        </span>
      </div>
    </div>
  );
}

function ClarificationItem({ workOrderKey, question, canAnswer }: { workOrderKey: string; question: WorkOrderClarification; canAnswer: boolean }) {
  const agent = question.asked_by.agent;
  return (
    <li className={pageStyles.itemCard}>
      <div className={pageStyles.itemHeader}>
        <MessageCircleQuestion aria-hidden size={14} />
        <KeyText>{question.label}</KeyText>
        <Badge tone={question.blocking ? 'warning' : 'outline'} size="sm">
          {question.blocking ? 'Blocking' : 'Non-blocking'}
        </Badge>
        <Badge tone={question.status === 'answered' ? 'success' : 'neutral'} size="sm">
          {question.status === 'answered' ? 'Answered' : 'Open'}
        </Badge>
        {question.revision > 1 ? (
          <Badge tone="outline" size="sm">
            Revision {question.revision}
          </Badge>
        ) : null}
      </div>
      <p className={[pageStyles.itemStatement, styles.question].join(' ')}>{question.question}</p>
      <div className={pageStyles.itemMeta}>
        <span>
          Asked by <Link to={paths.agent(agent.handle)}>{agent.display_name}</Link> in run{' '}
          <KeyText>{shortHash(question.asked_by.agent_run_id, 8)}</KeyText>
        </span>
        <span>{formatDateTime(question.asked_at)}</span>
      </div>
      {question.answer !== null ? (
        <>
          <p className={styles.answer} aria-label={`Answer to ${question.label}`}>
            {question.answer}
          </p>
          <div className={pageStyles.itemMeta}>
            <span>Answered by {question.answered_by?.display_name ?? 'unknown'}</span>
            {question.answered_at ? <span>{formatDateTime(question.answered_at)}</span> : null}
            {question.history.some((h) => h.answer !== null) ? (
              <span>{question.history.filter((h) => h.answer !== null).length} earlier answer(s) kept as history</span>
            ) : null}
          </div>
        </>
      ) : null}
      {canAnswer ? <AnswerForm workOrderKey={workOrderKey} question={question} /> : null}
    </li>
  );
}

function AnswerForm({ workOrderKey, question }: { workOrderKey: string; question: WorkOrderClarification }) {
  const answer = useAnswerClarification(workOrderKey);
  const [text, setText] = useState('');
  const [validation, setValidation] = useState<string | null>(null);
  const fieldId = useId();
  const answered = question.answer !== null;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (answer.isPending) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      setValidation('Write an answer first.');
      return;
    }
    if (trimmed.length > ANSWER_MAX) {
      setValidation(`An answer has at most ${ANSWER_MAX} characters.`);
      return;
    }
    setValidation(null);
    answer.mutate({ id: question.id, answer: trimmed }, { onSuccess: () => setText('') });
  };

  const problem = validation
    ? { title: 'Answer not recorded', detail: validation, fieldErrors: [] }
    : answer.isError
      ? formatProblemError(answer.error)
      : null;

  return (
    <form className={styles.answerForm} onSubmit={onSubmit} noValidate>
      {problem ? (
        <div className={pageStyles.alert} role="alert">
          <CircleAlert aria-hidden size={16} />
          <div className={pageStyles.alertBody}>
            <span className={pageStyles.alertTitle}>{problem.title}</span>
            {problem.detail ? <span>{problem.detail}</span> : null}
          </div>
        </div>
      ) : null}
      <div className={fieldStyles.field}>
        <label htmlFor={fieldId} className={fieldStyles.label}>
          {answered ? `Correct the answer to ${question.label}` : `Answer to ${question.label}`}
        </label>
        <textarea
          id={fieldId}
          className={fieldStyles.input}
          rows={3}
          maxLength={ANSWER_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div className={styles.answerActions}>
        <Button type="submit" variant={answered ? 'secondary' : 'primary'} size="sm" disabled={answer.isPending}>
          {answer.isPending ? 'Recording…' : answered ? 'Record corrected answer' : 'Record answer'}
        </Button>
      </div>
    </form>
  );
}
