import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { queryKeys, useWorkOrderInvestigation, useWorkOrderTrace } from '../../api/queries';
import type {
  InvestigationEpisode,
  InvestigationRelation,
  WorkOrderInvestigation,
  WorkOrderTrace,
  WorkOrderTraceEntry,
} from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import styles from './OperationsNetwork.module.css';
import {
  EVIDENCE_LEVEL_ORDER,
  EVIDENCE_LEVEL_TONE,
  LIVENESS_DISPLAY,
  TRACE_KIND_LABEL,
  humanize,
  isEvidenceLevel,
  runStatesAtStep,
} from './operationsGraph';
import { formatWorkOrderState, workOrderTone } from './worldHelpers';

type TraceTab = 'trace' | 'replay' | 'investigation';

const TABS: ReadonlyArray<{ key: TraceTab; label: string }> = [
  { key: 'trace', label: 'Live trace' },
  { key: 'replay', label: 'Replay' },
  { key: 'investigation', label: 'Root-cause investigation' },
];

interface WorkOrderTracePanelProps {
  workOrderKey: string;
  /** Living World stream cursor; when it moves the trace is re-fetched (ADR-0015/0026). */
  streamCursor: string | null;
  onClose: () => void;
  onSelectAgent: (handle: string) => void;
}

