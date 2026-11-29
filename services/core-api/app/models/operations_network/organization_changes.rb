module OperationsNetwork
  # Organization change history for replay over a date range (ADR-0026): the
  # immutable Organizations::ChangeEvent rows, oldest first, limited to the
  # subjects the principal may see. Company-scoped principals see changes to
  # their visible companies, those companies' org units and positions, change
  # proposals that name one of those companies, and every change applied by
  # such a proposal (ADR-0024); enterprise-level rows (the enterprise itself,
  # proposals without a company) need enterprise-wide visibility.
  class OrganizationChanges
    DEFAULT_PER_PAGE = 100
    MAX_PER_PAGE = 500

    def initialize(visibility:, from: nil, to: nil, company: nil)
      @visibility = visibility
      @from = from
      @to = to
      @company = company
    end

    def scope
      relation = Organizations::ChangeEvent.where(enterprise_id: @visibility.enterprise.id)
      relation = relation.where(occurred_at: @from..) if @from
      relation = relation.where(occurred_at: ..@to) if @to

      company_ids = @visibility.company_ids
      company_ids &= [ @company.id ] if @company
      return relation if @visibility.enterprise_wide? && @company.nil?

      proposal_ids = Evolution::OrganizationChangeProposal.where(company_id: company_ids).select(:id)
      relation.where(subject_type: "Organizations::Company", subject_id: company_ids)
              .or(relation.where(subject_type: "Organizations::OrgUnit", subject_id: Organizations::OrgUnit.where(company_id: company_ids).select(:id)))
              .or(relation.where(subject_type: "Workforce::Position",
                                 subject_id: Workforce::Position.joins(:org_unit).where(org_units: { company_id: company_ids }).select(:id)))
              .or(relation.where(subject_type: "Evolution::OrganizationChangeProposal", subject_id: proposal_ids))
              .or(relation.where(organization_change_proposal_id: proposal_ids))
    end

    def counts_by_change_type
      scope.group(:change_type).count.sort.to_h
    end
  end
end
