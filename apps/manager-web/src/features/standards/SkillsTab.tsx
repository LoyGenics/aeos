import { CircleDashed, Sparkles, TriangleAlert } from 'lucide-react';
import { useId } from 'react';
import { useRegistrySkills } from '../../api/queries';
import type { RegistrySkill, SkillStatus } from '../../api/types';
import { Badge } from '../../components/Badge';
import { KeyText } from '../../components/Identity';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { formatNumber, pluralize } from '../../lib/format';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import styles from './Registry.module.css';
import { AppliesWhen, VersionHistory } from './RegistryParts';
import { skillStatusMeta, skillTrustMeta } from './registryFormat';

const SKILL_STATUSES: SkillStatus[] = ['candidate', 'verified', 'deprecated'];

export function SkillsTab() {
  useDocumentTitle('Skills');
  const skills = useRegistrySkills();
  return (
    <Panel flush>
      <dl className={styles.legend} aria-label="Skill status legend">
        {SKILL_STATUSES.map((value) => (
          <div key={value} className={styles.legendItem}>
            <dt>
              <Badge tone={skillStatusMeta[value].tone}>{skillStatusMeta[value].label}</Badge>
            </dt>
            <dd>{skillStatusMeta[value].meaning}</dd>
          </div>
        ))}
      </dl>
      {skills.isPending ? (
        <LoadingState label="Loading skills" rows={6} />
      ) : skills.isError ? (
        <ErrorState error={skills.error} onRetry={() => void skills.refetch()} />
      ) : skills.data.length === 0 ? (
        <EmptyState icon={<Sparkles size={20} />} title="No skills in the registry" />
      ) : (
        <ul role="list" className={styles.cards} style={{ padding: 'var(--space-5)' }}>
          {skills.data.map((skill) => (
            <li key={skill.key}>
              <SkillCard skill={skill} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** What the evaluation numbers do (and do not) establish. */
export function EvidenceNote({ skill }: { skill: RegistrySkill }) {
  const { case_count: cases, evidence_count: evidence } = skill.evaluation;
  if (skill.status === 'verified' && evidence === 0) {
    return (
      <p className={[styles.note, styles.noteDanger].join(' ')} role="note">
        <TriangleAlert aria-hidden size={14} />
        <span>
          <span className={styles.noteTitle}>Marked verified without recorded evidence.</span> Verified requires
          evaluated real agent outputs; treat this skill as unverified.
        </span>
      </p>
    );
  }
  if (skill.status === 'candidate' && evidence === 0) {
    return (
      <p className={styles.note} role="note">
        <CircleDashed aria-hidden size={14} />
        <span>
          <span className={styles.noteTitle}>No evaluated real agent outputs yet.</span>{' '}
          {cases > 0
            ? `The ${pluralize(cases, 'evaluation case')} test the evaluator itself, not this skill’s results on real work. `
            : ''}
          The skill can only become verified once evidence from evaluated real agent outputs is recorded.
        </span>
      </p>
    );
  }
  if (skill.status === 'candidate') {
    return (
      <p className={styles.note} role="note">
        <CircleDashed aria-hidden size={14} />
        <span>
          {pluralize(evidence, 'evaluated real agent output')} recorded; not yet promoted to verified.
        </span>
      </p>
    );
  }
  return null;
}

function SkillCard({ skill }: { skill: RegistrySkill }) {
  const titleId = useId();
  const shippedFilesId = useId();
  const evalFilesId = useId();
  const status = skillStatusMeta[skill.status];
  const trust = skillTrustMeta[skill.trust];
  const shippedFiles = skill.files.filter((file) => !file.startsWith('evals/'));
  const evalFiles = skill.files.filter((file) => file.startsWith('evals/'));
  return (
    <article className={styles.card} aria-labelledby={titleId}>
      <header className={styles.cardHeader}>
        <div className={styles.cardIds}>
          <KeyText>{skill.key}</KeyText>
          <Badge tone={status.tone} title={status.meaning}>
            {status.label}
          </Badge>
          <Badge tone={trust.tone}>Trust: {trust.label}</Badge>
          {skill.retired ? <Badge tone="warning">Retired</Badge> : null}
          <span className={styles.cardVersion}>v{skill.version}</span>
        </div>
        <h3 id={titleId} className={styles.cardTitle}>
          {skill.title}
        </h3>
        <p className={styles.cardDescription}>{skill.description}</p>
        <dl className={styles.meta}>
          <div>
            <dt>Owner role</dt>
            <dd>
              <KeyText>{skill.owner_role}</KeyText>
            </dd>
          </div>
        </dl>
      </header>

      <AppliesWhen value={skill.applies_when} emptyLabel="No conditions — available for all roles and tasks." />

      <div>
        <h4 className={styles.sectionTitle}>Evaluation</h4>
        <dl className={styles.facts}>
          <div>
            <dt>Method</dt>
            <dd>{skill.evaluation.method}</dd>
          </div>
          <div>
            <dt>Evaluator</dt>
            <dd>
              <KeyText>{skill.evaluation.evaluator}</KeyText>
            </dd>
          </div>
          <div>
            <dt>Evaluation cases</dt>
            <dd className="tabular">
              {formatNumber(skill.evaluation.case_count)}
              <span className={styles.factHint}>Test the evaluator itself</span>
            </dd>
          </div>
          <div>
            <dt>Evidence</dt>
            <dd className="tabular">
              {formatNumber(skill.evaluation.evidence_count)}
              <span className={styles.factHint}>Evaluated real agent outputs</span>
            </dd>
          </div>
        </dl>
        <EvidenceNote skill={skill} />
      </div>

      <div>
        <h4 id={shippedFilesId} className={styles.sectionTitle}>
          Shipped files
        </h4>
        {shippedFiles.length === 0 ? (
          <p className={styles.muted}>No files listed.</p>
        ) : (
          <ul role="list" className={styles.chips} aria-labelledby={shippedFilesId}>
            {shippedFiles.map((file) => (
              <li key={file} className={[styles.chip, styles.chipMono].join(' ')}>
                {file}
              </li>
            ))}
          </ul>
        )}
      </div>

      {evalFiles.length > 0 ? (
        <div>
          <h4 id={evalFilesId} className={styles.sectionTitle}>
            Evaluation files (not shipped to workspaces)
          </h4>
          <ul role="list" className={styles.chips} aria-labelledby={evalFilesId}>
            {evalFiles.map((file) => (
              <li key={file} className={[styles.chip, styles.chipMono].join(' ')}>
                {file}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <VersionHistory versions={skill.versions} current={skill.version} />
    </article>
  );
}
