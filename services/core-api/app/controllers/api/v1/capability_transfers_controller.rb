module Api
  module V1
    # Capability transfers (ADR-0029): detail, quarantine of the package for
    # the recipient company, and rollback of the recipient skill. Decisions are
    # made by people only (problem codes from Capabilities::Transfers).
    class CapabilityTransfersController < BaseController
      rescue_from ::Capabilities::SkillManager::Error do |error|
        render_problem(:unprocessable_content, "capability-rejected", "Capability operation rejected",
                       detail: error.message, errors: error.problems.any? ? { "problems" => error.problems } : nil)
      end

      def show
        transfer = find_transfer(:show?)
        render json: { data: CapabilitiesSerializer.transfer_detail(transfer) }
      end

      def quarantine
        transfer = find_transfer(:quarantine?)
        ::Capabilities::Transfers.quarantine!(transfer:, principal: current_principal, reason: json_body["reason"])
        render json: { data: CapabilitiesSerializer.transfer_detail(transfer.reload) }
      end

      def rollback
        transfer = find_transfer(:rollback?)
        ::Capabilities::Transfers.rollback!(transfer:, principal: current_principal, reason: json_body["reason"])
        render json: { data: CapabilitiesSerializer.transfer_detail(transfer.reload) }
      end

      private

      def find_transfer(permission)
        transfer = policy_scope(::Capabilities::Transfer)
                   .includes(*CapabilityPackagesController::TRANSFER_INCLUDES).find(params[:id])
        authorize transfer, permission
        transfer
      end
    end
  end
end
