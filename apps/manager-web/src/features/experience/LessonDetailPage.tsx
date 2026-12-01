import { Info, ShieldCheck } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import {
  useExperienceEpisodes,
  useExperienceLesson,
  useExperienceLessons,
  useRegistryGoldenPaths,
  useRegistrySkills,
  useRegistryStandards,
  useResolveLessonContradiction,
  useReviseLesson,
  useRollbackLesson,
  useSession,
  useTransitionLesson,
} from '../../api/queries';
import type {
  ExperienceLessonDetail,
  LessonContradiction,
  LessonCreateRequest,
  LessonReviseRequest,
  LessonStatus,
  RegistryVersion,
} from '../../api/types';
import { Badge } from '../../components/Badge';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { Button } from '../../components/Button';
import { CopyButton } from '../../components/CopyButton';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime, shortHash } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import experienceStyles from './ExperiencePage.module.css';
import {
  canTransition,
  distillationMeta,
  evidenceLevelLabel,
  eventTypeLabel,
  lessonStatusMeta,
  PROMOTION_TYPES,
  registryItemTypeLabel,
  restorableVersions,
  shortDigest,
  shortId,
  versionChangeLabel,
  type DistillationLevel,
  type EvidenceLevel,
  type PromotionLevel,
  type RegistryItemType,
} from './lessonFormat';
import { LessonProblemAlert } from './LessonProblemAlert';
import styles from './LessonDetailPage.module.css';

type RecommendationAction = NonNullable<LessonCreateRequest['recommendation']>['action'];
const RECOMMENDATION_ACTIONS: readonly RecommendationAction[] = ['prefer', 'require', 'avoid', 'forbid'];
const REVISION_LEVELS: readonly DistillationLevel[] = ['L0', 'L1'];
const PROMOTION_LEVELS: readonly PromotionLevel[] = ['L2', 'L3'];
const REGISTRY_TYPES: readonly RegistryItemType[] = ['standard', 'skill', 'golden_path'];

/** Who is acting: the UI offers person-only decisions to people (ADR-0020); the server decides in every case. */
interface Viewer {
  isPerson: boolean;
  principalId: string | null;
}

export function LessonDetailPage() {
  const { lessonId } = useParams();
  const lesson = useExperienceLesson(lessonId);
  const session = useSession();
  useDocumentTitle(lesson.data ? `${lesson.data.key} · Lesson` : 'Lesson');

  if (lesson.isPending) return <LoadingState label="Loading lesson" rows={8} />;
  if (lesson.isError) return <ErrorState error={lesson.error} resource="Lesson" onRetry={() => void lesson.refetch()} />;

  const viewer: Viewer = {
    isPerson: session.data?.principal.kind === 'human',
    principalId: session.data?.principal.id ?? null,
  };
  return <LessonDetailView lesson={lesson.data} viewer={viewer} />;
}

function principalLabel(id: string | null, viewer: Viewer): string {
  if (!id) return 'System';
  return id === viewer.principalId ? 'You' : shortId(id);
}