export function WorkOrderTracePanel({ workOrderKey, streamCursor, onClose, onSelectAgent }: WorkOrderTracePanelProps) {
  const [tab, setTab] = useState<TraceTab>('trace');
  const tabsId = useId();
  const queryClient = useQueryClient();
  const traceQuery = useWorkOrderTrace(workOrderKey);
  const trace = traceQuery.data;

  const lastCursor = useRef(streamCursor);
  useEffect(() => {
    if (lastCursor.current === streamCursor) return;
    lastCursor.current = streamCursor;
    void queryClient.invalidateQueries({ queryKey: queryKeys.workOrderTrace(workOrderKey) });
  }, [queryClient, streamCursor, workOrderKey]);

  return (
    <section className={styles.panelCard} aria-label={`Work Order trace: ${workOrderKey}`}>
      <header className={styles.panelHeader}>
        <div className={styles.badgeRow}>
          <h2 className={styles.panelTitle}>
            <Link to={paths.workOrder(workOrderKey)}>{workOrderKey}</Link>
            {trace ? ` · ${trace.work_order.title}` : ''}
          </h2>
          {trace ? (
            <>
              <Badge tone={workOrderTone(trace.work_order.state)} size="sm">
                {formatWorkOrderState(trace.work_order.state)}
              </Badge>
              <Badge tone={LIVENESS_DISPLAY[trace.liveness.state].tone} size="sm">
                {LIVENESS_DISPLAY[trace.liveness.state].label}
              </Badge>
            </>
          ) : null}
        </div>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label={`Close trace for ${workOrderKey}`}>
          <X size={14} aria-hidden />
        </Button>
      </header>

      <div className={styles.tabList} role="tablist" aria-label={`${workOrderKey} trace views`}>
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`${tabsId}-${item.key}`}
            aria-selected={tab === item.key}
            aria-controls={`${tabsId}-${item.key}-panel`}
            className={styles.tabBtn}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${tabsId}-${tab}-panel`} aria-labelledby={`${tabsId}-${tab}`}>
        {traceQuery.isPending ? (
          <LoadingState label={`Loading trace for ${workOrderKey}`} rows={4} />
        ) : traceQuery.error ? (
          <ErrorState error={traceQuery.error} resource="Work Order" onRetry={() => void traceQuery.refetch()} compact />
        ) : trace ? (
          tab === 'trace' ? (
            <TraceTimeline trace={trace} onSelectAgent={onSelectAgent} />
          ) : tab === 'replay' ? (
            <TraceReplay key={trace.work_order.id} trace={trace} />
          ) : (
            <InvestigationView workOrderKey={workOrderKey} />
          )
        ) : null}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Live trace
// ---------------------------------------------------------------------------

function TraceTimeline({ trace, onSelectAgent }: { trace: WorkOrderTrace; onSelectAgent: (handle: string) => void }) {
  const { liveness } = trace;
  return (
    <div className={styles.levelGroup}>
      <p className={styles.honestyNote}>
        {liveness.state === 'stale'
          ? `An active run has sent no evidence for longer than ${liveness.staleness_threshold_seconds} s (last evidence ${formatDateTime(liveness.last_evidence_at)}). Its true state is unknown.`
          : liveness.state === 'live'
            ? `Active run evidence received ${formatDateTime(liveness.last_evidence_at)}. Updates arrive through the Living World stream, with polling as a fallback.`
            : liveness.state === 'no_activity_recorded'
              ? 'No agent run has been recorded for this Work Order.'
              : `Last run evidence ${formatDateTime(liveness.last_evidence_at)}.`}
      </p>
      {trace.runs.length > 0 ? (
        <p className={styles.relationMeta}>
          Runs recorded: {trace.runs.map((run) => `${run.agent.display_name} (${run.status})`).join(' · ')}
        </p>
      ) : null}
      <QaVerdict trace={trace} />
      {trace.truncated ? (
        <Badge tone="warning" size="sm">
          Trace limited — the oldest records are shown first
        </Badge>
      ) : null}
      <ol className={styles.traceList} aria-label={`${trace.work_order.key} execution trace`}>
        {trace.entries.map((entry) => (
          <TraceItem key={entry.id} entry={entry} onSelectAgent={onSelectAgent} />
        ))}
      </ol>
    </div>
  );
}

function QaVerdict({ trace }: { trace: WorkOrderTrace }) {
  const verdict = trace.qa_verdict;
  if (!verdict) {
    return <p className={styles.mutedNote}>No QA verdict recorded (no experience episode for this Work Order).</p>;
  }
  return (
    <div className={styles.inspector}>
      <div className={styles.badgeRow}>
        <h3 className={styles.miniTitle}>QA verdict (as recorded in the experience episode)</h3>
        <Badge tone={verdict.outcome_status === 'accepted' ? 'success' : 'warning'} size="sm">
          {humanize(verdict.outcome_status)}
        </Badge>
      </div>
      <p className={styles.relationMeta}>
        Verified by {verdict.verified_by ?? 'no independent reviewer recorded'} · {formatDateTime(verdict.recorded_at)} ·{' '}
        {verdict.data_origin}
      </p>
      {verdict.criteria.length > 0 ? (
        <ul className={styles.plainList} aria-label="QA criteria results">
          {verdict.criteria.map((criterion) => (
            <li key={criterion.criterion_ref}>
              {criterion.criterion_ref}: {humanize(criterion.result)}
              {criterion.evidence_refs.length > 0 ? ` (evidence ${criterion.evidence_refs.join(', ')})` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function TraceItem({
  entry,
  current = false,
  onSelectAgent,
}: {
  entry: WorkOrderTraceEntry;
  current?: boolean;
  onSelectAgent?: (handle: string) => void;
}) {
  const reason = entry.attributes.reason;
  return (
    <li className={[styles.traceItem, current ? styles.traceItemCurrent : ''].filter(Boolean).join(' ')} aria-current={current ? 'step' : undefined}>
      <span className={styles.traceItemHeader}>
        <Badge tone="outline" size="sm">
          {entry.sequence}. {TRACE_KIND_LABEL[entry.kind]}
        </Badge>
        <span>{entry.summary}</span>
      </span>
      <span className={styles.relationMeta}>
        {formatDateTime(entry.occurred_at)}
        {entry.actor_display ? ` · by ${entry.actor_display}` : ''} · state after: {formatWorkOrderState(entry.work_order_state)}
      </span>
      {typeof reason === 'string' && reason ? <span className={styles.relationMeta}>Reason (verbatim): {reason}</span> : null}
      {entry.agent && onSelectAgent ? (
        <span>
          <Button size="sm" variant="ghost" onClick={() => onSelectAgent(entry.agent!.handle)}>
            Inspect {entry.agent.display_name}
          </Button>
        </span>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Historical replay
// ---------------------------------------------------------------------------

function TraceReplay({ trace }: { trace: WorkOrderTrace }) {
  const total = trace.entries.length;
  const [step, setStep] = useState(total > 0 ? 1 : 0);
  const sliderId = useId();

  if (total === 0) {
    return <EmptyState compact title="Nothing to replay" description="No persisted step exists for this Work Order yet." />;
  }

  const current = trace.entries[step - 1]!;
  const runs = runStatesAtStep(trace.entries, step);

  return (
    <div className={styles.levelGroup}>
      <p className={styles.honestyNote}>
        Replay steps through the persisted records in order. The state shown is the Work Order state recorded after
        each step; run statuses come only from run events up to that step.
      </p>
      <div className={styles.replayControls}>
        <Button size="sm" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={step <= 1}>
          <ChevronLeft size={14} aria-hidden />
          <span>Previous step</span>
        </Button>
        <label htmlFor={sliderId} className="visually-hidden">
          Replay step
        </label>
        <input
          id={sliderId}
          className={styles.rangeInput}
          type="range"
          min={1}
          max={total}
          value={step}
          aria-valuetext={`Step ${step} of ${total}: ${current.summary}`}
          onChange={(event) => setStep(Number(event.target.value))}
        />
        <Button size="sm" onClick={() => setStep((s) => Math.min(total, s + 1))} disabled={step >= total}>
          <span>Next step</span>
          <ChevronRight size={14} aria-hidden />
        </Button>
        <span className={styles.graphCounts}>
          Step {step} of {total}
        </span>
      </div>
      <dl className={styles.factList} aria-label="Replay state">
        <dt>At</dt>
        <dd>{formatDateTime(current.occurred_at)}</dd>
        <dt>Step</dt>
        <dd>{current.summary}</dd>
        <dt>Work Order state</dt>
        <dd>{formatWorkOrderState(current.work_order_state)}</dd>
        <dt>Runs</dt>
        <dd>{runs.length === 0 ? 'No run recorded yet' : runs.map((run) => `${run.agentName}: ${run.status}`).join(' · ')}</dd>
      </dl>
      <ol className={styles.traceList} aria-label="Replayed steps">
        {trace.entries.slice(0, step).map((entry) => (
          <TraceItem key={entry.id} entry={entry} current={entry.sequence === step} />
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root-cause investigation
// ---------------------------------------------------------------------------

function InvestigationView({ workOrderKey }: { workOrderKey: string }) {
  const query = useWorkOrderInvestigation(workOrderKey);
  if (query.isPending) return <LoadingState label="Loading investigation" rows={4} />;
  if (query.error) return <ErrorState error={query.error} resource="Work Order" onRetry={() => void query.refetch()} compact />;
  return <InvestigationBody investigation={query.data} />;
}

function InvestigationBody({ investigation }: { investigation: WorkOrderInvestigation }) {
  const { outcome } = investigation;
  return (
    <div className={styles.levelGroup}>
      <p className={styles.honestyNote}>
        Evidence levels are shown exactly as recorded (observation, hypothesis, supported, refuted, inconclusive). AEOS
        does not infer causes: an observation or hypothesis is never presented as the cause.
      </p>
      <p className={styles.honestyNote} data-causal-support={investigation.causal_support_recorded}>
        {investigation.causal_support_recorded
          ? 'An episode recorded a supported cause backed by tool-produced evidence (see the Supported group).'
          : 'No supported causal relation has been recorded for this Work Order.'}
      </p>

      <section aria-label="Outcome" className={styles.levelGroup}>
        <h3 className={styles.miniTitle}>Outcome</h3>
        {!outcome.investigable ? (
          <p className={styles.mutedNote}>
            This Work Order has not failed, been rejected, sent to rework, blocked or cancelled. The recorded material is
            still listed below.
          </p>
        ) : null}
        {outcome.outcome_transition ? (
          <p>
            {outcome.outcome_transition.from_state} → {outcome.outcome_transition.to_state} ({outcome.outcome_transition.event}) by{' '}
            {outcome.outcome_transition.actor_display} at {formatDateTime(outcome.outcome_transition.occurred_at)}
            {outcome.outcome_transition.reason ? ` — reason (verbatim): ${outcome.outcome_transition.reason}` : ''}
          </p>
        ) : null}
        {outcome.unsuccessful_runs.length > 0 ? (
          <ul className={styles.plainList} aria-label="Unsuccessful runs">
            {outcome.unsuccessful_runs.map((run) => (
              <li key={run.agent_run_id}>
                {run.agent.display_name}: run {run.status}
                {run.failure?.code ? ` — failure code ${run.failure.code}` : ''}
                {run.failure?.message ? ` (${run.failure.message})` : ''}
                {run.cancellation_reason ? ` — ${run.cancellation_reason}` : ''}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.mutedNote}>No failed, cancelled, timed-out or blocked run recorded.</p>
        )}
      </section>

      <section aria-label="Sealed predictions" className={styles.levelGroup}>
        <h3 className={styles.miniTitle}>Sealed predictions ({investigation.predictions.length})</h3>
        {investigation.predictions.length === 0 ? <p className={styles.mutedNote}>No impact prediction was received.</p> : null}
        {investigation.predictions.map((prediction) => (
          <div key={prediction.prediction_id} className={styles.inspector}>
            <span className={styles.relationMeta}>
              {prediction.agent_handle ?? 'agent'} · {prediction.risk_level} risk · {prediction.depth} · received{' '}
              {formatDateTime(prediction.received_at)}
              {prediction.superseded_by_prediction_id ? ' · superseded by a later prediction' : ''}
            </span>
            {prediction.change_summary ? <p>{prediction.change_summary}</p> : null}
            <ul className={styles.plainList} aria-label="Predicted effects">
              {prediction.predicted_effects.map((effect) => (
                <li key={effect.id ?? effect.effect}>
                  {effect.id}: {effect.effect} ({effect.category}, likelihood {effect.likelihood}, confidence {effect.confidence})
                </li>
              ))}
            </ul>
            {prediction.invariants_at_risk.length > 0 ? (
              <p className={styles.relationMeta}>
                Invariants at risk: {prediction.invariants_at_risk.map((inv) => `${inv.id} ${inv.statement}`).join('; ')}
              </p>
            ) : null}
            {prediction.missing_tests.length > 0 ? (
              <p className={styles.relationMeta}>
                Missing tests named: {prediction.missing_tests.map((t) => t.description).join('; ')}
              </p>
            ) : null}
            {prediction.uncertainty ? <p className={styles.relationMeta}>Stated uncertainty: {prediction.uncertainty}</p> : null}
          </div>
        ))}
      </section>

      {investigation.episodes.length === 0 ? (
        <p className={styles.mutedNote}>No experience episode recorded: there are no QA findings or relations to walk back through.</p>
      ) : (
        investigation.episodes.map((episode) => <EpisodeFindings key={episode.id} episode={episode} />)
      )}

      {investigation.lessons.length > 0 ? (
        <section aria-label="Lessons from these episodes" className={styles.levelGroup}>
          <h3 className={styles.miniTitle}>Lessons distilled from these episodes</h3>
          <ul className={styles.plainList}>
            {investigation.lessons.map((lesson) => (
              <li key={lesson.id}>
                {lesson.title} — {lesson.status}, evidence level {lesson.evidence_level}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function EpisodeFindings({ episode }: { episode: InvestigationEpisode }) {
  const [regression, setRegression] = useState<string | null>(null);
  const shown = regression
    ? episode.relations.filter((relation) =>
        (episode.regressions.find((r) => r.id === regression)?.related_relations ?? []).includes(relation.id ?? ''),
      )
    : episode.relations;
  const groups = EVIDENCE_LEVEL_ORDER.map((level) => ({ level, items: shown.filter((r) => r.evidence_level === level) }));
  const unlabelled = shown.filter((r) => !isEvidenceLevel(r.evidence_level));

  return (
    <section aria-label={`Episode ${episode.episode_id.slice(0, 8)} findings`} className={styles.levelGroup}>
      <h3 className={styles.miniTitle}>
        Episode {episode.episode_id.slice(0, 8)} — outcome {humanize(episode.outcome_status)} ({episode.data_origin}),
        verified by {episode.verified_by ?? 'no independent reviewer recorded'}
      </h3>

      <div className={tableStyles.wrap}>
        <table className={tableStyles.table}>
          <caption className={styles.tableCaption}>QA verification findings</caption>
          <thead>
            <tr>
              <th scope="col">Criterion</th>
              <th scope="col">Result</th>
              <th scope="col">Evidence</th>
            </tr>
          </thead>
          <tbody>
            {episode.verification.map((criterion, index) => (
              <tr key={criterion.criterion_ref ?? index}>
                <td>{criterion.criterion_ref}</td>
                <td>{criterion.result ? humanize(criterion.result) : '—'}</td>
                <td className={styles.mono}>{criterion.evidence_refs.join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {episode.prediction_assessments.length > 0 ? (
        <ul className={styles.plainList} aria-label="Prediction assessments">
          {episode.prediction_assessments.map((assessment) => (
            <li key={assessment.id ?? assessment.ref}>
              {assessment.ref}: {assessment.result ? humanize(assessment.result) : '—'}
              {assessment.regression_refs.length > 0 ? ` (regressions ${assessment.regression_refs.join(', ')})` : ''}
            </li>
          ))}
        </ul>
      ) : null}

      {episode.regressions.length > 0 ? (
        <div className={styles.replayControls} role="group" aria-label="Walk back from a regression">
          {episode.regressions.map((item) => (
            <Button
              key={item.id}
              size="sm"
              variant={regression === item.id ? 'primary' : 'secondary'}
              aria-pressed={regression === item.id}
              onClick={() => setRegression((current) => (current === item.id ? null : item.id))}
            >
              {item.id}: {item.description} ({item.status})
            </Button>
          ))}
        </div>
      ) : null}

      {shown.length === 0 ? (
        <p className={styles.mutedNote}>No relation recorded{regression ? ` for ${regression}` : ''}.</p>
      ) : (
        <div className={styles.sectionGrid}>
          {groups
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <RelationGroup key={group.level} title={group.level} tone={EVIDENCE_LEVEL_TONE[group.level]} relations={group.items} />
            ))}
          {unlabelled.length > 0 ? <RelationGroup title="unlabelled" tone="neutral" relations={unlabelled} /> : null}
        </div>
      )}

      {episode.evidence.length > 0 ? (
        <div className={tableStyles.wrap}>
          <table className={tableStyles.table}>
            <caption className={styles.tableCaption}>Evidence items (only tool-produced items can support or refute a cause)</caption>
            <thead>
              <tr>
                <th scope="col">Id</th>
                <th scope="col">Kind</th>
                <th scope="col">Produced by</th>
                <th scope="col">Command / exit code</th>
                <th scope="col">Summary</th>
              </tr>
            </thead>
            <tbody>
              {episode.evidence.map((item, index) => (
                <tr key={item.id ?? index}>
                  <td>{item.id}</td>
                  <td>{item.kind ? humanize(item.kind) : '—'}</td>
                  <td>
                    {item.produced_by_type ?? '—'}
                    {item.produced_by_tool ? ` (${item.produced_by_tool})` : ''}
                  </td>
                  <td className={styles.mono}>
                    {item.command ?? '—'}
                    {item.exit_code !== null ? ` → ${item.exit_code}` : ''}
                  </td>
                  <td>{item.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {episode.known_limitations.length > 0 ? (
        <p className={styles.relationMeta}>Known limitations: {episode.known_limitations.join(' ')}</p>
      ) : null}
    </section>
  );
}

function RelationGroup({
  title,
  tone,
  relations,
}: {
  title: string;
  tone: Parameters<typeof Badge>[0]['tone'];
  relations: readonly InvestigationRelation[];
}) {
  return (
    <section className={styles.inspector} aria-label={`Evidence level: ${title}`}>
      <div className={styles.badgeRow}>
        <Badge tone={tone} size="sm">
          {title}
        </Badge>
        <span className={styles.relationMeta}>{relations.length} recorded</span>
      </div>
      <ul className={styles.plainList}>
        {relations.map((relation, index) => (
          <li key={relation.id ?? index}>
            <strong>{relation.id}</strong> {relation.from.kind} {relation.from.ref} — {relation.type ? humanize(relation.type) : 'relation'} —{' '}
            {relation.to.kind} {relation.to.ref}
            <span className={styles.relationMeta}>
              {' '}
              · asserted by {relation.asserted_by_type ?? '—'} {relation.asserted_by_id ?? ''}
              {relation.evidence_refs.length > 0 ? ` · evidence ${relation.evidence_refs.join(', ')}` : ' · no evidence cited'}
            </span>
            {relation.rationale ? <span className={styles.relationMeta}> · rationale: {relation.rationale}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
