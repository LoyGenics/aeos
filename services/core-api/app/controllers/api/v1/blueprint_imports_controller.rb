module Api
  module V1
    class BlueprintImportsController < BaseController
      def index
        authorize Organizations::BlueprintImport
        imports = policy_scope(Organizations::BlueprintImport).includes(:imported_by).order(created_at: :desc).limit(100).to_a
        # System actors (seeds, rake tasks) have no principal; their name is on the audit record.
        actors = Governance::AuditEvent.where(enterprise_id: current_principal.enterprise_id,
                                              subject_type: Organizations::BlueprintImport.name, subject_id: imports.map(&:id))
                                       .pluck(:subject_id, :actor_display).to_h
        render json: { data: imports.map { GovernanceSerializer.blueprint_import(_1, actor_display: actors[_1.id]) } }
      end
    end
  end
end
