import type { SessionResponse } from '../api/types';

/**
 * What the signed-in principal's grants allow, for enabling forms only. The
 * Core API checks every rule again (people only, manage rights, independence);
 * a disabled form never replaces that check.
 */
export function canManageCompany(session: SessionResponse | null | undefined, companyKey: string | undefined): boolean {
  if (!session) return false;
  return session.grants.some(
    (grant) =>
      grant.role === 'enterprise_admin' ||
      (grant.role === 'company_manager' && grant.scope_type === 'company' && grant.scope_key === companyKey),
  );
}

/** Why this principal may not perform a person-only step on a company's record, or null. */
export function personManageReason(
  session: SessionResponse | null | undefined,
  company: { key: string; name: string } | null | undefined,
): string | null {
  if (!session) return 'Your session is not loaded.';
  if (session.principal.kind !== 'human') {
    return `Only a person can do this; ${session.principal.kind} principals never do.`;
  }
  if (!canManageCompany(session, company?.key)) {
    return `You need manage rights on ${company?.name ?? 'this company'} (company manager or enterprise administrator).`;
  }
  return null;
}
