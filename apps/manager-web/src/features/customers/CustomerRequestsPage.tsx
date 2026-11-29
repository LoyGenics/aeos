import { CircleAlert, Inbox, Plus, X } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCompanies, useCreateCustomerRequest, useCustomerRequests } from '../../api/queries';
import type { CompanySummary, CustomerRequestPriority, CustomerRequestState, CustomerRequestSummary } from '../../api/types';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { KeyText } from '../../components/Identity';
import { PageHeader } from '../../components/PageHeader';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { Stat, StatGrid } from '../../components/Stat';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import tableStyles from '../../components/Table.module.css';
import { formatDateTime } from '../../lib/format';
import { paths } from '../../lib/routes';
import { useDocumentTitle } from '../../lib/useDocumentTitle';
import { useSearchParamSetter } from '../../lib/useSearchParamState';
import { formatProblemError } from '../work/workFormat';
import {
  CUSTOMER_REQUEST_STATES,
  customerRequestStateLabel,
  customerRequestStateTone,
  parseAttachments,
  PRIORITIES,
  priorityLabel,
  priorityTone,
  splitLines,
} from './customerFormat';
import styles from './CustomerRequests.module.css';

function isState(value: string): value is CustomerRequestState {
  return (CUSTOMER_REQUEST_STATES as readonly string[]).includes(value);
}

function companyLabel(company: Pick<CompanySummary, 'kind' | 'name' | 'number' | 'short_name'>): string {
  return company.kind === 'holding' ? company.name : `${company.number} · ${company.short_name}`;
}

