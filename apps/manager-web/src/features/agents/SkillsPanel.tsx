import { useAgentCapabilityProfile, useSession } from '../../api/queries';
import type { AgentCapabilityProfile, AgentSkill } from '../../api/types';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatNumber, shortHash } from '../../lib/format';
import styles from './SkillsPanel.module.css';
import { TransferImport, compatibilityTone, transferClassLabel } from './TransferImport';

export const SKILLS_NOTE =
  'Evidence-backed skills of this agent. Proficiency comes only from an independent person’s held-out assessment; a skill name alone proves nothing.';

const statusTone: Record<AgentSkill['status'], BadgeTone> = {
  candidate: 'outline',
  assessed: 'neutral',
  verified: 'success',
  operational: 'accent',
  suspended: 'warning',
  revoked: 'danger',
};

const originLabel: Record<AgentSkill['origin'], string> = {
  practice: 'Academy practice',
  transfer: 'Transfer',
  inherited: 'Inherited',
};

/** "Unassessed", or the level with the held-out cases it rests on. */
export function proficiencyLabel(skill: AgentSkill): string {
  const { level, held_out_cases: cases, passed_cases: passed } = skill.proficiency;
  if (level === 'unassessed') return 'Unassessed';
  return `${level === 'proficient' ? 'Proficient' : 'Demonstrated'} (${passed}/${cases} held-out)`;
}

/** Origin, and for a transferred skill its compatibility class and any quarantine recommendation. */
function OriginCell({ skill }: { skill: AgentSkill }) {
  const transfer = skill.transfer;
  if (skill.origin !== 'transfer' || !transfer) return <>{originLabel[skill.origin]}</>;
  return (
    <span className={styles.origin}>
      {originLabel[skill.origin]}
      <Badge tone={transfer.compatibility_class ? compatibilityTone[transfer.compatibility_class] : 'outline'} size="sm">
        {transferClassLabel(transfer.compatibility_class)}
      </Badge>
      {transfer.quarantine_recommended ? (
        <Badge tone="danger" size="sm">
          Quarantine recommended
        </Badge>
      ) : null}
    </span>
  );
}

/** companyKey: the agent's company; only a person who manages it may import into the agent. */
export function AgentSkillsPanel({ handle, companyKey }: { handle: string; companyKey?: string | null }) {
  const profile = useAgentCapabilityProfile(handle);
  const session = useSession().data;
  const canImport = Boolean(
    companyKey &&
      session?.principal.kind === 'human' &&
      session.grants.some((grant) => grant.role === 'enterprise_admin' || (grant.role === 'company_manager' && grant.scope_key === companyKey)),
  );

  return (
    <Panel title="Verified skills" description={SKILLS_NOTE} flush>
      {profile.isPending ? (
        <LoadingState label="Loading verified skills" rows={2} />
      ) : profile.isError ? (
        <ErrorState compact error={profile.error} resource="Verified skills" onRetry={() => void profile.refetch()} />
      ) : (
        <SkillsTable profile={profile.data} />
      )}
      {canImport ? <TransferImport handle={handle} /> : null}
    </Panel>
  );
}

function SkillsTable({ profile }: { profile: AgentCapabilityProfile }) {
  const version = profile.current_version;
  if (profile.skills.length === 0) {
    return (
      <EmptyState
        compact
        title="No skills recorded"
        description="A skill opens from accepted Academy practice or a capability transfer and stays unassessed until a person verifies it on held-out work."
      />
    );
  }

  return (
    <div className={tableStyles.wrap}>
      <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-label="Agent skills">
        <thead>
          <tr>
            <th scope="col">Skill</th>
            <th scope="col">Status</th>
            <th scope="col">Proficiency</th>
            <th scope="col">Evidence</th>
            <th scope="col">Origin</th>
          </tr>
        </thead>
        <tbody>
          {profile.skills.map((skill) => (
            <tr key={skill.id}>
              <td data-label="Skill">
                <span className={tableStyles.primary}>{skill.skill_key}</span>
                <span className={tableStyles.secondary}>
                  {skill.skill_source === 'registry_skill' ? `Registry skill ${skill.registry_version ?? ''}` : 'Capability'} ·{' '}
                  {skill.company.short_name}
                </span>
              </td>
              <td data-label="Status">
                <Badge tone={statusTone[skill.status]} size="sm">
                  {skill.status}
                </Badge>
              </td>
              <td data-label="Proficiency">{proficiencyLabel(skill)}</td>
              <td data-label="Evidence">
                {formatNumber(skill.evidence_count)} record(s), {formatNumber(skill.assessment_count)} assessment(s)
              </td>
              <td data-label="Origin">
                <OriginCell skill={skill} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {version ? (
        <p className={styles.version}>
          Profile version {version.version} · {shortHash(version.digest.replace(/^sha256:/, ''))} ·{' '}
          {version.reason ?? 'reason withheld (another company)'}
        </p>
      ) : null}
    </div>
  );
}
