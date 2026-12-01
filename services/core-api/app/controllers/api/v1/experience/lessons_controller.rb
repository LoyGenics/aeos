module Api
  module V1
    module Experience
      # Evidence-gated lesson lifecycle (ADR-0020). Business rules live in
      # ::Experience::LessonManager and Aeos::LessonGates; rejections return
      # their stable problem codes in `errors.problems`.
      class LessonsController < BaseController
        rescue_from ::Experience::LessonManager::Error do |error|
          render_problem(:unprocessable_content, "experience-lesson-error", "Experience lesson operation rejected",
                         detail: error.message, errors: error.problems.any? ? { "problems" => error.problems } : nil)
        end

        def index
          authorize ::Experience::Lesson
          scope = policy_scope(::Experience::Lesson).newest_first.includes(registry_item_version: :registry_item)
          scope = scope.where(status: params[:status]) if params[:status].present?
          scope = scope.where(distillation_level: params[:distillation_level]) if params[:distillation_level].present?

          # ADR-0040: the requesting Work Order must be visible (else 404, like its detail).
          work_order = params[:for_work_order].present? ? policy_scope(WorkManagement::WorkOrder).find_by!(key: params[:for_work_order].to_s) : nil

          lessons = scope.to_a
          reuse = ::Experience::LessonReuse.facts(lessons)
          lessons = lessons.reject { ::Experience::LessonReuse.work_order_refusal(reuse[_1.id], work_order) } if work_order
          counts = ::Experience::Lesson.open_contradiction_counts(lessons)
          evaluations = ::Experience::Lesson.latest_evaluations(lessons)
          render json: {
            data: lessons.map do |lesson|
              IntelligenceSerializer.lesson(lesson, open_contradiction_count: counts[lesson.id], latest_evaluation: evaluations[lesson.id], reuse: reuse[lesson.id])
            end
          }
        end

        def show
          lesson = policy_scope(::Experience::Lesson)
                   .includes({ registry_item_version: :registry_item }, :sources, :versions, :events, :outcomes, evaluations: :cases)
                   .find(params[:id])
          authorize lesson, :show?
          render json: { data: IntelligenceSerializer.lesson_detail(lesson, open_contradiction_count: lesson.open_contradiction_count) }
        end

        def create
          authorize ::Experience::Lesson, :create?
          body = json_body

          company = nil
          if body["company_key"].present?
            company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"])
            return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key") unless company
          end

          authorize ::Experience::Lesson.new(enterprise: current_principal.enterprise, company:), :create?

          lesson = ::Experience::LessonManager.create!(
            enterprise: current_principal.enterprise,
            company:,
            principal: current_principal,
            attributes: body.slice(
              "source_episode_id", "source_episode_ids", "key", "version", "distillation_level", "evidence_level", "data_origin",
              "title", "mechanism", "applicability", "limitations", "recommendation", "evaluation_evidence"
            )
          )
          render json: { data: serialize(lesson) }, status: :created
        end

        def transition
          lesson = find_lesson(:transition?)
          body = json_body
          to_status = body["to_status"].to_s.strip
          return render_problem(:unprocessable_content, "invalid-parameters", "to_status is required") if to_status.blank?

          updated = ::Experience::LessonManager.transition!(
            lesson:,
            to_status:,
            principal: current_principal,
            held_out_episode_ids: body["held_out_episode_ids"],
            registry_ref: body["registry_ref"],
            target_level: body["target_level"],
            reason: body["reason"],
            evaluation_evidence: body["evaluation_evidence"],
            promoted_registry_item_key: body["promoted_registry_item_key"],
            review_after_days: body["review_after_days"]
          )
          render json: { data: serialize(updated) }
        end

        def revise
          lesson = find_lesson(:revise?)
          body = json_body
          updated = ::Experience::LessonManager.revise!(lesson:, attributes: body.except("reason"), principal: current_principal, reason: body["reason"])
          render json: { data: serialize(updated) }
        end

        def rollback
          lesson = find_lesson(:rollback?)
          body = json_body
          return render_problem(:unprocessable_content, "invalid-parameters", "to_version must be an integer") unless body["to_version"].is_a?(Integer)

          updated = ::Experience::LessonManager.rollback!(lesson:, to_version: body["to_version"], principal: current_principal, reason: body["reason"])
          render json: { data: serialize(updated) }
        end

        def record_outcome
          lesson = find_lesson(:record_outcome?)
          body = json_body
          updated, outcome, decision = ApplicationRecord.transaction do
            recorded = ::Experience::LessonManager.record_outcome!(
              lesson:, agent_run_id: body["agent_run_id"], episode_id: body["episode_id"], principal: current_principal
            )
            # An outcome of a lesson a capability transfer delivered also counts for that transfer (ADR-0034).
            ::Capabilities::TransferMonitor.observe_lesson_outcome!(recorded[1])
            recorded
          end
          render json: { data: { outcome: IntelligenceSerializer.lesson_outcome(outcome), decision:, lesson: serialize(updated) } }, status: :created
        end

        def resolve_contradiction
          lesson = find_lesson(:resolve_contradiction?)
          contradiction = lesson.contradictions.find(params[:contradiction_id])
          resolved = ::Experience::LessonManager.resolve_contradiction!(contradiction:, principal: current_principal, note: json_body["note"])
          render json: { data: IntelligenceSerializer.lesson_contradiction(resolved) }
        end

        private

        def find_lesson(permission)
          lesson = policy_scope(::Experience::Lesson).find(params[:id])
          authorize lesson, permission
          lesson
        end

        def serialize(lesson)
          lesson.reload
          IntelligenceSerializer.lesson(lesson, open_contradiction_count: lesson.open_contradiction_count, latest_evaluation: lesson.latest_evaluation)
        end
      end
    end
  end
end
