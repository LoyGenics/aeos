import { Link, useParams } from 'react-router';
import { useAgent } from '../../api/queries';
import type { AgentDetail } from '../../api/types';
import { ActivityBlock } from '../../components/AgentActivity';
import { Badge } from '../../components/Badge';
import { Breadcrumbs } from '../../components/Breadcrumbs';
import { CompanySwatch } from '../../components/CompanySwatch';
import { Avatar, KeyText, Occupant } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { agentOriginLabel, agentStatusLabel, formatDate } from '../../lib/format';
import { paths, unitHref } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import styles from './AgentDetailPage.module.css';
import { AgentPerformancePanel } from './PerformancePanel';
import { AgentSkillsPanel } from './SkillsPanel';

export function AgentDetailPage() {
  const { handle } = useParams();
  const agent = useAgent(handle);
  useDocumentTitle(agent.data?.display_name ?? 'Agent');

  if (agent.isPending) return <LoadingState label="Loading agent" rows={8} />;
  if (agent.isError) return <ErrorState error={agent.error} resource="Agent" onRetry={() => void agent.refetch()} />;
  return <AgentProfile agent={agent.data} />;
}

export const CAPABILITY_DISCLAIMER = 'Capabilities owned by the agent’s unit — not verified individual skills.';

function AgentProfile({ agent }: { agent: AgentDetail }) {
  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs items={[{ label: 'Agents & Skills', to: paths.agents() }, { label: agent.display_name }]} />
        }
        title={
          <span className={styles.hero}>
            <Avatar name={agent.display_name} size="lg" />
            <span className={styles.heroText}>
              <span>{agent.display_name}</span>
            </span>
          </span>
        }
      >
        <div className={styles.heroBadges}>
          <KeyText>{agent.handle}</KeyText>
          <Badge tone={agent.status === 'suspended' ? 'warning' : 'outline'}>
            {agentStatusLabel[agent.status]} identity
          </Badge>
          <Badge tone="neutral">AI employee</Badge>
          <Badge tone="neutral">{agentOriginLabel[agent.origin]}</Badge>
        </div>
      </PageHeader>

      <div className={styles.layout}>
        <div className={styles.main}>
          <Panel title="Identity & assignment">
            <dl className={styles.identity}>
              <div>
                <dt>Role</dt>
                <dd>
                  {agent.role ? (
                    <Link to={paths.role(agent.role.key)}>{agent.role.title}</Link>
                  ) : (
                    <span className={styles.muted}>No role</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Position</dt>
                <dd>
                  {agent.position ? (
                    <>
                      {agent.position.title}
                      <span className={styles.sub}>
                        <KeyText>{agent.position.key}</KeyText>
                      </span>
                    </>
                  ) : (
                    <span className={styles.muted}>Unassigned</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Unit</dt>
                <dd>
                  {agent.org_unit && agent.company ? (
                    <Link to={unitHref(agent.org_unit, agent.company.key)}>{agent.org_unit.name}</Link>
                  ) : (
                    <span className={styles.muted}>—</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Company</dt>
                <dd>
                  {agent.company ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <CompanySwatch color={agent.company.color} />
                      <Link to={paths.company(agent.company.key)}>{agent.company.name}</Link>
                    </span>
                  ) : (
                    <span className={styles.muted}>—</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Registered</dt>
                <dd>{formatDate(agent.created_at)}</dd>
              </div>
              <div>
                <dt>Origin</dt>
                <dd>{agentOriginLabel[agent.origin]}</dd>
              </div>
            </dl>
          </Panel>

          <AgentPerformancePanel handle={agent.handle} />
          <AgentSkillsPanel handle={agent.handle} companyKey={agent.company?.key ?? null} />
          <ReportingChain agent={agent} />
          <PositionHistory agent={agent} />
        </div>

        <aside className={styles.side} aria-label="Agent activity and capabilities">
          <Panel title="Activity" description="Verified execution evidence.">
            <ActivityBlock activity={agent.activity} />
          </Panel>
          <Panel title="Capabilities">
            <p className={styles.capNote}>{CAPABILITY_DISCLAIMER}</p>
            {agent.capabilities.length > 0 ? (
              <ul role="list" className={styles.chips} aria-label="Unit capabilities">
                {agent.capabilities.map((capability) => (
                  <li key={capability.key}>
                    <Link
                      to={paths.capabilitiesSearch(capability.name)}
                      className={styles.chip}
                      title={capability.key}
                    >
                      {capability.name}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>The agent’s unit owns no registered capabilities.</p>
            )}
          </Panel>
        </aside>
      </div>
    </>
  );
}

function ReportingChain({ agent }: { agent: AgentDetail }) {
  // API order: direct manager first. Render top-down, ending with this agent.
  const chain = [...agent.reporting_chain].reverse();
  return (
    <Panel title="Reporting chain" description="Solid-line managers, from the top of the hierarchy down to this agent.">
      {chain.length === 0 ? (
        <p className={styles.muted}>This agent sits at the top of the hierarchy.</p>
      ) : (
        <ol role="list" className={styles.chain} aria-label="Reporting chain">
          {chain.map((entry) => (
            <li key={entry.position_key} className={styles.chainItem}>
              <span className={styles.chainRail} aria-hidden>
                <span className={styles.chainDot} />
              </span>
              <span className={styles.chainBody}>
                <span className={styles.chainTitle}>{entry.title}</span>
                <span className={styles.chainMeta}>
                  <Occupant agent={entry.occupant} />
                </span>
              </span>
            </li>
          ))}
          <li className={[styles.chainItem, styles.self].join(' ')} aria-current="true">
            <span className={styles.chainRail} aria-hidden>
              <span className={styles.chainDot} />
            </span>
            <span className={styles.chainBody}>
              <span className={styles.chainTitle}>{agent.position?.title ?? 'This agent'}</span>
              <span className={styles.chainMeta}>{agent.display_name} (this agent)</span>
            </span>
          </li>
        </ol>
      )}
    </Panel>
  );
}

function PositionHistory({ agent }: { agent: AgentDetail }) {
  return (
    <Panel title="Positions" description="Current and historical assignments, newest first." flush>
      {agent.positions.length === 0 ? (
        <EmptyState compact title="No assignments" description="This agent has never held a position." />
      ) : (
        <div className={tableStyles.wrap}>
          <table className={[tableStyles.table, tableStyles.stack].join(' ')}>
            <thead>
              <tr>
                <th scope="col">Position</th>
                <th scope="col">Unit</th>
                <th scope="col">Company</th>
                <th scope="col">Started</th>
                <th scope="col">Ended</th>
              </tr>
            </thead>
            <tbody>
              {agent.positions.map((assignment) => (
                <tr key={`${assignment.position.key}-${assignment.started_at}`}>
                  <td data-label="Position">
                    <span className={tableStyles.primary}>{assignment.position.title}</span>{' '}
                    {assignment.primary ? (
                      <Badge tone="accent" size="sm">
                        Primary
                      </Badge>
                    ) : null}
                    <span className={tableStyles.secondary}>{assignment.position.role.title}</span>
                  </td>
                  <td data-label="Unit">
                    <Link to={unitHref(assignment.org_unit, assignment.company.key)}>{assignment.org_unit.name}</Link>
                  </td>
                  <td data-label="Company">{assignment.company.short_name}</td>
                  <td data-label="Started" className={tableStyles.nowrap}>
                    {formatDate(assignment.started_at)}
                  </td>
                  <td data-label="Ended" className={tableStyles.nowrap}>
                    {assignment.ended_at ? formatDate(assignment.ended_at) : <Badge tone="neutral">Current</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
