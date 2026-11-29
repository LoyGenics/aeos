import { FlaskConical, Lock, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import { useResearchExperiments } from '../../api/queries';
import type { ResearchExperimentRecord } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CopyButton } from '../../components/CopyButton';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { asExperimentResult, ExperimentResultView } from './ExperimentResultView';
import styles from './ResearchPage.module.css';

type ExperimentTrack = ResearchExperimentRecord['track'];
type ExperimentMode = ResearchExperimentRecord['evaluation_mode'];
type ExperimentStatus = ResearchExperimentRecord['status'];

const TRACKS: readonly ExperimentTrack[] = ['model_capability', 'adaptive_agent', 'organizational'];
const STATUSES: readonly ExperimentStatus[] = ['draft', 'locked', 'running', 'completed', 'archived'];
const EVALUATION_MODES: readonly ExperimentMode[] = ['controlled_experience', 'end_to_end_evolution'];

const trackMeta: Record<ExperimentTrack, { label: string; tone: BadgeTone; note: string }> = {
  model_capability: {
    label: 'Model Capability Track',
    tone: 'accent',
    note: 'Requires pinned models under a fixed harness.',
  },
  adaptive_agent: {
    label: 'Adaptive Agent Track',
    tone: 'warning',
    note: 'Measures system-level performance (never a pure foundation-model ranking).',
  },
  organizational: {
    label: 'Organizational Track',
    tone: 'neutral',
    note: 'Evaluates multi-agent coordination, routing, and governance outcomes.',
  },
};

const modeMeta: Record<ExperimentMode, { label: string; meaning: string; tone: BadgeTone }> = {
  controlled_experience: {
    label: 'Controlled Experience Evaluation',
    meaning: 'Frozen distilled experience corpus evaluated against held-out tasks under controlled conditions.',
    tone: 'accent',
  },
  end_to_end_evolution: {
    label: 'End-to-End Evolution',
    meaning: 'Longitudinal live-evolution evaluation — always reported separately from Controlled Experience Evaluation.',
    tone: 'outline',
  },
};

const statusMeta: Record<ExperimentStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: 'Draft', tone: 'outline' },
  locked: { label: 'Locked', tone: 'accent' },
  running: { label: 'Running', tone: 'warning' },
  completed: { label: 'Completed', tone: 'success' },
  archived: { label: 'Archived', tone: 'neutral' },
};

function shortDigest(digest: string, length = 12): string {
  const [algorithm, hex] = digest.includes(':') ? digest.split(':', 2) : [null, digest];
  const raw = hex ?? '';
  const shortened = raw.length > length ? `${raw.slice(0, length)}…` : raw;
  return algorithm ? `${algorithm}:${shortened}` : shortened;
}

function readStringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function ResearchPage() {
  useDocumentTitle('Research Observatory');
  const [track, setTrack] = useState<ExperimentTrack | ''>('');
  const [status, setStatus] = useState<ExperimentStatus | ''>('');
  const filtered = Boolean(track || status);

  const experiments = useResearchExperiments({
    track: track || undefined,
    status: status || undefined,
  });
  const rows = experiments.data ?? [];

  const groups = EVALUATION_MODES.map((mode) => ({
    mode,
    items: rows.filter((experiment) => experiment.evaluation_mode === mode),
  })).filter((group) => group.items.length > 0);

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Research Observatory"
        title="Research observatory (AEOS-CEB)"
        description="Sealed experimental manifests and reproducible evaluation records across the AEOS Continuous Evaluation Benchmark tracks."
      />

      <section className={styles.integrityBanner} role="note" aria-label="Scientific integrity notice">
        <div className={styles.integrityHeader}>
          <ShieldCheck aria-hidden size={18} />
          <div>
            <h2 className={styles.integrityTitle}>Scientific integrity &amp; reporting separation</h2>
          </div>
        </div>
        <ul className={styles.integrityRules}>
          <li className={styles.integrityRule}>
            <strong>Model Capability Track</strong>
            Requires pinned models under a fixed harness so model comparisons are never confounded by prompt or runtime
            drift.
          </li>
          <li className={styles.integrityRule}>
            <strong>Adaptive Agent Track</strong>
            Measures system-level performance (harness, retrieval, tools, and experience together) — never a pure
            foundation-model ranking.
          </li>
          <li className={styles.integrityRule}>
            <strong>Separated evaluation modes</strong>
            End-to-End Evolution is always reported separately from Controlled Experience Evaluation. Only recorded
            manifest and result data from executed runs are displayed; test fixtures are labelled and never findings.
          </li>
        </ul>
      </section>

      <Panel flush>
        <div className={fieldStyles.toolbar} role="search">
          <SelectField
            className={fieldStyles.fixed}
            label="AEOS-CEB Track"
            value={track}
            onChange={(event) => setTrack(event.target.value as ExperimentTrack | '')}
          >
            <option value="">All tracks</option>
            {TRACKS.map((value) => (
              <option key={value} value={value}>
                {trackMeta[value].label}
              </option>
            ))}
          </SelectField>
          <SelectField
            className={fieldStyles.fixed}
            label="Experiment status"
            value={status}
            onChange={(event) => setStatus(event.target.value as ExperimentStatus | '')}
          >
            <option value="">All statuses</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {statusMeta[value].label}
              </option>
            ))}
          </SelectField>
          {filtered ? (
            <Button
              variant="ghost"
              onClick={() => {
                setTrack('');
                setStatus('');
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>

        {experiments.isPending ? (
          <LoadingState label="Loading research experiments" rows={6} />
        ) : experiments.isError ? (
          <ErrorState
            error={experiments.error}
            resource="Research experiments"
            onRetry={() => void experiments.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<FlaskConical size={20} />}
            title={filtered ? 'No experiments match these filters' : 'No research experiments registered'}
            description={
              filtered
                ? 'Try another AEOS-CEB track or experiment status.'
                : 'Sealed experiment manifests validated against experiment-manifest.v1 appear here once registered.'
            }
          />
        ) : (
          <>
            <p className={styles.resultsNote} aria-live="polite">
              {formatNumber(rows.length)} {rows.length === 1 ? 'experiment' : 'experiments'} registered
            </p>
            <div className={styles.groups}>
              {groups.map((group) => (
                <ModeGroup key={group.mode} mode={group.mode} items={group.items} />
              ))}
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}

function ModeGroup({ mode, items }: { mode: ExperimentMode; items: ResearchExperimentRecord[] }) {
  const headingId = useId();
  const meta = modeMeta[mode];
  return (
    <section aria-labelledby={headingId}>
      <div className={styles.groupHeader}>
        <h2 id={headingId} className={styles.groupTitle}>
          {meta.label}
        </h2>
        <span className={styles.groupCount}>{formatNumber(items.length)}</span>
        <span className={styles.groupMeaning}>{meta.meaning}</span>
      </div>
      <ul role="list" className={styles.cards}>
        {items.map((experiment) => (
          <li key={experiment.id}>
            <ExperimentCard experiment={experiment} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ExperimentCard({ experiment }: { experiment: ResearchExperimentRecord }) {
  const titleId = useId();
  const track = trackMeta[experiment.track];
  const mode = modeMeta[experiment.evaluation_mode];
  const status = statusMeta[experiment.status];
  const title = readStringField(experiment.manifest, 'research_question') ?? experiment.experiment_id;
  const hypotheses = experiment.manifest['hypotheses'];
  const firstHypothesis = Array.isArray(hypotheses) ? (hypotheses[0] as Record<string, unknown> | undefined) : undefined;
  const hypothesis = firstHypothesis ? readStringField(firstHypothesis, 'statement') : null;
  const result = asExperimentResult(experiment.results);
  const unvalidated = !result && Object.keys(experiment.results).length > 0;

  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.cardIds}>
          <KeyText>{experiment.experiment_id}</KeyText>
          <Badge tone={track.tone} title={track.note}>
            {track.label}
          </Badge>
          <Badge tone={mode.tone} title={mode.meaning}>
            {mode.label}
          </Badge>
          <Badge tone={status.tone}>
            {experiment.status === 'locked' ? (
              <span className={styles.lockBadge}>
                <Lock aria-hidden size={11} />
                {status.label}
              </span>
            ) : (
              status.label
            )}
          </Badge>
          <span className={styles.cardVersion}>v{experiment.version}</span>
        </div>
        <h3 id={titleId} className={styles.cardTitle}>
          {title}
        </h3>
        {hypothesis ? <p className={styles.hypothesis}>{hypothesis}</p> : null}
      </header>

      <dl className={styles.meta}>
        <div>
          <dt>Canonical manifest digest</dt>
          <dd>
            <span title={experiment.manifest_digest}>
              <KeyText>{shortDigest(experiment.manifest_digest)}</KeyText>
            </span>
            <CopyButton
              value={experiment.manifest_digest}
              label={`Copy manifest digest for ${experiment.experiment_id}`}
            />
          </dd>
        </div>
        <div>
          <dt>Locked at</dt>
          <dd>{experiment.locked_at ? formatDateTime(experiment.locked_at) : 'Not locked'}</dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>{formatDateTime(experiment.updated_at)}</dd>
        </div>
      </dl>

      <div>
        <h4 className={styles.sectionTitle}>Recorded results</h4>
        {result ? (
          <ExperimentResultView experimentId={experiment.experiment_id} result={result} />
        ) : unvalidated ? (
          <p className={styles.muted}>Results recorded before experiment-result.v1 validation; not shown as findings.</p>
        ) : (
          <p className={styles.muted}>No evaluation results recorded yet.</p>
        )}
      </div>
    </article>
  );
}
