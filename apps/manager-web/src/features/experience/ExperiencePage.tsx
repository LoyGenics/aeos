import { BookOpen, CircleAlert, Info, Plus, Sparkles } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { isApiError } from '../../api/client';
import {
  useCreateLesson,
  useExperienceEpisodes,
  useExperienceLessons,
  useTransitionLesson,
} from '../../api/queries';
import type {
  ExperienceEpisodeRecord,
  ExperienceLesson,
  LessonStatus,
  RiskLevel,
} from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CopyButton } from '../../components/CopyButton';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, formatNumber, shortHash } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import styles from './ExperiencePage.module.css';

type ExperienceTab = 'episodes' | 'lessons';
type EpisodeOutcome = ExperienceEpisodeRecord['outcome_status'];
type EpisodeOrigin = ExperienceEpisodeRecord['data_origin'];
type DistillationLevel = ExperienceLesson['distillation_level'];
type EvidenceLevel = ExperienceLesson['evidence_level'];

const EPISODE_OUTCOMES: readonly EpisodeOutcome[] = ['accepted', 'partially_resolved', 'rejected', 'abandoned'];
const EPISODE_ORIGINS: readonly EpisodeOrigin[] = ['production', 'research'];
const LESSON_STATUSES: readonly LessonStatus[] = [
  'candidate',
  'evaluated',
  'verified',
  'promoted',
  'monitored',
  'deprecated',
  'retired',
];
const DISTILLATION_LEVELS: readonly DistillationLevel[] = ['L1', 'L2', 'L3'];

const outcomeMeta: Record<EpisodeOutcome, { label: string; tone: BadgeTone }> = {
  accepted: { label: 'Accepted', tone: 'success' },
  partially_resolved: { label: 'Partially resolved', tone: 'warning' },
  rejected: { label: 'Rejected', tone: 'danger' },
  abandoned: { label: 'Abandoned', tone: 'neutral' },
};

const originLabel: Record<EpisodeOrigin, string> = {
  production: 'Production',
  research: 'Research',
};

const riskMeta: Record<RiskLevel, { label: string; tone: BadgeTone }> = {
  low: { label: 'Low risk', tone: 'neutral' },
  medium: { label: 'Medium risk', tone: 'warning' },
  high: { label: 'High risk', tone: 'danger' },
  critical: { label: 'Critical risk', tone: 'danger' },
};

const distillationMeta: Record<DistillationLevel, { shortLabel: string; label: string; meaning: string; tone: BadgeTone }> = {
  L1: {
    shortLabel: 'L1 · Verified Insight',
    label: 'L1 — Verified Insight',
    meaning: 'Diagnostic or causal finding grounded in sealed execution episodes.',
    tone: 'neutral',
  },
  L2: {
    shortLabel: 'L2 · Procedural Intelligence',
    label: 'L2 — Procedural Intelligence',
    meaning: 'Repeatable workflow pattern with explicit applicability bounds and limitations.',
    tone: 'accent',
  },
  L3: {
    shortLabel: 'L3 · Executable Capability',
    label: 'L3 — Executable Capability',
    meaning: 'Candidate skill, check, or golden-path procedure eligible for registry promotion.',
    tone: 'success',
  },
};

const lessonStatusMeta: Record<LessonStatus, { label: string; tone: BadgeTone; retrievable: boolean }> = {
  candidate: { label: 'Candidate', tone: 'outline', retrievable: false },
  evaluated: { label: 'Evaluated', tone: 'warning', retrievable: false },
  verified: { label: 'Verified', tone: 'success', retrievable: true },
  promoted: { label: 'Promoted', tone: 'accent', retrievable: true },
  monitored: { label: 'Monitored', tone: 'success', retrievable: true },
  deprecated: { label: 'Deprecated', tone: 'warning', retrievable: false },
  retired: { label: 'Retired', tone: 'neutral', retrievable: false },
};

const evidenceLevelLabel: Record<EvidenceLevel, string> = {
  hypothesis: 'Hypothesis',
  supported: 'Supported',
};

function shortDigest(digest: string, length = 12): string {
  const [algorithm, hex] = digest.includes(':') ? digest.split(':', 2) : [null, digest];
  const raw = hex ?? '';
  const shortened = raw.length > length ? `${raw.slice(0, length)}…` : raw;
  return algorithm ? `${algorithm}:${shortened}` : shortened;
}

