module Api
  module V1
    class AuditEventsController < BaseController
      def index
        authorize Governance::AuditEvent
        limit = params.fetch(:limit, 50).to_i.clamp(1, 200)
        events = policy_scope(Governance::AuditEvent).order(occurred_at: :desc, id: :desc).limit(limit)
        if params[:before].present?
          before = Time.iso8601(params[:before]) rescue nil
          return render_problem(:unprocessable_content, "invalid-parameters", "before must be an ISO 8601 timestamp") unless before

          events = events.where(occurred_at: ...before)
        end
        render json: { data: events.map { GovernanceSerializer.audit_event(_1) } }
      end
    end
  end
end
