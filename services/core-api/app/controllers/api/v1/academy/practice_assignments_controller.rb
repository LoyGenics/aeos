module Api
  module V1
    module Academy
      class PracticeAssignmentsController < BaseController
        rescue_from ::Academy::PracticeAssignments::Error do |error|
          render_problem(:unprocessable_content, "academy-practice-assignment-invalid", "Practice assignment rejected", detail: error.message)
        end

        def index
          brief = find_brief
          authorize brief, :show?
          page, per_page = page_params
          scope = ::Academy::PracticeAssignment.where(enterprise_id: brief.enterprise_id, brief:)
          total = scope.count
          assignments = scope.includes(:brief, :learner, work_order: WorkOrdersController::SUMMARY_INCLUDES)
                             .order(created_at: :desc, id: :desc).offset((page - 1) * per_page).limit(per_page)
          render json: { data: assignments.map { AcademySerializer.practice_assignment(_1) }, meta: { page:, per_page:, total: } }
        end

        def create
          brief = find_brief
          authorize brief, :assign_practice?

          assignment, created = ::Academy::PracticeAssignments.create!(
            brief:, principal: current_principal, learner_scope: policy_scope(Workforce::Agent), body: json_body, actor: current_actor
          )
          render json: { data: AcademySerializer.practice_assignment(assignment) }, status: created ? :created : :ok
        end

        private

        def find_brief
          policy_scope(::Academy::Brief).find(params[:brief_id])
        end
      end
    end
  end
end
