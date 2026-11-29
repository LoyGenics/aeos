module Api
  module V1
    module Evolution
      class ProposalsController < BaseController
        rescue_from ::Evolution::ProposalManager::Error do |error|
          render_problem(:unprocessable_content, "organization-proposal-error", "Organization change proposal rejected", detail: error.message)
        end
        rescue_from ::Evolution::InterventionApplier::Error do |error|
          render_problem(:unprocessable_content, "organization-change-not-applied", "Organization change could not be carried out",
                         detail: error.message, errors: error.details ? { governance: error.details } : nil)
        end

        def index
          authorize ::Evolution::OrganizationChangeProposal
          scope = policy_scope(::Evolution::OrganizationChangeProposal).includes(:approval, :applications).newest_first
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

        # Records the authenticated principal's own independent review.
        def reviews
          proposal = policy_scope(::Evolution::OrganizationChangeProposal).includes(:approval).find(params[:id])
          authorize proposal, :review?

          updated = ::Evolution::ProposalManager.record_review!(proposal:, principal: current_principal, review: json_body,
                                                                actor: current_actor)
          render json: { data: IntelligenceSerializer.proposal(updated) }, status: :created
        end

        # Carries out the authorized proposal's interventions on the organization.
        def apply
          proposal = policy_scope(::Evolution::OrganizationChangeProposal).includes(:approval).find(params[:id])
          authorize proposal, :apply?

          ::Evolution::InterventionApplier.apply!(proposal:, principal: current_principal)
          render json: { data: IntelligenceSerializer.proposal(proposal.reload) }
        end

        # Restores the structure that existed before the proposal was applied.
        def revert
          proposal = policy_scope(::Evolution::OrganizationChangeProposal).includes(:approval).find(params[:id])
          authorize proposal, :revert?

          ::Evolution::InterventionApplier.revert!(proposal:, principal: current_principal, reason: json_body["reason"])
          render json: { data: IntelligenceSerializer.proposal(proposal.reload) }
        end
      end
    end
  end
end