function LessonDetailView({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  const level = distillationMeta[lesson.distillation_level];
  const status = lessonStatusMeta[lesson.stale ? 'stale' : lesson.status];

  return (
    <>
      <PageHeader
        breadcrumbs={<Breadcrumbs items={[{ label: 'Experience & Learning', to: paths.experience() }, { label: lesson.key }]} />}
        eyebrow="Distilled lesson"
        title={lesson.title}
      >
        <div className={styles.headerBadges}>
          <KeyText>{lesson.key}</KeyText>
          <Badge tone={level.tone}>{level.shortLabel}</Badge>
          <Badge tone={status.tone}>{status.label}</Badge>
          <Badge tone={status.retrievable ? 'success' : 'neutral'} size="sm">
            {status.retrievable ? 'Eligible for retrieval' : 'Not retrievable'}
          </Badge>
          {lesson.open_contradiction_count > 0 ? (
            <Badge tone="danger" size="sm">
              {lesson.open_contradiction_count === 1 ? '1 open contradiction' : `${lesson.open_contradiction_count} open contradictions`}
            </Badge>
          ) : null}
          <span className={styles.version}>
            v{lesson.version} · {shortDigest(lesson.digest)}
          </span>
        </div>
      </PageHeader>

      <div className={experienceStyles.note} role="note">
        <Info aria-hidden size={16} />
        <span>
          <span className={experienceStyles.noteTitle}>Experience is evidence, not instructions (ADR-0012).</span> Only
          people verify, promote, roll back or resolve contradictions, and only from recorded evidence; the control plane
          refuses anything else and its reasons are shown as returned (ADR-0020).
        </span>
      </div>
      {viewer.isPerson ? null : (
        <p className={styles.personOnly} role="status">
          <ShieldCheck aria-hidden size={16} />
          Verification, promotion, rollback and contradiction resolution are offered only to people. This session is not
          signed in as a person.
        </p>
      )}

      <div className={styles.layout}>
        <div className={styles.main}>
          <ContentPanel lesson={lesson} />
          <DecisionsPanel lesson={lesson} viewer={viewer} />
          <RevisePanel lesson={lesson} />
          <ContradictionsPanel lesson={lesson} viewer={viewer} />
          <EvaluationsPanel lesson={lesson} viewer={viewer} />
          <OutcomesPanel lesson={lesson} />
          <VersionsPanel lesson={lesson} viewer={viewer} />
          <EventsPanel lesson={lesson} viewer={viewer} />
        </div>
        <aside className={styles.side} aria-label="Lesson facts">
          <FactsPanel lesson={lesson} viewer={viewer} />
        </aside>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Content and facts
// ---------------------------------------------------------------------------

function ContentPanel({ lesson }: { lesson: ExperienceLessonDetail }) {
  const applicability = Object.entries(lesson.applicability);
  return (
    <Panel title={`Content (version ${lesson.version})`} description="The current immutable version, pinned by its digest.">
      <div className={styles.stack}>
        <div>
          <h3 className={experienceStyles.sectionTitle}>Mechanism</h3>
          <p className={experienceStyles.mechanism}>{lesson.mechanism}</p>
        </div>
        <div>
          <h3 className={experienceStyles.sectionTitle}>Recommendation (data, not an instruction)</h3>
          <p>
            {lesson.recommendation
              ? `${lesson.recommendation.action} · ${lesson.recommendation.subject}`
              : 'None yet — a structured recommendation is required before verification.'}
          </p>
        </div>
        <div>
          <h3 className={experienceStyles.sectionTitle}>Limitations</h3>
          {lesson.limitations.length > 0 ? (
            <ul className={experienceStyles.bullets}>
              {lesson.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className={experienceStyles.muted}>None recorded.</p>
          )}
        </div>
        {applicability.length > 0 ? (
          <div>
            <h3 className={experienceStyles.sectionTitle}>Applicability</h3>
            <dl className={experienceStyles.meta}>
              {applicability.map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
        <div>
          <h3 className={experienceStyles.sectionTitle}>Source episodes</h3>
          {lesson.source_episode_ids.length > 0 ? (
            <ul className={styles.idList} aria-label="Source episodes">
              {lesson.source_episode_ids.map((id) => (
                <li key={id}>
                  <span title={id}>
                    <KeyText>{shortHash(id, 18)}</KeyText>
                  </span>
                  <CopyButton value={id} label={`Copy source episode id ${id}`} />
                </li>
              ))}
            </ul>
          ) : (
            <p className={experienceStyles.muted}>No source episode recorded.</p>
          )}
        </div>
      </div>
    </Panel>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function FactsPanel({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  return (
    <Panel title="Facts">
      <dl className={styles.facts}>
        <Fact label="Status">{lessonStatusMeta[lesson.status].label}</Fact>
        <Fact label="Distillation level">{distillationMeta[lesson.distillation_level].label}</Fact>
        <Fact label="Evidence level">{evidenceLevelLabel[lesson.evidence_level]}</Fact>
        <Fact label="Data origin">{lesson.data_origin}</Fact>
        <Fact label="Current version">v{lesson.version}</Fact>
        <Fact label="Digest">
          <span className={styles.digest}>
            <span title={lesson.digest}>
              <KeyText>{shortDigest(lesson.digest)}</KeyText>
            </span>
            <CopyButton value={lesson.digest} label={`Copy digest of ${lesson.key} v${lesson.version}`} />
          </span>
        </Fact>
        <Fact label="Author">{principalLabel(lesson.author_principal_id, viewer)}</Fact>
        <Fact label="Verified by">
          {lesson.verified_by_principal_id
            ? `${principalLabel(lesson.verified_by_principal_id, viewer)} · ${formatDateTime(lesson.verified_at)}`
            : 'Not verified'}
        </Fact>
        <Fact label="Review by">
          {lesson.review_by
            ? `${formatDateTime(lesson.review_by)}${lesson.stale ? ' · stale: not supplied to agents until re-verified' : ''}`
            : lesson.stale
              ? 'No review date · stale: not supplied to agents until re-verified'
              : 'Not set'}
        </Fact>
        <Fact label="Standards Registry version">
          {lesson.registry_ref ? (
            <KeyText>{`${lesson.registry_ref.item_type} ${lesson.registry_ref.key}@${lesson.registry_ref.version}`}</KeyText>
          ) : (
            'None'
          )}
        </Fact>
        <Fact label="Created">{formatDateTime(lesson.created_at)}</Fact>
        <Fact label="Updated">{formatDateTime(lesson.updated_at)}</Fact>
      </dl>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Decisions: evaluate, verify, promote, status changes, roll back
// ---------------------------------------------------------------------------

function DecisionsPanel({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  const from = lesson.status;
  const canEvaluate = canTransition(from, 'evaluated');
  const canVerify = canTransition(from, 'verified') && viewer.isPerson;
  const canPromote = canTransition(from, 'promoted') && viewer.isPerson;
  const canRollBack = viewer.isPerson && lesson.status !== 'retired' && lesson.version > 1;
  const statusChanges = (['monitored', 'rejected', 'deprecated', 'retired'] as const).filter((to) => canTransition(from, to));

  return (
    <Panel
      title="Lifecycle decisions"
      description="candidate → evaluated → verified → promoted → monitored → deprecated | retired (or rejected). Each action calls the control plane, which checks the evidence."
    >
      <div className={styles.stack}>
        {canEvaluate ? <HeldOutEvaluationForm lesson={lesson} /> : null}
        {canVerify ? <VerifyForm lesson={lesson} /> : null}
        {canPromote ? <PromoteForm lesson={lesson} /> : null}
        {statusChanges.length > 0 ? <StatusChangeForm lesson={lesson} targets={statusChanges} /> : null}
        {canRollBack ? <RollbackForm lesson={lesson} /> : null}
        {lesson.status === 'retired' ? (
          <p className={experienceStyles.muted}>Retired — preserved with its full history; no further changes.</p>
        ) : null}
      </div>
    </Panel>
  );
}

function HeldOutEvaluationForm({ lesson }: { lesson: ExperienceLessonDetail }) {
  const legendId = useId();
  const episodes = useExperienceEpisodes({ data_origin: lesson.data_origin });
  const transition = useTransitionLesson();
  const [selected, setSelected] = useState<string[]>([]);

  const all = episodes.data ?? [];
  const sources = new Set(lesson.source_episode_ids);
  const sourceWorkOrders = new Set(all.filter((episode) => sources.has(episode.id)).flatMap((episode) => (episode.work_order_id ? [episode.work_order_id] : [])));
  const candidates = all.filter(
    (episode) => !sources.has(episode.id) && !(episode.work_order_id && sourceWorkOrders.has(episode.work_order_id)),
  );
  const hidden = all.length - candidates.length;

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => (checked ? [...current, id] : current.filter((item) => item !== id)));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    transition.mutate(
      { id: lesson.id, to_status: 'evaluated', held_out_episode_ids: selected },
      { onSuccess: () => setSelected([]) },
    );
  };

  return (
    <form className={styles.subform} aria-label="Held-out evaluation" onSubmit={submit}>
      <fieldset className={styles.fieldset} aria-describedby={legendId}>
        <legend className={styles.legend}>Held-out evaluation</legend>
        <p id={legendId} className={styles.hint}>
          Choose recorded {lesson.data_origin} episodes from Work Orders other than the lesson&apos;s sources. A case passes
          when an independent reviewer accepted it with every criterion passed and no regression; the evaluation passes at
          4 of 5 cases or better. Failed evaluations are kept as negative results.
        </p>
        {episodes.isPending ? (
          <p className={experienceStyles.muted}>Loading recorded episodes…</p>
        ) : episodes.isError ? (
          <LessonProblemAlert error={episodes.error} label="Recorded episodes could not be loaded" />
        ) : candidates.length === 0 ? (
          <p className={experienceStyles.muted}>No recorded episodes from other Work Orders are available yet.</p>
        ) : (
          <div className={styles.checkList}>
            {candidates.map((episode) => (
              <label key={episode.id} className={fieldStyles.checkbox}>
                <input
                  type="checkbox"
                  checked={selected.includes(episode.id)}
                  onChange={(event) => toggle(episode.id, event.target.checked)}
                />
                <span>
                  Episode <KeyText>{shortHash(episode.episode_id, 12)}</KeyText> · {episode.outcome_status.replace('_', ' ')} ·
                  recorded {formatDateTime(episode.recorded_at)}
                </span>
              </label>
            ))}
          </div>
        )}
        {hidden > 0 ? (
          <p className={styles.hint}>
            {hidden === 1 ? '1 episode is' : `${hidden} episodes are`} not offered: sources of this lesson or from a source Work
            Order.
          </p>
        ) : null}
      </fieldset>
      {transition.isError ? <LessonProblemAlert error={transition.error} label="Held-out evaluation refused" /> : null}
      <div className={styles.actions}>
        <Button type="submit" size="sm" variant="primary" disabled={selected.length === 0 || transition.isPending}>
          Record held-out evaluation
        </Button>
      </div>
    </form>
  );
}

function VerifyForm({ lesson }: { lesson: ExperienceLessonDetail }) {
  const transition = useTransitionLesson();
  const latest = lesson.evaluation;
  return (
    <form
      className={styles.subform}
      aria-label="Verification"
      onSubmit={(event) => {
        event.preventDefault();
        transition.mutate({ id: lesson.id, to_status: 'verified' });
      }}
    >
      <h3 className={styles.legend}>Verification</h3>
      <p className={styles.hint}>
        {latest
          ? `Latest held-out evaluation of v${latest.lesson_version}: ${latest.passed ? 'passed' : 'failed'} (${latest.passed_case_count} of ${latest.case_count} cases, ${latest.regression_count} regressions).`
          : 'No held-out evaluation is recorded yet.'}{' '}
        You cannot verify a lesson you wrote or whose evidence you took part in.
      </p>
      {transition.isError ? <LessonProblemAlert error={transition.error} label="Verification refused" /> : null}
      <div className={styles.actions}>
        <Button type="submit" size="sm" variant="primary" disabled={transition.isPending}>
          Verify
        </Button>
      </div>
    </form>
  );
}

function PromoteForm({ lesson }: { lesson: ExperienceLessonDetail }) {
  const ids = { item: useId(), version: useId(), reason: useId() };
  const standards = useRegistryStandards();
  const skills = useRegistrySkills();
  const goldenPaths = useRegistryGoldenPaths();
  const transition = useTransitionLesson();
  const [itemType, setItemType] = useState<RegistryItemType>('skill');
  const [itemKey, setItemKey] = useState('');
  const [version, setVersion] = useState('');
  const [targetLevel, setTargetLevel] = useState<PromotionLevel>(lesson.distillation_level === 'L0' || lesson.distillation_level === 'L1' ? 'L2' : 'L3');
  const [reason, setReason] = useState('');

  const sources = { standard: standards, skill: skills, golden_path: goldenPaths };
  const query = sources[itemType];
  const items: Array<{ key: string; retired: boolean; versions: RegistryVersion[] }> = query.data ?? [];
  const available = items.filter((item) => !item.retired && item.versions.length > 0);
  const item = available.find((candidate) => candidate.key === itemKey);
  const chosen = item?.versions.find((candidate) => candidate.version === version);
  const levels = PROMOTION_LEVELS.filter((level) => PROMOTION_TYPES[level].includes(itemType));

  const changeType = (next: RegistryItemType) => {
    setItemType(next);
    setItemKey('');
    setVersion('');
    if (!PROMOTION_TYPES[targetLevel].includes(next)) setTargetLevel(PROMOTION_LEVELS.find((level) => PROMOTION_TYPES[level].includes(next)) ?? 'L2');
  };
  const changeItem = (key: string) => {
    setItemKey(key);
    setVersion(available.find((candidate) => candidate.key === key)?.versions[0]?.version ?? '');
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!item || !chosen) return;
    transition.mutate({
      id: lesson.id,
      to_status: 'promoted',
      registry_ref: { item_type: itemType, key: item.key, version: chosen.version, digest: chosen.digest },
      target_level: targetLevel,
      reason: reason.trim() || undefined,
    });
  };

  return (
    <form className={styles.subform} aria-label="Promotion" onSubmit={submit}>
      <h3 className={styles.legend}>Promote through a released registry version</h3>
      <p className={styles.hint}>
        L2 is carried by a standard or skill, L3 by a skill or golden path. Only released, non-retired versions of the
        Standards registry are offered; the digest is the registry&apos;s own.
      </p>
      <div className={experienceStyles.formGrid}>
        <SelectField label="Registry item type" value={itemType} onChange={(event) => changeType(event.target.value as RegistryItemType)}>
          {REGISTRY_TYPES.map((type) => (
            <option key={type} value={type}>
              {registryItemTypeLabel[type]}
            </option>
          ))}
        </SelectField>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.item} className={fieldStyles.label}>
            Registry item
          </label>
          <select id={ids.item} className={fieldStyles.select} value={itemKey} onChange={(event) => changeItem(event.target.value)}>
            <option value="">{query.isPending ? 'Loading registry…' : available.length === 0 ? 'No released items' : 'Choose an item'}</option>
            {available.map((candidate) => (
              <option key={candidate.key} value={candidate.key}>
                {candidate.key}
              </option>
            ))}
          </select>
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.version} className={fieldStyles.label}>
            Released version
          </label>
          <select
            id={ids.version}
            className={fieldStyles.select}
            value={version}
            disabled={!item}
            onChange={(event) => setVersion(event.target.value)}
          >
            <option value="">{item ? 'Choose a version' : 'Choose an item first'}</option>
            {(item?.versions ?? []).map((candidate) => (
              <option key={candidate.version} value={candidate.version}>
                {candidate.version} · released {formatDateTime(candidate.released_at)}
              </option>
            ))}
          </select>
        </div>
        <SelectField label="Target level" value={targetLevel} onChange={(event) => setTargetLevel(event.target.value as PromotionLevel)}>
          {levels.map((level) => (
            <option key={level} value={level}>
              {distillationMeta[level].label}
            </option>
          ))}
        </SelectField>
      </div>
      {query.isError ? <LessonProblemAlert error={query.error} label="Registry could not be loaded" /> : null}
      <p className={styles.hint} aria-live="polite">
        {chosen ? (
          <>
            Version digest <KeyText>{shortDigest(chosen.digest)}</KeyText>
          </>
        ) : (
          'No registry version chosen.'
        )}
      </p>
      <div className={fieldStyles.field}>
        <label htmlFor={ids.reason} className={fieldStyles.label}>
          Promotion reason (optional)
        </label>
        <input id={ids.reason} className={fieldStyles.input} value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
      {transition.isError ? <LessonProblemAlert error={transition.error} label="Promotion refused" /> : null}
      <div className={styles.actions}>
        <Button type="submit" size="sm" variant="primary" disabled={!chosen || transition.isPending}>
          Promote to {targetLevel}
        </Button>
      </div>
    </form>
  );
}

const statusActionLabel: Record<'monitored' | 'rejected' | 'deprecated' | 'retired', string> = {
  monitored: 'Start monitoring',
  rejected: 'Reject',
  deprecated: 'Deprecate',
  retired: 'Retire',
};

function StatusChangeForm({ lesson, targets }: { lesson: ExperienceLessonDetail; targets: ReadonlyArray<keyof typeof statusActionLabel> }) {
  const reasonId = useId();
  const transition = useTransitionLesson();
  const [reason, setReason] = useState('');
  const change = (to: LessonStatus) =>
    transition.mutate({ id: lesson.id, to_status: to, reason: reason.trim() || undefined }, { onSuccess: () => setReason('') });

  return (
    <form className={styles.subform} aria-label="Status changes" onSubmit={(event) => event.preventDefault()}>
      <h3 className={styles.legend}>Status changes</h3>
      <div className={fieldStyles.field}>
        <label htmlFor={reasonId} className={fieldStyles.label}>
          Reason (recorded with the change)
        </label>
        <input id={reasonId} className={fieldStyles.input} value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
      {transition.isError ? <LessonProblemAlert error={transition.error} label="Status change refused" /> : null}
      <div className={styles.actions}>
        {targets.map((to) => (
          <Button key={to} size="sm" variant={to === 'monitored' ? 'secondary' : 'ghost'} disabled={transition.isPending} onClick={() => change(to)}>
            {statusActionLabel[to]}
          </Button>
        ))}
      </div>
    </form>
  );
}

function RollbackForm({ lesson }: { lesson: ExperienceLessonDetail }) {
  const ids = { version: useId(), reason: useId() };
  const rollback = useRollbackLesson();
  const restorable = restorableVersions(lesson);
  const [target, setTarget] = useState<number | null>(restorable[0]?.version ?? null);
  const [reason, setReason] = useState('');

  return (
    <form
      className={styles.subform}
      aria-label="Rollback"
      onSubmit={(event) => {
        event.preventDefault();
        if (target === null) return;
        rollback.mutate({ id: lesson.id, to_version: target, reason: reason.trim() }, { onSuccess: () => setReason('') });
      }}
    >
      <h3 className={styles.legend}>Roll back</h3>
      {restorable.length === 0 ? (
        <p className={experienceStyles.muted}>No earlier version was verified or promoted, so there is nothing to restore.</p>
      ) : (
        <>
          <p className={styles.hint}>
            Restores an earlier verified or promoted version as a new version; history is never rewritten.
          </p>
          <div className={experienceStyles.formGrid}>
            <div className={fieldStyles.field}>
              <label htmlFor={ids.version} className={fieldStyles.label}>
                Version to restore
              </label>
              <select
                id={ids.version}
                className={fieldStyles.select}
                value={target ?? ''}
                onChange={(event) => setTarget(Number(event.target.value))}
              >
                {restorable.map((version) => (
                  <option key={version.version} value={version.version}>
                    v{version.version} · {distillationMeta[version.distillation_level].shortLabel} ·{' '}
                    {version.registry_item_version_id ? 'promoted via registry' : 'verified'}
                  </option>
                ))}
              </select>
            </div>
            <div className={fieldStyles.field}>
              <label htmlFor={ids.reason} className={fieldStyles.label}>
                Rollback reason
              </label>
              <input id={ids.reason} className={fieldStyles.input} required value={reason} onChange={(event) => setReason(event.target.value)} />
            </div>
          </div>
          {rollback.isError ? <LessonProblemAlert error={rollback.error} label="Rollback refused" /> : null}
          {rollback.isSuccess ? (
            <p className={styles.success} role="status">
              Restored as version {rollback.data.version}.
            </p>
          ) : null}
          <div className={styles.actions}>
            <Button type="submit" size="sm" variant="secondary" disabled={target === null || !reason.trim() || rollback.isPending}>
              Roll back to v{target}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Revise (L0/L1 content versions)
// ---------------------------------------------------------------------------

function RevisePanel({ lesson }: { lesson: ExperienceLessonDetail }) {
  if (lesson.status === 'retired') return null;
  if (lesson.distillation_level === 'L2' || lesson.distillation_level === 'L3') {
    return (
      <Panel title="Revise">
        <p className={experienceStyles.muted}>
          {lesson.distillation_level} content changes only through a released registry version (promote) or a rollback.
        </p>
      </Panel>
    );
  }
  // Remount per version so the form starts from the content it revises.
  return <ReviseForm key={lesson.version} lesson={lesson} />;
}

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function ReviseForm({ lesson }: { lesson: ExperienceLessonDetail }) {
  const ids = { title: useId(), mechanism: useId(), subject: useId(), limitations: useId(), reason: useId() };
  const revise = useReviseLesson();
  const [title, setTitle] = useState(lesson.title);
  const [mechanism, setMechanism] = useState(lesson.mechanism);
  const [evidenceLevel, setEvidenceLevel] = useState<EvidenceLevel>(lesson.evidence_level);
  const [level, setLevel] = useState<DistillationLevel>(lesson.distillation_level);
  const [action, setAction] = useState<RecommendationAction | ''>(lesson.recommendation?.action ?? '');
  const [subject, setSubject] = useState(lesson.recommendation?.subject ?? '');
  const [limitations, setLimitations] = useState(lesson.limitations.join('\n'));
  const [reason, setReason] = useState('');
  const [unchanged, setUnchanged] = useState(false);
  const levels = REVISION_LEVELS.filter((candidate) => REVISION_LEVELS.indexOf(candidate) >= REVISION_LEVELS.indexOf(lesson.distillation_level));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body: LessonReviseRequest = {};
    if (title.trim() !== lesson.title) body.title = title.trim();
    if (mechanism.trim() !== lesson.mechanism) body.mechanism = mechanism.trim();
    if (evidenceLevel !== lesson.evidence_level) body.evidence_level = evidenceLevel;
    if (level !== lesson.distillation_level && (level === 'L0' || level === 'L1')) body.distillation_level = level;
    if (action && subject.trim() && (action !== lesson.recommendation?.action || subject.trim() !== lesson.recommendation?.subject)) {
      body.recommendation = { action, subject: subject.trim() };
    }
    const nextLimitations = limitations
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
    if (!sameList(nextLimitations, lesson.limitations)) body.limitations = nextLimitations;
    if (Object.keys(body).length === 0) {
      setUnchanged(true);
      return;
    }
    setUnchanged(false);
    revise.mutate({ id: lesson.id, ...body, reason: reason.trim() || null });
  };

  return (
    <Panel
      title="Revise"
      description="Appends a new L0/L1 content version with its own digest and returns the lesson to candidate: an evaluation of earlier content never verifies new content."
    >
      <form className={styles.subform} aria-label="Revision" onSubmit={submit}>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.title} className={fieldStyles.label}>
            Revised title
          </label>
          <input id={ids.title} className={fieldStyles.input} value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.mechanism} className={fieldStyles.label}>
            Revised mechanism
          </label>
          <textarea id={ids.mechanism} className={experienceStyles.textarea} value={mechanism} onChange={(event) => setMechanism(event.target.value)} />
        </div>
        <div className={experienceStyles.formGrid}>
          <SelectField label="Revised evidence level" value={evidenceLevel} onChange={(event) => setEvidenceLevel(event.target.value as EvidenceLevel)}>
            <option value="hypothesis">Hypothesis</option>
            <option value="supported">Supported</option>
          </SelectField>
          <SelectField label="Revised distillation level" value={level} onChange={(event) => setLevel(event.target.value as DistillationLevel)}>
            {levels.map((candidate) => (
              <option key={candidate} value={candidate}>
                {distillationMeta[candidate].label}
              </option>
            ))}
          </SelectField>
          <SelectField label="Revised recommendation" value={action} onChange={(event) => setAction(event.target.value as RecommendationAction | '')}>
            <option value="">None (required before verification)</option>
            {RECOMMENDATION_ACTIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </SelectField>
          <div className={fieldStyles.field}>
            <label htmlFor={ids.subject} className={fieldStyles.label}>
              Revised recommendation subject
            </label>
            <input id={ids.subject} className={fieldStyles.input} value={subject} onChange={(event) => setSubject(event.target.value)} />
          </div>
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.limitations} className={fieldStyles.label}>
            Revised limitations (one per line)
          </label>
          <textarea id={ids.limitations} className={experienceStyles.textarea} value={limitations} onChange={(event) => setLimitations(event.target.value)} />
        </div>
        <div className={fieldStyles.field}>
          <label htmlFor={ids.reason} className={fieldStyles.label}>
            Revision reason (optional)
          </label>
          <input id={ids.reason} className={fieldStyles.input} value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
        {unchanged ? (
          <p className={styles.hint} role="status">
            Change at least one field to append a revision.
          </p>
        ) : null}
        {revise.isError ? <LessonProblemAlert error={revise.error} label="Revision refused" /> : null}
        <div className={styles.actions}>
          <Button type="submit" size="sm" variant="primary" disabled={revise.isPending}>
            Append revision
          </Button>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Contradictions
// ---------------------------------------------------------------------------

const resolutionLabel: Record<NonNullable<LessonContradiction['resolution']>, string> = {
  not_conflicting: 'A person found no conflict',
  superseded_by_revision: 'Superseded by a revision',
  counterpart_inactive: 'Counterpart no longer active',
};

function ContradictionsPanel({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  const lessons = useExperienceLessons();
  const byId = new Map((lessons.data ?? []).map((item) => [item.id, item]));
  const counterpartLabel = (id: string) => byId.get(id)?.key ?? shortId(id);

  return (
    <Panel
      title="Contradictions"
      description="An open contradiction with an active lesson blocks verification and promotion of both until a person resolves it, the lesson is revised, or the counterpart becomes inactive."
    >
      {lesson.contradictions.length === 0 ? (
        <p className={experienceStyles.muted}>No contradictions detected.</p>
      ) : (
        <ul role="list" className={styles.list}>
          {lesson.contradictions.map((contradiction) => {
            const counterpartId = contradiction.lesson_id === lesson.id ? contradiction.conflicting_lesson_id : contradiction.lesson_id;
            const label = counterpartLabel(counterpartId);
            return (
              <li key={contradiction.id} className={styles.listItem} aria-label={`Contradiction with ${label}`}>
                <div className={styles.listHeader}>
                  <span>
                    Conflicts with <Link to={paths.lesson(counterpartId)}>{label}</Link> (v{contradiction.lesson_version} of the
                    flagged lesson)
                  </span>
                  <Badge tone={contradiction.status === 'open' ? 'danger' : 'neutral'} size="sm">
                    {contradiction.status === 'open' ? 'Open' : 'Resolved'}
                  </Badge>
                </div>
                <p className={styles.hint}>
                  Detected {formatDateTime(contradiction.detected_at)}
                  {contradiction.resolved_at
                    ? ` · resolved ${formatDateTime(contradiction.resolved_at)} by ${principalLabel(contradiction.resolved_by_principal_id, viewer)}`
                    : ''}
                  {contradiction.resolution ? ` · ${resolutionLabel[contradiction.resolution]}` : ''}
                </p>
                {contradiction.note ? <p>Note: {contradiction.note}</p> : null}
                {contradiction.status === 'open' && viewer.isPerson ? (
                  <ResolveContradictionForm lessonId={lesson.id} contradiction={contradiction} counterpart={label} />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function ResolveContradictionForm({ lessonId, contradiction, counterpart }: { lessonId: string; contradiction: LessonContradiction; counterpart: string }) {
  const noteId = useId();
  const resolve = useResolveLessonContradiction();
  const [note, setNote] = useState('');
  return (
    <form
      className={styles.subform}
      aria-label={`Resolve contradiction with ${counterpart}`}
      onSubmit={(event) => {
        event.preventDefault();
        resolve.mutate({ id: lessonId, contradictionId: contradiction.id, note: note.trim() });
      }}
    >
      <div className={fieldStyles.field}>
        <label htmlFor={noteId} className={fieldStyles.label}>
          Why these lessons do not conflict
        </label>
        <textarea id={noteId} className={experienceStyles.textarea} required value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {resolve.isError ? <LessonProblemAlert error={resolve.error} label="Contradiction resolution refused" /> : null}
      <div className={styles.actions}>
        <Button type="submit" size="sm" variant="secondary" disabled={!note.trim() || resolve.isPending}>
          Resolve as not conflicting
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Evaluations, outcomes, versions, events
// ---------------------------------------------------------------------------

function EvaluationsPanel({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  const evaluations = [...lesson.evaluations].reverse();
  return (
    <Panel title="Held-out evaluations" description="Every evaluation is kept, including failed ones, with its cases and learning cost.">
      {evaluations.length === 0 ? (
        <p className={experienceStyles.muted}>No held-out evaluation recorded.</p>
      ) : (
        <div className={styles.stack}>
          {evaluations.map((evaluation) => (
            <article key={evaluation.id} className={styles.evaluation} aria-label={`Evaluation of v${evaluation.lesson_version} on ${formatDateTime(evaluation.evaluated_at)}`}>
              <div className={styles.listHeader}>
                <h3 className={styles.legend}>
                  Evaluation of v{evaluation.lesson_version} · {formatDateTime(evaluation.evaluated_at)}
                </h3>
                <Badge tone={evaluation.passed ? 'success' : 'danger'} size="sm">
                  {evaluation.passed ? 'Passed' : 'Failed'}
                </Badge>
              </div>
              <dl className={experienceStyles.meta}>
                <Fact label="Cases passed">
                  {evaluation.passed_case_count} of {evaluation.case_count}
                </Fact>
                <Fact label="Regressions">{evaluation.regression_count}</Fact>
                <Fact label="Cases that applied this version">{evaluation.applied_case_count}</Fact>
                <Fact label="Evaluator">{principalLabel(evaluation.evaluator_principal_id, viewer)}</Fact>
                <Fact label="Report digest">
                  <span className={styles.digest}>
                    <KeyText>{shortDigest(evaluation.digest)}</KeyText>
                    <CopyButton value={evaluation.digest} label={`Copy report digest of evaluation ${evaluation.id}`} />
                  </span>
                </Fact>
                {evaluation.outcome_problems.length > 0 ? <Fact label="Outcome problems">{evaluation.outcome_problems.join(', ')}</Fact> : null}
              </dl>
              <div className={tableStyles.wrap}>
                <table className={tableStyles.table} aria-label={`Cases of evaluation of v${evaluation.lesson_version}`}>
                  <thead>
                    <tr>
                      <th scope="col">Episode</th>
                      <th scope="col">Work Order</th>
                      <th scope="col">Result</th>
                      <th scope="col">Failure codes</th>
                      <th scope="col">Regressions</th>
                      <th scope="col">Lesson applied</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evaluation.cases.map((kase) => (
                      <tr key={kase.episode_id}>
                        <td title={kase.episode_id}>
                          <KeyText>{shortId(kase.episode_id)}</KeyText>
                        </td>
                        <td title={kase.work_order_id}>
                          <KeyText>{shortId(kase.work_order_id)}</KeyText>
                        </td>
                        <td>
                          <Badge tone={kase.result === 'pass' ? 'success' : 'danger'} size="sm">
                            {kase.result === 'pass' ? 'Pass' : 'Fail'}
                          </Badge>
                        </td>
                        <td>{kase.failure_codes.length > 0 ? kase.failure_codes.join(', ') : '—'}</td>
                        <td className={tableStyles.numeric}>{kase.regression_count}</td>
                        <td>{kase.lesson_applied ? 'Yes' : 'No'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {evaluation.learning_cost.length === 0 ? (
                <p className={styles.hint}>No learning cost recorded for this evaluation.</p>
              ) : (
                <div className={tableStyles.wrap}>
                  <table className={tableStyles.table} aria-label={`Learning cost of evaluation of v${evaluation.lesson_version}`}>
                    <thead>
                      <tr>
                        <th scope="col">Kind</th>
                        <th scope="col">Unit</th>
                        <th scope="col">Measurement</th>
                        <th scope="col">Amount</th>
                        <th scope="col">Entries</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evaluation.learning_cost.map((total) => (
                        <tr key={`${total.kind}-${total.unit}-${total.measurement}`}>
                          <td>{total.kind}</td>
                          <td>{total.unit}</td>
                          <td>{total.measurement}</td>
                          <td className={tableStyles.numeric}>{total.amount ?? 'Unknown (not reported)'}</td>
                          <td className={tableStyles.numeric}>{total.entries}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </Panel>
  );
}

function OutcomesPanel({ lesson }: { lesson: ExperienceLessonDetail }) {
  const outcomes = [...lesson.outcomes].reverse();
  return (
    <Panel
      title="Outcomes"
      description="Completed runs that pinned this lesson, read from their recorded episodes. Two consecutive regressions, or more than 1 in 4 over at least 3 outcomes, deprecate it."
      flush
    >
      {outcomes.length === 0 ? (
        <EmptyState title="No outcomes recorded" description="Outcomes appear once a completed run that pinned this lesson is captured in an episode." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={tableStyles.table} aria-label="Outcomes">
            <thead>
              <tr>
                <th scope="col">Observed</th>
                <th scope="col">Pinned version</th>
                <th scope="col">Run</th>
                <th scope="col">Episode</th>
                <th scope="col">Regressed</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {outcomes.map((outcome) => (
                <tr key={outcome.id}>
                  <td className={tableStyles.nowrap}>{formatDateTime(outcome.observed_at)}</td>
                  <td>v{outcome.pinned_version}</td>
                  <td title={outcome.agent_run_id}>
                    <KeyText>{shortId(outcome.agent_run_id)}</KeyText>
                  </td>
                  <td title={outcome.episode_id}>
                    <KeyText>{shortId(outcome.episode_id)}</KeyText>
                  </td>
                  <td>{outcome.regressed ? `Yes (${outcome.regression_count})` : 'No'}</td>
                  <td>{outcome.action === 'deprecated' ? 'Deprecated the lesson' : 'None'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function VersionsPanel({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  const versions = [...lesson.versions].sort((a, b) => b.version - a.version);
  return (
    <Panel title="Version history" description="Immutable content versions; status changes never change a version." flush>
      <div className={tableStyles.wrap}>
        <table className={tableStyles.table} aria-label="Version history">
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Level</th>
              <th scope="col">Change</th>
              <th scope="col">Digest</th>
              <th scope="col">Created by</th>
              <th scope="col">Created</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((version) => (
              <tr key={version.version}>
                <td>
                  v{version.version}{' '}
                  {version.version === lesson.version ? (
                    <Badge tone="accent" size="sm">
                      Current
                    </Badge>
                  ) : null}
                </td>
                <td>{distillationMeta[version.distillation_level].shortLabel}</td>
                <td>
                  {versionChangeLabel[version.change_kind]}
                  {version.rolled_back_to_version !== null ? ` to v${version.rolled_back_to_version}` : ''}
                </td>
                <td>
                  <span className={styles.digest}>
                    <span title={version.digest}>
                      <KeyText>{shortDigest(version.digest)}</KeyText>
                    </span>
                    <CopyButton value={version.digest} label={`Copy digest of v${version.version}`} />
                  </span>
                  <details className={styles.document}>
                    <summary>Document v{version.version}</summary>
                    <pre>{JSON.stringify(version.document, null, 2)}</pre>
                  </details>
                </td>
                <td>{principalLabel(version.created_by_principal_id, viewer)}</td>
                <td className={tableStyles.nowrap}>{formatDateTime(version.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function EventsPanel({ lesson, viewer }: { lesson: ExperienceLessonDetail; viewer: Viewer }) {
  const events = [...lesson.events].reverse();
  return (
    <Panel title="Lifecycle events" description="Append-only record of every change, with who made it." flush>
      <div className={tableStyles.wrap}>
        <table className={tableStyles.table} aria-label="Lifecycle events">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Event</th>
              <th scope="col">Status</th>
              <th scope="col">Version</th>
              <th scope="col">By</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td className={tableStyles.nowrap}>{formatDateTime(event.occurred_at)}</td>
                <td>{eventTypeLabel[event.event_type]}</td>
                <td>
                  {event.from_status || event.to_status
                    ? `${event.from_status ? lessonStatusMeta[event.from_status].label : '—'} → ${event.to_status ? lessonStatusMeta[event.to_status].label : '—'}`
                    : '—'}
                </td>
                <td>v{event.lesson_version}</td>
                <td>
                  {event.actor_type} · {principalLabel(event.actor_principal_id, viewer)}
                </td>
                <td>{event.reason ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
