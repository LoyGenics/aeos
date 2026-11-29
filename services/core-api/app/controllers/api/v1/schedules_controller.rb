module Api
  module V1
    # Scheduled operations (ADR-0023): people with manage rights create, pause,
    # resume, cancel and run schedules; everyone who sees the company reads them
    # and their run history.
    class SchedulesController < BaseController
      INCLUDES = %i[company created_by].freeze
      BUDGET_FORMAT = /\A[0-9]{1,10}(\.[0-9]{1,2})?\z/

      rescue_from Scheduling::Schedules::Error do |error|
        render_problem(:unprocessable_content, "schedule-error", "Schedule change rejected", detail: error.message)
      end

      def index
        authorize Scheduling::Schedule
        scope = policy_scope(Scheduling::Schedule).includes(INCLUDES).newest_first
        scope = scope.where(status: params[:status]) if params[:status].present?
        if params[:company].present?
          scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
        end
        schedules = scope.limit(200).to_a
        committed = Scheduling::Schedule.budget_committed_by_id(schedules)
        render json: { data: schedules.map { SchedulingSerializer.schedule(_1, committed_usd: committed[_1.id]) } }
      end

      def show
        schedule = find_schedule
        authorize schedule
        render json: { data: detail(schedule) }
      end

      def create
        authorize Scheduling::Schedule, :create?
        body = json_body
        company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"].to_s)
        return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key '#{body['company_key']}'") unless company

        authorize Scheduling::Schedule.new(enterprise: current_principal.enterprise, company:, target_kind: body["target_kind"].to_s), :create?
        unless body["budget_limit_usd"].to_s.match?(BUDGET_FORMAT)
          return render_problem(:unprocessable_content, "invalid-parameters", "Invalid schedule", detail: "budget_limit_usd must be an amount in USD such as \"25.00\"")
        end
        unless body["target"].is_a?(Hash)
          return render_problem(:unprocessable_content, "invalid-parameters", "Invalid schedule", detail: "target must be an object")
        end

        schedule = Scheduling::Schedules.create!(company:, principal: current_principal, attributes: create_attributes(body), actor: current_actor)
        render json: { data: detail(schedule) }, status: :created
      end

      def pause
        lifecycle { |schedule| Scheduling::Schedules.pause!(schedule:, actor: current_actor) }
      end

      def resume
        lifecycle { |schedule| Scheduling::Schedules.resume!(schedule:, actor: current_actor) }
      end

      def cancel
        reason = json_body["reason"].to_s.strip.first(500)
        lifecycle { |schedule| Scheduling::Schedules.cancel!(schedule:, reason:, actor: current_actor) }
      end

      def run_now
        schedule = find_schedule
        authorize schedule, :manage?
        occurrence = Scheduling::Schedules.run_now!(schedule:, principal: current_principal, actor: current_actor)
        render json: { data: SchedulingSerializer.occurrence(occurrence) }, status: :created
      end

      def occurrences
        schedule = find_schedule
        authorize schedule, :show?
        page, per_page = page_params
        scope = schedule.occurrences.includes(:company, :work_order, schedule: :company).newest_first
        total = scope.count
        render json: {
          data: scope.offset((page - 1) * per_page).limit(per_page).map { SchedulingSerializer.occurrence(_1) },
          meta: { page:, per_page:, total: }
        }
      end

      private

      def find_schedule
        policy_scope(Scheduling::Schedule).includes(INCLUDES).find(params[:id])
      end

      def detail(schedule, now: Time.current)
        SchedulingSerializer.schedule_detail(schedule, now:, committed_usd: schedule.budget_committed_usd(now),
                                                       occurrence_counts: schedule.occurrences.group(:status).count)
      end

      def lifecycle
        schedule = find_schedule
        authorize schedule, :manage?
        render json: { data: detail(yield(schedule)) }
      end

      def create_attributes(body)
        attrs = body.slice(*Scheduling::Schedules::CREATE_ATTRIBUTES)
        attrs["event_filter"] = body["event_filter"] if body["event_filter"].is_a?(Hash)
        attrs["notify_on"] = Array(body["notify_on"]).map(&:to_s) if body.key?("notify_on")
        attrs
      end
    end
  end
end
