module Api
  module V1
    module Evolution
      class ProposalsController < BaseController
        rescue_from ::Evolution::ProposalManager::Error do |error|
          render_problem(:unprocessable_content, "organization-proposal-error", "Organization change proposal rejected", detail: error.message)
        end

        def index
          authorize ::Evolution::OrganizationChangeProposal
          scope = policy_scope(::Evolution::OrganizationChangeProposal).includes(:approval).newest_first
          scope = scope.where(state: params[:state]) if params[:state].present?

          render json: { data: scope.map { IntelligenceSerializer.proposal(_1) } }
        end

        def create
          authorize ::Evolution::OrganizationChangeProposal, :create?
          body = json_body
          payload = body["proposal"]
          unless payload.is_a?(Hash)
            return render_problem(:unprocessable_content, "invalid-parameters", "proposal object is required")
          end

          company = payload["company_id"].present? ? Organizations::Company.find_by(enterprise: current_principal.enterprise, id: payload["company_id"]) : nil
          candidate = ::Evolution::OrganizationChangeProposal.new(
            enterprise: current_principal.enterprise,
            company:,
            proposal_type: payload["proposal_type"]
          )
          authorize candidate, :create?

          proposal = ::Evolution::ProposalManager.create!(
            enterprise: current_principal.enterprise,
            payload:,
            actor: current_actor,
            principal: current_principal
          )
          render json: { data: IntelligenceSerializer.proposal(proposal) }, status: :created
        end

        def transition
          proposal = policy_scope(::Evolution::OrganizationChangeProposal).includes(:approval).find(params[:id])
          authorize proposal, :transition?

          body = json_body
          to_state = body["to_state"].to_s.strip
          if to_state.blank?
            return render_problem(:unprocessable_content, "invalid-parameters", "to_state is required")
          end

          updated = ::Evolution::ProposalManager.transition!(
            proposal:,
            to_state:,
            actor: current_actor,
            reviews: body["reviews"]
          )
          render json: { data: IntelligenceSerializer.proposal(updated) }
        end
      end
    end
  end
end
