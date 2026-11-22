import { Bot } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { AGENTS_PER_PAGE, useAgents, useCompanies } from '../../api/queries';
import type { AgentSummary } from '../../api/types';
import { ActivityLabel } from '../../components/AgentActivity';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { CompanySwatch } from '../../components/CompanySwatch';
import fieldStyles from '../../components/Field.module.css';
import { Avatar, KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Pagination } from '../../components/Pagination';
import { Panel } from '../../components/Panel';
import { SearchField } from '../../components/SearchField';
import { SelectField } from '../../components/SelectField';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { agentStatusLabel } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useDebouncedSearchParam, useSearchParamSetter } from '../../lib/useSearchParamState';
import styles from './AgentsPage.module.css';
import { SectionTabs } from './SectionTabs';

export function AgentsPage() {
  useDocumentTitle('Agents');
  const [searchParams] = useSearchParams();
  const search = useDebouncedSearchParam('q');
  const setParams = useSearchParamSetter();
  const company = searchParams.get('company') ?? '';
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);

  const companies = useCompanies();
  const agents = useAgents({
    q: search.committed || undefined,
    company: company || undefined,
    page,
    per_page: AGENTS_PER_PAGE,
  });
  const filtered = Boolean(search.committed || company);

  return (
    <>
      <PageHeader
        eyebrow="Agents & Skills"
        title="Agent directory"
        description="AI employee identities registered in the organization, with the position each one holds."
      />
      <SectionTabs />
      <Panel flush>
        <div className={fieldStyles.toolbar} role="search">
          <SearchField
            className={fieldStyles.grow}
            label="Search agents"
            placeholder="Name, handle or role title"
            value={search.draft}
            onChange={(event) => search.onChange(event.target.value)}
          />
          <SelectField
            className={fieldStyles.fixed}
            label="Company"
            value={company}
            onChange={(event) => setParams({ company: event.target.value || null })}
          >
            <option value="">All companies</option>
            {(companies.data ?? []).map((item) => (
              <option key={item.key} value={item.key}>
                {item.kind === 'holding' ? item.name : `${item.number} · ${item.short_name}`}
              </option>
            ))}
          </SelectField>
          {filtered ? (
            <Button
              variant="ghost"
              onClick={() => {
                search.onChange('');
                setParams({ company: null, q: null });
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
        {agents.isPending ? (
          <LoadingState label="Loading agents" rows={8} />
        ) : agents.isError ? (
          <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
        ) : agents.data.data.length === 0 ? (
          <EmptyState
            icon={<Bot size={20} />}
            title={filtered ? 'No agents match these filters' : 'No agents registered'}
            description={filtered ? 'Try a different name, handle or company.' : undefined}
          />
        ) : (
          <>
            <div className={[tableStyles.wrap, agents.isPlaceholderData ? styles.updating : ''].join(' ')}>
              <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-busy={agents.isFetching}>
                <thead>
                  <tr>
                    <th scope="col">Agent</th>
                    <th scope="col">Role</th>
                    <th scope="col">Company</th>
                    <th scope="col">Unit</th>
                    <th scope="col">Identity</th>
                    <th scope="col">Execution</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.data.data.map((agent) => (
                    <AgentRow key={agent.id} agent={agent} />
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              meta={agents.data.meta}
              noun="agents"
              onPageChange={(next) => setParams({ page: next > 1 ? String(next) : null }, { resetPage: false })}
            />
          </>
        )}
      </Panel>
    </>
  );
}

function AgentRow({ agent }: { agent: AgentSummary }) {
  return (
    <tr>
      <td data-label="Agent">
        <span className={styles.agentCell}>
          <Avatar name={agent.display_name} />
          <span className={styles.agentText}>
            <Link to={paths.agent(agent.handle)} className={styles.agentName}>
              {agent.display_name}
            </Link>
            <KeyText>{agent.handle}</KeyText>
          </span>
        </span>
      </td>
      <td data-label="Role">
        {agent.role ? agent.role.title : <span className={tableStyles.muted}>No role</span>}
        {agent.position && agent.position.title !== agent.role?.title ? (
          <span className={tableStyles.secondary}>{agent.position.title}</span>
        ) : null}
      </td>
      <td data-label="Company">
        {agent.company ? (
          <span className={styles.companyCell}>
            <CompanySwatch color={agent.company.color} />
            <Link to={paths.company(agent.company.key)}>{agent.company.short_name}</Link>
          </span>
        ) : (
          <span className={tableStyles.muted}>—</span>
        )}
      </td>
      <td data-label="Unit">
        {agent.org_unit ? (
          <Link to={agent.org_unit.kind === 'company_root' && agent.company ? paths.company(agent.company.key) : paths.unit(agent.org_unit.key)}>
            {agent.org_unit.name}
          </Link>
        ) : (
          <span className={tableStyles.muted}>Unassigned</span>
        )}
      </td>
      <td data-label="Identity">
        <Badge tone={agent.status === 'suspended' ? 'warning' : 'outline'}>{agentStatusLabel[agent.status]}</Badge>
      </td>
      <td data-label="Execution">
        <ActivityLabel activity={agent.activity} />
      </td>
    </tr>
  );
}