export function CustomerRequestsPage() {
  useDocumentTitle('Customer Requests');
  const [searchParams] = useSearchParams();
  const setParams = useSearchParamSetter();
  const rawState = searchParams.get('state') ?? '';
  const stateFilter = isState(rawState) ? rawState : '';
  const companyFilter = searchParams.get('company') ?? '';
  const [showIntake, setShowIntake] = useState(false);

  const companies = useCompanies();
  const requests = useCustomerRequests({ state: stateFilter || undefined, company: companyFilter || undefined });
  const items: CustomerRequestSummary[] = requests.data?.data ?? [];
  const total = requests.data?.meta.total ?? 0;
  const filtered = Boolean(stateFilter || companyFilter);

  return (
    <>
      <PageHeader
        eyebrow="Work & Workforce"
        title="Customer Requests"
        description="Requests from customers and other subsidiaries, from intake through analysis, a plan of Work Orders, delivery and the customer's acceptance."
        actions={
          <Button variant={showIntake ? 'secondary' : 'primary'} aria-expanded={showIntake} onClick={() => setShowIntake((open) => !open)}>
            {showIntake ? <X aria-hidden size={16} /> : <Plus aria-hidden size={16} />}
            {showIntake ? 'Close form' : 'New request'}
          </Button>
        }
      />

      <div className={styles.section}>
        <StatGrid label="Customer request counts">
          <Stat label="Requests" value={total} hint={filtered ? 'Matching active filters' : 'Visible requests'} />
          <Stat label="Analyzing" value={items.filter((r) => r.state === 'received' || r.state === 'analyzing').length} hint="On this page" />
          <Stat label="Planned / in delivery" value={items.filter((r) => r.state === 'planned' || r.state === 'in_delivery').length} hint="On this page" />
          <Stat label="Delivered" value={items.filter((r) => r.state === 'delivered').length} hint="On this page" />
        </StatGrid>
      </div>

      {showIntake ? (
        <IntakePanel companies={companies.data ?? []} defaultCompanyKey={companyFilter} onDone={() => setShowIntake(false)} />
      ) : null}

      <Panel flush>
        <div className={fieldStyles.toolbar} role="search" aria-label="Filter customer requests">
          <SelectField className={fieldStyles.fixed} label="State" value={stateFilter} onChange={(e) => setParams({ state: e.target.value || null })}>
            <option value="">All states</option>
            {CUSTOMER_REQUEST_STATES.map((state) => (
              <option key={state} value={state}>
                {customerRequestStateLabel[state]}
              </option>
            ))}
          </SelectField>
          <SelectField className={fieldStyles.fixed} label="Company" value={companyFilter} onChange={(e) => setParams({ company: e.target.value || null })}>
            <option value="">All companies</option>
            {(companies.data ?? []).map((company) => (
              <option key={company.key} value={company.key}>
                {companyLabel(company)}
              </option>
            ))}
          </SelectField>
          {filtered ? (
            <Button variant="ghost" onClick={() => setParams({ state: null, company: null })}>
              Clear filters
            </Button>
          ) : null}
        </div>

        {requests.isPending ? (
          <LoadingState label="Loading customer requests" rows={6} />
        ) : requests.isError ? (
          <ErrorState error={requests.error} resource="Customer requests" onRetry={() => void requests.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Inbox size={20} />}
            title={filtered ? 'No customer requests match these filters' : 'No customer requests yet'}
            description={filtered ? 'Try clearing the filters.' : 'Take in a request to analyse it and plan the Work Orders that deliver it.'}
          />
        ) : (
          <div className={tableStyles.wrap}>
            <table className={[tableStyles.table, tableStyles.stack].join(' ')} aria-busy={requests.isFetching}>
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">Title</th>
                  <th scope="col">Company</th>
                  <th scope="col">Priority</th>
                  <th scope="col">State</th>
                  <th scope="col">Plan</th>
                  <th scope="col">Received</th>
                </tr>
              </thead>
              <tbody>
                {items.map((request) => (
                  <tr key={request.id}>
                    <td data-label="Request" className={tableStyles.nowrap}>
                      <Link to={paths.customerRequest(request.key)} className={styles.keyLink}>
                        <KeyText>{request.key}</KeyText>
                      </Link>
                    </td>
                    <td data-label="Title">
                      <span className={tableStyles.primary}>{request.title}</span>
                      <div className={styles.hint}>
                        {request.requester_name}
                        {request.requester_organization ? ` · ${request.requester_organization}` : ''}
                      </div>
                    </td>
                    <td data-label="Company">
                      {request.company.short_name}
                      {request.requesting_company ? <div className={styles.hint}>for {request.requesting_company.short_name}</div> : null}
                    </td>
                    <td data-label="Priority">
                      <Badge tone={priorityTone(request.priority)} size="sm">
                        {priorityLabel[request.priority]}
                      </Badge>
                    </td>
                    <td data-label="State">
                      <Badge tone={customerRequestStateTone(request.state)} size="sm">
                        {customerRequestStateLabel[request.state]}
                      </Badge>
                    </td>
                    <td data-label="Plan">
                      {request.current_plan_version ? `v${request.current_plan_version}` : '—'}
                      {request.draft_plan_version ? <div className={styles.hint}>v{request.draft_plan_version} awaiting decision</div> : null}
                    </td>
                    <td data-label="Received" className={tableStyles.nowrap}>
                      {formatDateTime(request.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

function IntakePanel({ companies, defaultCompanyKey, onDone }: { companies: CompanySummary[]; defaultCompanyKey: string; onDone: () => void }) {
  const create = useCreateCustomerRequest();
  const [companyKey, setCompanyKey] = useState(defaultCompanyKey);
  const [requestingCompanyKey, setRequestingCompanyKey] = useState('');
  const [title, setTitle] = useState('');
  const [requesterName, setRequesterName] = useState('');
  const [requesterContact, setRequesterContact] = useState('');
  const [requesterOrganization, setRequesterOrganization] = useState('');
  const [priority, setPriority] = useState<CustomerRequestPriority>('normal');
  const [problem, setProblem] = useState('');
  const [outcome, setOutcome] = useState('');
  const [constraints, setConstraints] = useState('');
  const [attachments, setAttachments] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const ids = { title: useId(), name: useId(), contact: useId(), org: useId(), problem: useId(), outcome: useId(), constraints: useId(), attachments: useId() };
  const effectiveCompanyKey = companyKey || companies.find((c) => c.kind === 'subsidiary')?.key || '';

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    if (title.trim().length < 3) return setValidationError('Title must be at least 3 characters.');
    if (!requesterName.trim()) return setValidationError('Name the requester.');
    if (!problem.trim() || !outcome.trim()) return setValidationError('Describe the problem and the desired outcome.');
    if (requestingCompanyKey && requestingCompanyKey === effectiveCompanyKey) {
      return setValidationError('The requesting company must differ from the receiving company.');
    }
    setValidationError(null);
    create.mutate(
      {
        company_key: effectiveCompanyKey,
        requesting_company_key: requestingCompanyKey || null,
        title: title.trim(),
        requester_name: requesterName.trim(),
        requester_contact: requesterContact.trim() || null,
        requester_organization: requesterOrganization.trim() || null,
        problem_statement: problem.trim(),
        desired_outcome: outcome.trim(),
        constraints: splitLines(constraints),
        attachments: parseAttachments(attachments),
        priority,
      },
      { onSuccess: onDone },
    );
  };

  const problemDoc = create.isError ? formatProblemError(create.error) : null;
  const textField = (id: string, label: string, value: string, onChange: (v: string) => void, placeholder?: string) => (
    <div className={fieldStyles.field}>
      <label htmlFor={id} className={fieldStyles.label}>
        {label}
      </label>
      <input id={id} className={fieldStyles.input} type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
  const textArea = (id: string, label: string, value: string, onChange: (v: string) => void, hint?: string) => (
    <div className={fieldStyles.field}>
      <label htmlFor={id} className={fieldStyles.label}>
        {label}
      </label>
      <textarea id={id} className={styles.textarea} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint ? <span className={styles.hint}>{hint}</span> : null}
    </div>
  );

  return (
    <Panel title="New customer request" description="Capture the request as the customer stated it. Analysis and planning come next." className={styles.section}>
      <form className={styles.form} onSubmit={onSubmit} noValidate>
        {validationError ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <span>{validationError}</span>
          </div>
        ) : null}
        {problemDoc ? (
          <div className={styles.alert} role="alert">
            <CircleAlert aria-hidden size={16} />
            <div className={styles.alertBody}>
              <span className={styles.alertTitle}>{problemDoc.title}</span>
              {problemDoc.detail ? <span>{problemDoc.detail}</span> : null}
              {problemDoc.fieldErrors.map((error) => (
                <span key={error}>{error}</span>
              ))}
            </div>
          </div>
        ) : null}
        {textField(ids.title, 'Title', title, setTitle, 'e.g. Monthly export times out')}
        <div className={styles.formGrid}>
          <SelectField label="Receiving company" value={effectiveCompanyKey} onChange={(e) => setCompanyKey(e.target.value)}>
            {companies.map((company) => (
              <option key={company.key} value={company.key}>
                {companyLabel(company)}
              </option>
            ))}
          </SelectField>
          <SelectField label="Requested by" value={requestingCompanyKey} onChange={(e) => setRequestingCompanyKey(e.target.value)}>
            <option value="">External customer</option>
            {companies.map((company) => (
              <option key={company.key} value={company.key}>
                {companyLabel(company)}
              </option>
            ))}
          </SelectField>
          <SelectField label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as CustomerRequestPriority)}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {priorityLabel[p]}
              </option>
            ))}
          </SelectField>
        </div>
        <div className={styles.formGrid}>
          {textField(ids.name, 'Requester name', requesterName, setRequesterName)}
          {textField(ids.contact, 'Requester contact (optional)', requesterContact, setRequesterContact)}
          {textField(ids.org, 'Requester organization (optional)', requesterOrganization, setRequesterOrganization)}
        </div>
        {textArea(ids.problem, 'Problem statement', problem, setProblem)}
        {textArea(ids.outcome, 'Desired outcome', outcome, setOutcome)}
        {textArea(ids.constraints, 'Constraints (optional)', constraints, setConstraints, 'One constraint per line.')}
        {textArea(
          ids.attachments,
          'Attachments (optional)',
          attachments,
          setAttachments,
          'References only, one per line as "Label | https://… or document reference". Files are not uploaded.',
        )}
        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            {create.isPending ? 'Saving…' : 'Take in request'}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone} disabled={create.isPending}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}
