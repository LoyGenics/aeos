module Evolution
  # Catalog of the structural interventions an Organization Change Proposal can
  # carry (organization-change-proposal.v1 `interventions`, ADR-0024): which
  # kinds each proposal type may use, which are high impact, and the governance
  # an application requires before it may change the real organization.
  module Interventions
    class Invalid < StandardError; end

    KINDS = %w[
      create_role create_position create_agent assign_agent transfer_agent create_temporary_team
      create_unit create_company merge_units retire_unit retire_position merge_positions
    ].freeze

    ALLOWED_BY_PROPOSAL_TYPE = {
      "temporary_specialist" => %w[create_position create_agent assign_agent],
      "temporary_team" => %w[create_temporary_team create_position create_agent assign_agent],
      "permanent_role" => %w[create_role create_position create_agent assign_agent transfer_agent],
      "department_create" => %w[create_unit create_role create_position create_agent assign_agent transfer_agent],
      "department_merge" => %w[merge_units merge_positions retire_position transfer_agent],
      "department_retire" => %w[retire_unit retire_position transfer_agent],
      "subsidiary_create" => %w[create_company create_unit create_role create_position create_agent assign_agent transfer_agent],
      "reassignment" => %w[assign_agent transfer_agent merge_positions retire_position]
    }.freeze

    # Temporary proposal types may only add structure that ends on its own.
    TEMPORARY_PROPOSAL_TYPES = %w[temporary_specialist temporary_team].freeze
    EXPIRING_KINDS = %w[create_position create_agent assign_agent].freeze

    # Reversible, bounded changes (Constitution §14.6 "low-risk changes within
    # delegated budgets"). Everything else is permanent structure: high impact.
    LOW_IMPACT_KINDS = %w[assign_agent transfer_agent create_temporary_team].freeze

    APPROVING_VERDICTS = %w[approve approve_with_conditions].freeze
    BLOCKING_VERDICTS = %w[reject request_changes].freeze
    MAX_EXPIRY = 365.days

    module_function

    def list(proposal_or_payload)
      payload = proposal_or_payload.respond_to?(:payload) ? proposal_or_payload.payload : proposal_or_payload
      Array((payload || {})["interventions"])
    end

    def impact_of(intervention)
      kind = intervention["kind"]
      return "low" if LOW_IMPACT_KINDS.include?(kind)
      return "low" if %w[create_position create_agent].include?(kind) && intervention["expires_at"].present?

      "high"
    end

    def impact(interventions)
      interventions.any? { impact_of(_1) == "high" } ? "high" : "low"
    end

    # Structural checks that need no database state; run when a proposal is
    # submitted and again before it is applied.
    def validate_for_type!(proposal_type, interventions)
      allowed = ALLOWED_BY_PROPOSAL_TYPE.fetch(proposal_type, [])
      ids = interventions.map { _1["id"] }
      raise Invalid, "intervention ids must be unique" if ids.uniq.size != ids.size

      interventions.each do |intervention|
        kind = intervention["kind"]
        unless allowed.include?(kind)
          raise Invalid, "#{intervention['id']}: #{kind} is not allowed in a #{proposal_type} proposal (allowed: #{allowed.join(', ')})"
        end
        if TEMPORARY_PROPOSAL_TYPES.include?(proposal_type) && EXPIRING_KINDS.include?(kind) && intervention["expires_at"].blank?
          raise Invalid, "#{intervention['id']}: #{kind} in a #{proposal_type} proposal must set expires_at"
        end
      end
      true
    end

    # Returns the reasons an application is not authorized (empty when it is).
    # The proposal's approval is the authorization; reviews are the independent
    # cross-functional assessments (Constitution §14.3). Agents never apply or
    # revert organizational change.
    def authorization_problems(proposal:, principal:, interventions:)
      problems = []
      impact = impact(interventions)
      problems << "AI principals cannot apply or revert organizational change" if principal.kind == "ai"
      problems << "high-impact changes must be applied by a human principal" if impact == "high" && principal.kind != "human"

      approval = proposal.approval
      if approval.nil? || !approval.status_approved?
        problems << "the proposal's approval must be approved"
      else
        if approval.resolved_by_principal_id.present? && approval.resolved_by_principal_id == proposal.proposed_by_principal_id
          problems << "the proposer cannot authorize their own proposal"
        end
        if impact == "high" || proposal.proposal_type == "subsidiary_create"
          problems << "high-impact changes require approval by a human principal" unless approval.resolved_by&.human?
          problems << "high-impact proposals must set human_authorization_required" unless proposal.human_authorization_required?
        end
      end

      problems.concat(review_problems(proposal:, impact:, interventions:))
      problems
    end

    # Counts only reviews recorded by the reviewers themselves
    # (ProposalManager.recorded_reviews); review entries in the proposal document
    # are claims written by whoever submitted them and never satisfy the gate.
    def review_problems(proposal:, impact:, interventions:)
      reviews = ProposalManager.recorded_reviews(proposal)
      principal_ids = Identity::Principal.where(enterprise_id: proposal.enterprise_id, id: reviews.map { _1["reviewer_id"] }).pluck(:id).to_set
      independent = reviews.select do |review|
        review["reviewer_id"] != proposal.proposed_by_principal_id && principal_ids.include?(review["reviewer_id"])
      end

      problems = []
      blocking = independent.select { BLOCKING_VERDICTS.include?(_1["verdict"]) }
      problems << "independent reviews reject or request changes (#{blocking.map { _1['reviewer_function'] }.uniq.join(', ')})" if blocking.any?

      approving = independent.select { APPROVING_VERDICTS.include?(_1["verdict"]) }
      functions = approving.map { _1["reviewer_function"] }.uniq
      reviewers = approving.map { _1["reviewer_id"] }.uniq
      required = impact == "high" ? 2 : 1
      if functions.size < required || reviewers.size < required
        problems << "#{impact}-impact changes need approving reviews from at least #{required} independent reviewer(s) " \
                    "in distinct functions who are principals of this enterprise and not the proposer"
      end
      if interventions.any? { _1["kind"] == "create_company" } && !functions.include?("holding_governance")
        problems << "creating a subsidiary requires an approving holding_governance review"
      end
      problems
    end

    def interventions_digest(interventions)
      Aeos::CanonicalJson.digest(interventions)
    end
  end
end
