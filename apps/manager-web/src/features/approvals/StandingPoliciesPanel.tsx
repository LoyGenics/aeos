import { CircleAlert, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  useCompanies,
  useCreateStandingApprovalPolicy,
  useRevokeStandingApprovalPolicy,
  useStandingApprovalPolicies,
} from '../../api/queries';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import fieldStyles from '../../components/Field.module.css';
import { Panel } from '../../components/Panel';
import { SelectField } from '../../components/SelectField';
import { formatDateTime } from '../../lib/format';
import { formatProblemError } from '../work/workFormat';
import styles from './ApprovalsPage.module.css';

const DURATIONS = [7, 30, 90];

/**
 * Standing approval policies (ADR-0018): a person pre-authorizes before-execution
 * approvals of low-risk Work Orders for one company, for a bounded time.
 */
export function StandingPoliciesPanel() {
  const policies = useStandingApprovalPolicies();
  const companies = useCompanies();
  const create = useCreateStandingApprovalPolicy();
  const revoke = useRevokeStandingApprovalPolicy();
  const companyList = companies.data ?? [];
  const [companyKey, setCompanyKey] = useState('');
  const [days, setDays] = useState(30);
  const [note, setNote] = useState('');
  const effectiveCompany = companyKey || companyList[0]?.key || '';
  const list = policies.data ?? [];

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending || !effectiveCompany) return;
    create.mutate({ company_key: effectiveCompany, expires_in_days: days, note: note.trim() || null }, { onSuccess: () => setNote('') });
  };

  const error = create.isError ? formatProblemError(create.error) : revoke.isError ? formatProblemError(revoke.error) : null;

  return (
    <Panel
      title="Standing approval policies"
      description="Pre-authorize before-execution approvals so low-risk Work Orders move to Approved on their own. You stay the approver: every approval it makes names you and the policy."
    >
      <ul className={styles.policyRules} aria-label="What a standing policy can approve">
        <li>Only low-risk Work Orders of the chosen company, never security, financial, legal, health or privacy domains.</li>
        <li>Never a Work Order you requested yourself when independent review is required.</li>
        <li>Expires after at most 90 days, stops if you lose approval rights, and can be revoked at any time.</li>
      </ul>

      {list.length > 0 ? (
        <ul role="list" className={styles.policyList} aria-label="Standing approval policies">
          {list.map((policy) => (
            <li key={policy.id} className={styles.policyItem}>
              <div>
                <Badge tone={policy.active ? 'success' : 'outline'}>{policy.active ? 'Active' : policy.revoked_at ? 'Revoked' : 'Expired'}</Badge>{' '}
                <strong>{policy.company.name}</strong> · low risk · by {policy.created_by_display} · expires {formatDateTime(policy.expires_at)}
                {policy.note ? <div className={styles.policyNote}>{policy.note}</div> : null}
              </div>
              {policy.active ? (
                <Button variant="secondary" disabled={revoke.isPending} onClick={() => revoke.mutate(policy.id)}>
                  Revoke
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <form onSubmit={onSubmit} aria-label="Create standing approval policy" className={styles.policyForm}>
        <SelectField label="Company" value={effectiveCompany} onChange={(e) => setCompanyKey(e.target.value)}>
          {companyList.map((company) => (
            <option key={company.key} value={company.key}>
              {company.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Valid for" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
          {DURATIONS.map((d) => (
            <option key={d} value={d}>
              {d} days
            </option>
          ))}
        </SelectField>
        <div className={fieldStyles.field}>
          <label htmlFor="standing-policy-note" className={fieldStyles.label}>
            Note (optional)
          </label>
          <input
            id="standing-policy-note"
            className={fieldStyles.input}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. sandbox repositories"
          />
        </div>
        {error ? (
          <div className={styles.policyError} role="alert">
            <CircleAlert aria-hidden size={16} /> <strong>{error.title}</strong> {error.detail}
          </div>
        ) : null}
        <Button type="submit" variant="primary" disabled={create.isPending || !effectiveCompany}>
          <ShieldCheck aria-hidden size={15} /> {create.isPending ? 'Creating…' : 'Create policy'}
        </Button>
      </form>
    </Panel>
  );
}
