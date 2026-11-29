module Evolution
  class OrganizationChangeProposalPolicy < ApplicationPolicy
    def index? = principal.any_access?

    def create?
      return can_manage_any_company? if record.is_a?(Class)
      return enterprise_admin? if record.company_id.nil? || record.proposal_type == "subsidiary_create"

      same_enterprise? && can_manage_company?(record.company_id)
    end

    def transition?
      return false unless same_enterprise?
      return enterprise_admin? if record.company_id.nil? || record.proposal_type == "subsidiary_create"

      can_manage_company?(record.company_id)
    end

    # Applying or reverting changes the real organization; the same people who
    # may move the proposal through its lifecycle may do it, subject to the
    # governance checks in Evolution::Interventions (human-only high impact,
    # independent reviews, approval by someone other than the proposer).
    def apply? = transition?
    def revert? = transition?

    # Anyone who can see the proposal may record their own independent review
    # (ADR-0024: a principal of the enterprise), except its proposer.
    def review?
      return false unless same_enterprise? && record.proposed_by_principal_id != principal.id

      visibility.enterprise_wide? || visibility.company_ids.include?(record.company_id)
    end

    class Scope < ApplicationPolicy::Scope
      def resolve
        base = scope.where(enterprise_id: principal.enterprise_id)
        return base if visibility.enterprise_wide?

        base.where(company_id: visibility.company_ids)
      end
    end
  end
end
