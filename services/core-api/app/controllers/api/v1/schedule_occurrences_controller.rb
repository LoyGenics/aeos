module Api
  module V1
    # The workflow worker's side of scheduled operations (ADR-0023): claim due
    # occurrences under a lease, fire Work Order templates, report failures.
    class ScheduleOccurrencesController < BaseController
      INCLUDES = [ :company, :work_order, { schedule: :company } ].freeze

      rescue_from Scheduling::Dispatcher::Error do |error|
        render_problem(:unprocessable_content, "schedule-occurrence-error", "Schedule occurrence rejected", detail: error.message)
      end
      rescue_from WorkManagement::Lifecycle::TransitionError do |error|
        render_problem(:unprocessable_content, "work-order-transition-invalid", "Scheduled Work Order rejected", detail: error.message)
      end

      def claim
        authorize Scheduling::Occurrence, :claim?
        body = json_body
        limit = body.fetch("limit", 5)
        lease_seconds = body.fetch("lease_seconds", 600)
        unless limit.is_a?(Integer) && limit.between?(1, 20) && lease_seconds.is_a?(Integer) && lease_seconds.between?(60, 3600)
          return render_problem(:unprocessable_content, "invalid-parameters", "limit must be an integer from 1 to 20 and lease_seconds from 60 to 3600")
        end

        claimed = Scheduling::Dispatcher.claim!(principal: current_principal, limit:, lease_seconds:, actor: current_actor)
        records = Scheduling::Occurrence.where(id: claimed.map(&:id)).includes(INCLUDES).order(:scheduled_for, :created_at)
        render json: { data: records.map { SchedulingSerializer.occurrence(_1) } }
      end

      def work_order
        occurrence = find_occurrence
        authorize occurrence, :process?
        fired = Scheduling::Dispatcher.fire_work_order!(occurrence:, principal: current_principal, attempt: attempt_param, actor: current_actor)
        render json: { data: SchedulingSerializer.occurrence(fired.reload) }
      end

      # Deterministic core-api operations (the expiry sweep, ADR-0024): the
      # worker only triggers them through an occurrence it leased.
      def run_operation
        occurrence = find_occurrence
        authorize occurrence, :run_operation?
        done = Scheduling::Dispatcher.run_operation!(occurrence:, principal: current_principal, attempt: attempt_param, actor: current_actor)
        render json: { data: SchedulingSerializer.occurrence(done.reload) }
      end

      def report_failure
        occurrence = find_occurrence
        authorize occurrence, :process?
        error = json_body["error"].to_s.strip
        return render_problem(:unprocessable_content, "invalid-parameters", "error is required") if error.blank?

        failed = Scheduling::Dispatcher.fail!(occurrence:, principal: current_principal, attempt: attempt_param, error:, actor: current_actor)
        render json: { data: SchedulingSerializer.occurrence(failed.reload) }
      end

      private

      def find_occurrence
        policy_scope(Scheduling::Occurrence).includes(INCLUDES).find(params[:id])
      end

      def attempt_param
        attempt = json_body["attempt"]
        raise Scheduling::Dispatcher::Error, "attempt must be a positive integer" unless attempt.is_a?(Integer) && attempt.positive?

        attempt
      end
    end
  end
end