function ProblemAlert({ error, label }: { error: unknown; label: string }) {
  if (!error) return null;
  if (isApiError(error)) {
    const fieldErrors = error.problem.errors ? Object.entries(error.problem.errors) : [];
    return (
      <div className={styles.problemAlert} role="alert" aria-label={label}>
        <CircleAlert aria-hidden size={16} />
        <div>
          <p className={styles.problemTitle}>
            {error.problem.title} (HTTP {error.status})
          </p>
          {error.problem.detail ? <p className={styles.problemDetail}>{error.problem.detail}</p> : null}
          {fieldErrors.length > 0 ? (
            <ul className={styles.problemList}>
              {fieldErrors.map(([field, messages]) => (
                <li key={field}>
                  <strong>{field}:</strong> {messages.join('; ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className={styles.problemAlert} role="alert" aria-label={label}>
      <CircleAlert aria-hidden size={16} />
      <div>
        <p className={styles.problemTitle}>Operation failed</p>
        <p className={styles.problemDetail}>{error instanceof Error ? error.message : 'An unexpected error occurred.'}</p>
      </div>
    </div>
  );
}

export function ExperiencePage() {
  useDocumentTitle('Experience & Learning');
  const [activeTab, setActiveTab] = useState<ExperienceTab>('episodes');
  const episodesTabId = useId();
  const episodesPanelId = useId();
  const lessonsTabId = useId();
  const lessonsPanelId = useId();

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Experience & Learning"
        title="Experience & learning (CEE / VED)"
        description="Evidence-sealed execution episodes and verified experience distillation across L1–L3."
      />

      <div className={styles.note} role="note">
        <Info aria-hidden size={16} />
        <span>
          <span className={styles.noteTitle}>Experience is evidence, not instructions (ADR-0012 / STD-GEN-006).</span>{' '}
          Recorded episodes include <code>production</code> and <code>research</code> runs only —{' '}
          <code>synthetic_fixture</code> data is excluded from ingestion, distillation, and retrieval.
        </span>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Experience views">
        <button
          id={episodesTabId}
          type="button"
          role="tab"
          className={styles.tab}
          aria-selected={activeTab === 'episodes'}
          aria-controls={episodesPanelId}
          onClick={() => setActiveTab('episodes')}
        >
          Episodes
        </button>
        <button
          id={lessonsTabId}
          type="button"
          role="tab"
          className={styles.tab}
          aria-selected={activeTab === 'lessons'}
          aria-controls={lessonsPanelId}
          onClick={() => setActiveTab('lessons')}
        >
          Distilled Lessons (VED L1–L3)
        </button>
      </div>

      {activeTab === 'episodes' ? (
        <div id={episodesPanelId} role="tabpanel" aria-labelledby={episodesTabId} className={styles.tabPanel}>
          <EpisodesPanel />
        </div>
      ) : (
        <div id={lessonsPanelId} role="tabpanel" aria-labelledby={lessonsTabId} className={styles.tabPanel}>
          <LessonsPanel />
        </div>
      )}
    </div>
  );
}

function EpisodesPanel() {
  const [outcome, setOutcome] = useState<EpisodeOutcome | ''>('');
  const [origin, setOrigin] = useState<EpisodeOrigin | ''>('');
  const filtered = Boolean(outcome || origin);

  const episodes = useExperienceEpisodes({
    outcome_status: outcome || undefined,
    data_origin: origin || undefined,
  });
  const rows = episodes.data ?? [];

  return (
    <Panel flush>
      <div className={fieldStyles.toolbar} role="search">
        <SelectField
          className={fieldStyles.fixed}
          label="Outcome"
          value={outcome}
          onChange={(event) => setOutcome(event.target.value as EpisodeOutcome | '')}
        >
          <option value="">All outcomes</option>
          {EPISODE_OUTCOMES.map((value) => (
            <option key={value} value={value}>
              {outcomeMeta[value].label}
            </option>
          ))}
        </SelectField>
        <SelectField
          className={fieldStyles.fixed}
          label="Data origin"
          value={origin}
          onChange={(event) => setOrigin(event.target.value as EpisodeOrigin | '')}
        >
          <option value="">All origins (production &amp; research)</option>
          {EPISODE_ORIGINS.map((value) => (
            <option key={value} value={value}>
              {originLabel[value]}
            </option>
          ))}
        </SelectField>
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              setOutcome('');
              setOrigin('');
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      {episodes.isPending ? (
        <LoadingState label="Loading experience episodes" rows={6} />
      ) : episodes.isError ? (
        <ErrorState error={episodes.error} resource="Experience episodes" onRetry={() => void episodes.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={20} />}
          title={filtered ? 'No episodes match these filters' : 'No experience episodes recorded yet'}
          description={
            filtered
              ? 'Try another outcome status or data origin.'
              : 'Sealed production and research execution episodes appear here once recorded by the control plane. Synthetic fixtures are excluded.'
          }
        />
      ) : (
        <>
          <p className={styles.resultsNote} aria-live="polite">
            {formatNumber(rows.length)} {rows.length === 1 ? 'episode' : 'episodes'} recorded
          </p>
          <div className={tableStyles.wrap}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
              <thead>
                <tr>
                  <th scope="col">Episode</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Governing risk</th>
                  <th scope="col">Visibility &amp; classification</th>
                  <th scope="col">Canonical SHA-256 digest</th>
                  <th scope="col">Recorded</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((episode) => (
                  <EpisodeRow key={episode.id} episode={episode} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}

function EpisodeRow({ episode }: { episode: ExperienceEpisodeRecord }) {
  const outcome = outcomeMeta[episode.outcome_status];
  const risk = riskMeta[episode.governing_risk];
  return (
    <tr>
      <td data-label="Episode">
        <span className={tableStyles.primary} title={episode.episode_id}>
          <KeyText>{shortHash(episode.episode_id, 18)}</KeyText>
        </span>
        <span className={tableStyles.secondary}>
          v{episode.version} · {originLabel[episode.data_origin]}
        </span>
      </td>
      <td data-label="Outcome">
        <Badge tone={outcome.tone}>{outcome.label}</Badge>
      </td>
      <td data-label="Governing risk">
        <Badge tone={risk.tone}>{risk.label}</Badge>
      </td>
      <td data-label="Visibility & classification">
        <span>{episode.visibility}</span>
        <span className={tableStyles.secondary}>{episode.classification}</span>
      </td>
      <td data-label="Canonical SHA-256 digest">
        <span className={styles.digestCell}>
          <span title={episode.digest}>
            <KeyText>{shortDigest(episode.digest)}</KeyText>
          </span>
          <CopyButton value={episode.digest} label={`Copy canonical digest for episode ${episode.episode_id}`} />
        </span>
      </td>
      <td data-label="Recorded" className={tableStyles.nowrap}>
        {formatDateTime(episode.recorded_at)}
      </td>
    </tr>
  );
}

function LessonsPanel() {
  const [status, setStatus] = useState<LessonStatus | ''>('');
  const [level, setLevel] = useState<DistillationLevel | ''>('');
  const filtered = Boolean(status || level);

  const lessons = useExperienceLessons({
    status: status || undefined,
    distillation_level: level || undefined,
  });
  const rows = lessons.data ?? [];

  return (
    <>
      <div className={styles.note} role="note">
        <Info aria-hidden size={16} />
        <span>
          <span className={styles.noteTitle}>Evidence-gated retrieval and promotion policy:</span> Only{' '}
          <strong>verified+</strong> lessons (<code>verified</code>, <code>promoted</code>, <code>monitored</code>) are
          eligible for retrieval, and promotion happens exclusively through the <strong>Standards Registry</strong>.
          Lifecycle: <code>candidate → evaluated → verified → promoted → monitored → deprecated | retired</code>.
        </span>
      </div>

      <RecordCandidateLessonForm />

      <Panel flush>
        <dl className={styles.legend} aria-label="Distillation level legend">
          {DISTILLATION_LEVELS.map((value) => (
            <div key={value} className={styles.legendItem}>
              <dt>
                <Badge tone={distillationMeta[value].tone}>{distillationMeta[value].label}</Badge>
              </dt>
              <dd>{distillationMeta[value].meaning}</dd>
            </div>
          ))}
        </dl>

        <div className={fieldStyles.toolbar} role="search">
          <SelectField
            className={fieldStyles.fixed}
            label="Filter status"
            value={status}
            onChange={(event) => setStatus(event.target.value as LessonStatus | '')}
          >
            <option value="">All statuses</option>
            {LESSON_STATUSES.map((value) => (
              <option key={value} value={value}>
                {lessonStatusMeta[value].label}
              </option>
            ))}
          </SelectField>
          <SelectField
            className={fieldStyles.fixed}
            label="Filter level"
            value={level}
            onChange={(event) => setLevel(event.target.value as DistillationLevel | '')}
          >
            <option value="">All levels (L1–L3)</option>
            {DISTILLATION_LEVELS.map((value) => (
              <option key={value} value={value}>
                {distillationMeta[value].label}
              </option>
            ))}
          </SelectField>
          {filtered ? (
            <Button
              variant="ghost"
              onClick={() => {
                setStatus('');
                setLevel('');
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>

        {lessons.isPending ? (
          <LoadingState label="Loading distilled lessons" rows={6} />
        ) : lessons.isError ? (
          <ErrorState error={lessons.error} resource="Distilled lessons" onRetry={() => void lessons.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Sparkles size={20} />}
            title={filtered ? 'No lessons match these filters' : 'No distilled lessons recorded yet'}
            description={
              filtered
                ? 'Try another status or distillation level.'
                : 'Record a candidate lesson above to start the evidence-gated VED lifecycle.'
            }
          />
        ) : (
          <>
            <p className={styles.resultsNote} aria-live="polite">
              {formatNumber(rows.length)} {rows.length === 1 ? 'lesson' : 'lessons'}
            </p>
            <ul role="list" className={styles.cards}>
              {rows.map((lesson) => (
                <li key={lesson.id}>
                  <LessonCard lesson={lesson} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </>
  );
}

function RecordCandidateLessonForm() {
  const createLesson = useCreateLesson();
  const keyId = useId();
  const titleId = useId();
  const mechanismId = useId();
  const limitationsId = useId();

  const [key, setKey] = useState('');
  const [title, setTitle] = useState('');
  const [distillationLevel, setDistillationLevel] = useState<DistillationLevel>('L1');
  const [evidenceLevel, setEvidenceLevel] = useState<EvidenceLevel>('hypothesis');
  const [mechanism, setMechanism] = useState('');
  const [limitationsText, setLimitationsText] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const limitations = limitationsText
      .split(/\n|;/)
      .map((item) => item.trim())
      .filter(Boolean);

    createLesson.mutate(
      {
        key: key.trim(),
        title: title.trim(),
        distillation_level: distillationLevel,
        evidence_level: evidenceLevel,
        mechanism: mechanism.trim(),
        limitations: limitations.length > 0 ? limitations : undefined,
      },
      {
        onSuccess: () => {
          setKey('');
          setTitle('');
          setMechanism('');
          setLimitationsText('');
        },
      },
    );
  };

  return (
    <Panel
      title="Record candidate lesson"
      description="New lessons start in candidate status and cannot be retrieved until verified with held-out evidence."
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.formGrid}>
          <div className={fieldStyles.field}>
            <label htmlFor={keyId} className={fieldStyles.label}>
              Lesson key
            </label>
            <input
              id={keyId}
              className={fieldStyles.input}
              type="text"
              required
              placeholder="LES-001"
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
          </div>

          <div className={fieldStyles.field}>
            <label htmlFor={titleId} className={fieldStyles.label}>
              Title
            </label>
            <input
              id={titleId}
              className={fieldStyles.input}
              type="text"
              required
              placeholder="Concise summary of the distilled finding"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <SelectField
            label="Distillation level"
            value={distillationLevel}
            onChange={(event) => setDistillationLevel(event.target.value as DistillationLevel)}
          >
            {DISTILLATION_LEVELS.map((value) => (
              <option key={value} value={value}>
                {distillationMeta[value].label}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="Evidence level"
            value={evidenceLevel}
            onChange={(event) => setEvidenceLevel(event.target.value as EvidenceLevel)}
          >
            <option value="hypothesis">Hypothesis</option>
            <option value="supported">Supported</option>
          </SelectField>
        </div>

        <div className={fieldStyles.field}>
          <label htmlFor={mechanismId} className={fieldStyles.label}>
            Mechanism
          </label>
          <textarea
            id={mechanismId}
            className={styles.textarea}
            required
            placeholder="Explain why this pattern works, what evidence supports it, and what failure mode it prevents."
            value={mechanism}
            onChange={(event) => setMechanism(event.target.value)}
          />
        </div>

        <div className={fieldStyles.field}>
          <label htmlFor={limitationsId} className={fieldStyles.label}>
            Limitations (optional, separate with semicolons or newlines)
          </label>
          <input
            id={limitationsId}
            className={fieldStyles.input}
            type="text"
            placeholder="Applies only to Rails API work orders; unverified on batch jobs"
            value={limitationsText}
            onChange={(event) => setLimitationsText(event.target.value)}
          />
        </div>

        {createLesson.isError ? <ProblemAlert error={createLesson.error} label="Candidate lesson error" /> : null}

        <div className={styles.formActions}>
          <span className={styles.formHint}>Secrets are scanned and rejected by the control plane.</span>
          <Button type="submit" variant="primary" size="sm" disabled={createLesson.isPending}>
            <Plus aria-hidden size={14} />
            {createLesson.isPending ? 'Recording…' : 'Record candidate lesson'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function LessonCard({ lesson }: { lesson: ExperienceLesson }) {
  const titleId = useId();
  const casesId = useId();
  const regressionsId = useId();
  const digestId = useId();
  const registryKeyId = useId();

  const transition = useTransitionLesson();
  const [heldOutCases, setHeldOutCases] = useState('');
  const [regressions, setRegressions] = useState('0');
  const [reportDigest, setReportDigest] = useState('');
  const [registryItemKey, setRegistryItemKey] = useState(lesson.promoted_registry_item_key ?? '');

  const level = distillationMeta[lesson.distillation_level];
  const status = lessonStatusMeta[lesson.status];
  const evidenceEntries = Object.entries(lesson.evaluation_evidence);

  const runTransition = (toStatus: LessonStatus) => {
    let evaluationEvidence: Record<string, unknown> | undefined;
    if (toStatus === 'verified') {
      const parsedCases = Number.parseInt(heldOutCases, 10);
      const parsedRegressions = Number.parseInt(regressions, 10);
      const trimmedDigest = reportDigest.trim();
      if (!Number.isNaN(parsedCases) || trimmedDigest.length > 0) {
        evaluationEvidence = {
          ...(Number.isNaN(parsedCases) ? {} : { held_out_cases: parsedCases }),
          passed: true,
          ...(Number.isNaN(parsedRegressions) ? {} : { regressions: parsedRegressions }),
          ...(trimmedDigest ? { report_digest: trimmedDigest } : {}),
        };
      }
    }

    const trimmedRegistryKey = registryItemKey.trim();
    transition.mutate({
      id: lesson.id,
      to_status: toStatus,
      evaluation_evidence: evaluationEvidence,
      promoted_registry_item_key: toStatus === 'promoted' && trimmedRegistryKey ? trimmedRegistryKey : undefined,
    });
  };

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.cardIds}>
          <KeyText>{lesson.key}</KeyText>
          <Badge tone={level.tone}>{level.shortLabel}</Badge>
          <Badge tone={status.tone}>{status.label}</Badge>
          <Badge tone="outline">Evidence: {evidenceLevelLabel[lesson.evidence_level]}</Badge>
          <Badge tone={status.retrievable ? 'success' : 'neutral'} size="sm">
            {status.retrievable ? 'Eligible for retrieval' : 'Not retrievable'}
          </Badge>
          <span className={styles.cardVersion}>v{lesson.version}</span>
        </div>
        <h3 id={titleId} className={styles.cardTitle}>
          {lesson.title}
        </h3>
        <p className={styles.mechanism}>{lesson.mechanism}</p>
        <dl className={styles.meta}>
          <div>
            <dt>Updated</dt>
            <dd>{formatDateTime(lesson.updated_at)}</dd>
          </div>
          {lesson.promoted_registry_item_key ? (
            <div>
              <dt>Standards Registry item</dt>
              <dd>
                <KeyText>{lesson.promoted_registry_item_key}</KeyText>
              </dd>
            </div>
          ) : null}
        </dl>
      </header>

      {lesson.limitations.length > 0 ? (
        <div>
          <h4 className={styles.sectionTitle}>Limitations</h4>
          <ul className={styles.bullets}>
            {lesson.limitations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {evidenceEntries.length > 0 ? (
        <div>
          <h4 className={styles.sectionTitle}>Evaluation evidence</h4>
          <dl className={styles.meta}>
            {evidenceEntries.map(([k, v]) => (
              <div key={k}>
                <dt>{k.replaceAll('_', ' ')}</dt>
                <dd>{typeof v === 'string' && v.startsWith('sha256:') ? shortDigest(v) : String(v)}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {lesson.status === 'evaluated' ? (
        <details className={styles.evidenceDetails}>
          <summary>Attach held-out evaluation evidence (required for verification)</summary>
          <div className={styles.evidenceInputs}>
            <div className={fieldStyles.field}>
              <label htmlFor={casesId} className={fieldStyles.label}>
                Held-out cases
              </label>
              <input
                id={casesId}
                className={fieldStyles.input}
                type="number"
                min={1}
                placeholder="5"
                value={heldOutCases}
                onChange={(event) => setHeldOutCases(event.target.value)}
              />
            </div>
            <div className={fieldStyles.field}>
              <label htmlFor={regressionsId} className={fieldStyles.label}>
                Regressions
              </label>
              <input
                id={regressionsId}
                className={fieldStyles.input}
                type="number"
                min={0}
                value={regressions}
                onChange={(event) => setRegressions(event.target.value)}
              />
            </div>
            <div className={fieldStyles.field}>
              <label htmlFor={digestId} className={fieldStyles.label}>
                Report SHA-256 digest
              </label>
              <input
                id={digestId}
                className={fieldStyles.input}
                type="text"
                placeholder="sha256:..."
                value={reportDigest}
                onChange={(event) => setReportDigest(event.target.value)}
              />
            </div>
          </div>
        </details>
      ) : null}

      {lesson.status === 'verified' ? (
        <div className={styles.promoteInline}>
          <div className={[fieldStyles.field, styles.promoteField].join(' ')}>
            <label htmlFor={registryKeyId} className={fieldStyles.label}>
              Standards Registry item key
            </label>
            <input
              id={registryKeyId}
              className={fieldStyles.input}
              type="text"
              placeholder="STD-ENG-004 or skill key"
              value={registryItemKey}
              onChange={(event) => setRegistryItemKey(event.target.value)}
            />
          </div>
        </div>
      ) : null}

      {transition.isError ? <ProblemAlert error={transition.error} label={`Transition error for ${lesson.key}`} /> : null}

      <div className={styles.actionsRow}>
        {lesson.status === 'candidate' ? (
          <Button
            size="sm"
            variant="primary"
            disabled={transition.isPending}
            onClick={() => runTransition('evaluated')}
          >
            Mark evaluated
          </Button>
        ) : null}
        {lesson.status === 'evaluated' ? (
          <Button
            size="sm"
            variant="primary"
            disabled={transition.isPending}
            onClick={() => runTransition('verified')}
          >
            Verify with held-out evidence
          </Button>
        ) : null}
        {lesson.status === 'verified' ? (
          <Button
            size="sm"
            variant="primary"
            disabled={transition.isPending}
            onClick={() => runTransition('promoted')}
          >
            Promote via registry
          </Button>
        ) : null}
        {lesson.status === 'promoted' ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={transition.isPending}
            onClick={() => runTransition('monitored')}
          >
            Start monitoring
          </Button>
        ) : null}
        {lesson.status !== 'deprecated' && lesson.status !== 'retired' ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={transition.isPending}
            onClick={() => runTransition('deprecated')}
          >
            Deprecate
          </Button>
        ) : null}
        {lesson.status === 'deprecated' ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={transition.isPending}
            onClick={() => runTransition('retired')}
          >
            Retire
          </Button>
        ) : null}
        {lesson.status === 'retired' ? (
          <span className={styles.muted}>Retired — preserved for audit history.</span>
        ) : null}
      </div>
    </article>
  );
}
