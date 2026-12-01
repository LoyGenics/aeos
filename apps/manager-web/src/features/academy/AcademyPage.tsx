import { CircleAlert, ExternalLink, GraduationCap, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAcademyBrief, useAcademyBriefs, useBuildBriefs, useStudyQueues } from '../../api/academy';
import { useCompanies, useSession } from '../../api/queries';
import type { AcademyBrief, AcademyBriefKind, AcademyStudyItem, AcademyStudyQueue, AcademyStudyQueueMeta } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Button } from '../../components/Button';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatDate, formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useSearchParamSetter } from '../../lib/useSearchParamState';
import fieldStyles from '../../components/Field.module.css';
import { formatProblemError } from '../work/workFormat';
import styles from './AcademyPage.module.css';
import { PracticeAssignments } from './PracticeAssignments';

const KIND_LABEL: Record<AcademyBriefKind, string> = {
  security_advisory: 'Security advisory',
  major_upgrade: 'Major upgrade',
  deprecation: 'Deprecation',
  unmaintained: 'Unmaintained',
  verified_lesson: 'Verified lesson',
};

const KIND_TONE: Record<AcademyBriefKind, BadgeTone> = {
  security_advisory: 'danger',
  major_upgrade: 'accent',
  deprecation: 'warning',
  unmaintained: 'warning',
  verified_lesson: 'success',
};

const REASON_LABEL: Record<AcademyStudyItem['reasons'][number]['kind'], string> = {
  capability_gap: 'Capability gap',
  radar_change: 'Recent change',
  role_target: 'Role target',
};

/**
 * AI Academy (ADR-0028): learning briefs built deterministically from radar
 * findings, recorded advisories and lessons at status verified or above, and a
 * study queue per agent role. Briefs are study material (data only), never
 * instructions; agents receive experience only through verified lessons.
 */
