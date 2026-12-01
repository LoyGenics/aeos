module Api
  module V1
    # Business Analyst questions about a Work Order and the requester's answers
    # (ADR-0032). The workflow worker records questions from a completed analyst
    # run; people with transition rights answer them.
    class WorkOrderClarificationsController < BaseController
      ROW_INCLUDES = [ :answered_by, { asked_by_agent_run: :agent } ].freeze

      rescue_from WorkManagement::Clarifications::Error do |error|
        render_problem(:unprocessable_content, error.slug, "Clarification rejected", detail: error.message)
      end

      def index
        wo = find_work_order
        authorize wo, :show?

        rows = clarification_rows(wo)
        current = WorkManagement::Clarifications.current(wo).includes(ROW_INCLUDES).to_a
        policy = WorkManagement::WorkOrderPolicy.new(current_principal, wo)
        render json: {
          data: current.map { WorkManagementSerializer.clarification(_1, rows:, work_order: wo) },
          meta: {
            open_count: current.count { _1.answer.nil? },
            open_blocking_count: current.count { _1.answer.nil? && _1.blocking },
            blocked_for_clarification: WorkManagement::Clarifications.blocked_for_clarification?(wo),
            latest_answer_at: WorkManagement::Clarifications.latest_answer_at(wo)&.utc&.iso8601,
            can_answer: policy.answer_clarification? && WorkManagement::Clarification::ANSWERABLE_STATES.include?(wo.state)
          }
        }
      end

      def create
        wo = find_work_order
        authorize wo, :record_clarifications?

        body = json_body
        run = policy_scope(Execution::AgentRun).find_by(id: body["agent_run_id"].to_s)
        unless run
          return render_problem(:unprocessable_content, "invalid-parameters", "agent_run_id must identify a visible agent run")
        end

        recorded, created_count, omitted_count, digest = WorkManagement::Clarifications.record_questions!(
          work_order: wo, agent_run: run, analysis: body["requirements_analysis"], actor: current_actor
        )
        rows = clarification_rows(wo)
        ActiveRecord::Associations::Preloader.new(records: recorded, associations: ROW_INCLUDES).call
        render json: {
          data: recorded.map { WorkManagementSerializer.clarification(_1, rows:, work_order: wo) },
          meta: { created_count:, omitted_count:, analysis_digest: digest }
        }, status: created_count.positive? ? :created : :ok
      end

      def answer
        wo = find_work_order
        authorize wo, :answer_clarification?

        clarification = WorkManagement::Clarification.find_by!(enterprise_id: wo.enterprise_id, work_order_id: wo.id, id: params[:id].to_s)
        row = WorkManagement::Clarifications.answer!(clarification:, answer: json_body["answer"], principal: current_principal, actor: current_actor)
        ActiveRecord::Associations::Preloader.new(records: [ row ], associations: ROW_INCLUDES).call
        render json: { data: WorkManagementSerializer.clarification(row, rows: clarification_rows(wo), work_order: wo) }, status: :created
      end

      private

      def find_work_order
        policy_scope(WorkManagement::WorkOrder).find_by!(key: params[:work_order_key])
      end

      # Every revision of the Work Order's questions (history for each current one).
      def clarification_rows(wo)
        WorkManagement::Clarification.where(enterprise_id: wo.enterprise_id, work_order_id: wo.id)
                                     .includes(:answered_by).order(:sequence, :revision).to_a
      end
    end
  end
end