export function AcademyPage() {
  useDocumentTitle('AI Academy');
  const [searchParams] = useSearchParams();
  const setParams = useSearchParamSetter();
  const companyFilter = searchParams.get('company') ?? '';
  const kindFilter = (searchParams.get('kind') ?? '') as AcademyBriefKind | '';
  const includeRetired = searchParams.get('include_retired') === 'true';
  const companies = useCompanies();
  const session = useSession().data;
  const briefs = useAcademyBriefs({
    company: companyFilter || undefined, kind: kindFilter || undefined, include_retired: includeRetired || undefined,
  });
  const queues = useStudyQueues({ company: companyFilter || undefined });

  return (
    <>
      <PageHeader
        eyebrow="Governance & Insight"
        title="AI Academy"
        description="Learning briefs built from verified inputs only: Technology Radar findings, recorded security advisories and lessons that passed independent evaluation. Each brief names its sources; briefs are study material, never instructions, and each topic has one current brief."
      />
      <div className={styles.page}>
        <div className={styles.filterBar}>
          <SelectField
            label="Company"
            className={styles.filterField}
            value={companyFilter}
            onChange={(e) => setParams({ company: e.target.value || null })}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((company) => (
              <option key={company.key} value={company.key}>
                {company.name}
              </option>
            ))}
          </SelectField>
          <SelectField label="Kind" className={styles.filterField} value={kindFilter} onChange={(e) => setParams({ kind: e.target.value || null })}>
            <option value="">All kinds</option>
            {(Object.keys(KIND_LABEL) as AcademyBriefKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABEL[kind]}
              </option>
            ))}
          </SelectField>
          <label className={fieldStyles.checkbox}>
            <input
              type="checkbox"
              checked={includeRetired}
              onChange={(e) => setParams({ include_retired: e.target.checked ? 'true' : null })}
            />
            Include retired versions
          </label>
          <BuildControl companyKey={companyFilter} />
        </div>

        <Panel
          title="Learning briefs"
          description="Fresh while their newest evidence is at most 7 days old (lesson briefs: while the lesson stays verified); retired when superseded, when their sources go away, or after 30 days without a refresh."
        >
          {briefs.isPending ? (
            <LoadingState label="Loading briefs" rows={4} />
          ) : briefs.isError ? (
            <ErrorState error={briefs.error} resource="Briefs" onRetry={() => void briefs.refetch()} />
          ) : (briefs.data ?? []).length === 0 ? (
            <EmptyState
              icon={<GraduationCap size={20} />}
              title="No learning briefs yet"
              description={
                <>
                  Briefs appear when a <Link to={paths.technologyRadar()}>Technology Radar</Link> scan records advisories, major upgrades or
                  deprecations, or when a lesson is verified on the <Link to={paths.experience()}>Experience &amp; Learning</Link> page.
                </>
              }
            />
          ) : (
            <ul role="list" className={styles.briefs} aria-label="Learning briefs">
              {(briefs.data ?? []).map((brief) => (
                <BriefCard
                  key={brief.id}
                  brief={brief}
                  canAssign={session?.principal.kind === 'human' && session.grants.some(
                    (grant) => grant.role === 'enterprise_admin' || (grant.role === 'company_manager' && grant.scope_key === brief.company.key),
                  )}
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Study queues"
          description="One queue per role held by active agents, derived when you open this page from capability gaps, recent radar changes and the roles and capabilities each brief targets."
        >
          {queues.isPending ? (
            <LoadingState label="Loading study queues" rows={3} />
          ) : queues.isError ? (
            <ErrorState error={queues.error} resource="Study queues" onRetry={() => void queues.refetch()} />
          ) : (
            <StudyQueues queues={queues.data.data} meta={queues.data.meta} />
          )}
        </Panel>
      </div>
    </>
  );
}

function BuildControl({ companyKey }: { companyKey: string }) {
  const build = useBuildBriefs();
  const error = build.isError ? formatProblemError(build.error) : null;
  const result = build.data;
  return (
    <div className={styles.build}>
      <Button
        variant="secondary"
        disabled={!companyKey || build.isPending}
        onClick={() => build.mutate(companyKey)}
        title={companyKey ? undefined : 'Choose a company to rebuild its briefs'}
      >
        <RefreshCw aria-hidden size={15} /> {build.isPending ? 'Rebuilding…' : 'Rebuild briefs'}
      </Button>
      {result ? (
        <span className={styles.hint} role="status">
          {result.created} new, {result.superseded} changed, {result.refreshed} refreshed, {result.unchanged} unchanged, {result.retired}{' '}
          retired.
        </span>
      ) : null}
      {error ? (
        <div className={styles.alert} role="alert">
          <CircleAlert aria-hidden size={16} />
          <span>
            <strong>{error.title}</strong> {error.detail}
          </span>
        </div>
      ) : null}
    </div>
  );
}

function BriefCard({ brief, canAssign }: { brief: AcademyBrief; canAssign: boolean }) {
  const [open, setOpen] = useState(false);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const detail = useAcademyBrief(open ? brief.id : undefined);
  return (
    <li className={styles.brief} aria-label={brief.title}>
      <div className={styles.briefHead}>
        <h3 className={styles.briefTitle}>{brief.title}</h3>
        <div className={styles.badges}>
          <Badge tone={KIND_TONE[brief.kind]}>{KIND_LABEL[brief.kind]}</Badge>
          <Badge tone={brief.freshness === 'fresh' ? 'success' : 'warning'}>{brief.freshness === 'fresh' ? 'Fresh' : brief.freshness}</Badge>
          <Badge tone="outline" title="Study material, never an instruction">
            Data only
          </Badge>
        </div>
      </div>
      <p className={styles.summary}>{brief.summary}</p>
      <p className={styles.hint}>
        Priority {brief.priority} ({brief.priority_basis}) · version {brief.version} · built {formatDateTime(brief.generated_at)} ·{' '}
        <KeyText>{brief.topic_key}</KeyText>
      </p>
      <div className={styles.columns}>
        <div>
          <h4 className={styles.subheading}>Sources</h4>
          <ol className={styles.sources}>
            {brief.sources.map((source) => (
              <li key={`${source.kind}-${source.id}`}>
                <span className={styles.sourceKind}>{source.kind.replace(/_/g, ' ')}</span> {source.ref}
                {source.url ? (
                  <>
                    {' '}
                    <a href={source.url} target="_blank" rel="noreferrer noopener">
                      source <ExternalLink aria-hidden size={11} />
                    </a>
                  </>
                ) : null}
                <span className={styles.hint}>
                  {' '}
                  · sha256 {source.digest.slice(0, 12)}…{source.observed_at ? ` · observed ${formatDate(source.observed_at)}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h4 className={styles.subheading}>Targets</h4>
          {brief.target_roles.length === 0 && brief.target_capabilities.length === 0 ? (
            <p className={styles.hint}>No role or capability could be derived from recorded facts.</p>
          ) : (
            <ul className={styles.targets}>
              {brief.target_roles.map((role) => (
                <li key={`role-${role.key}`}>
                  Role <strong>{role.name ?? role.key}</strong> <span className={styles.hint}>({role.basis})</span>
                </li>
              ))}
              {brief.target_capabilities.map((capability) => (
                <li key={`cap-${capability.key}`}>
                  Capability <strong>{capability.name ?? capability.key}</strong> <span className={styles.hint}>({capability.basis})</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div>
        <div className={styles.badges}>
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? 'Hide brief' : 'Read brief'}
          </Button>
          <Button size="sm" variant="ghost" aria-expanded={practiceOpen} onClick={() => setPracticeOpen((value) => !value)}>
            Practice assignments
          </Button>
        </div>
        {open ? (
          detail.isPending ? (
            <LoadingState label="Loading brief" rows={2} />
          ) : detail.isError ? (
            <ErrorState error={detail.error} resource="Brief" compact onRetry={() => void detail.refetch()} />
          ) : (
            <pre className={styles.markdown} aria-label={`Brief ${brief.topic_key}`}>
              {detail.data.body_markdown}
            </pre>
          )
        ) : null}
      </div>
      {practiceOpen ? <PracticeAssignments brief={brief} canAssign={canAssign && brief.freshness === 'fresh'} /> : null}
    </li>
  );
}

function StudyQueues({ queues, meta }: { queues: AcademyStudyQueue[]; meta: AcademyStudyQueueMeta }) {
  const withItems = queues.filter((queue) => queue.items.length > 0);
  return (
    <div className={styles.queues}>
      {withItems.length === 0 ? (
        <p className={styles.hint}>
          No role has study material queued: no current brief targets a role held by an active agent, covers a capability their units own, or
          covers one of the {meta.capability_gaps_considered} capability gaps found.
        </p>
      ) : (
        withItems.map((queue) => (
          <section key={`${queue.company.key}-${queue.role.key}`} className={styles.queue} aria-label={`Study queue for ${queue.role.title}`}>
            <h3 className={styles.queueTitle}>
              {queue.role.title} <span className={styles.hint}>· {queue.company.name}</span>
            </h3>
            <p className={styles.hint}>{queue.agents.map((agent) => agent.display_name).join(', ')}</p>
            <ol className={styles.queueItems}>
              {queue.items.map((item) => (
                <li key={item.brief_id}>
                  <strong>{item.title}</strong>{' '}
                  <Badge size="sm" tone={item.freshness === 'fresh' ? 'success' : 'warning'}>
                    {item.freshness}
                  </Badge>
                  <ul className={styles.reasons}>
                    {item.reasons.map((reason, index) => (
                      <li key={`${reason.kind}-${index}`}>
                        <Badge size="sm" tone={reason.kind === 'capability_gap' ? 'danger' : reason.kind === 'radar_change' ? 'accent' : 'neutral'}>
                          {REASON_LABEL[reason.kind]}
                        </Badge>{' '}
                        <span className={styles.hint}>{reason.detail}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </section>
        ))
      )}
      <section aria-label="Research needed" className={styles.queue}>
        <h3 className={styles.queueTitle}>Research needed</h3>
        {meta.research_needed.length === 0 ? (
          <p className={styles.hint}>Every capability gap found is covered by a current brief.</p>
        ) : (
          <ul className={styles.queueItems}>
            {meta.research_needed.map((need) => (
              <li key={need.gap_id}>
                <strong>{need.capability_key}</strong> <span className={styles.hint}>({need.company_key})</span> — {need.reason}
                {need.roles.length > 0 ? <span className={styles.hint}> Roles: {need.roles.join(', ')}.</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
