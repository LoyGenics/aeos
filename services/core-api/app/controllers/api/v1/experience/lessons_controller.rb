module Api
  module V1
    module Experience
      class LessonsController < BaseController
        rescue_from ::Experience::LessonManager::Error do |error|
          render_problem(:unprocessable_content, "experience-lesson-error", "Experience lesson operation rejected", detail: error.message)
        end

        def index
          authorize ::Experience::Lesson
          scope = policy_scope(::Experience::Lesson).newest_first
          scope = scope.where(status: params[:status]) if params[:status].present?
          scope = scope.where(distillation_level: params[:distillation_level]) if params[:distillation_level].present?

          render json: { data: scope.map { IntelligenceSerializer.lesson(_1) } }
        end

        def create
          authorize ::Experience::Lesson, :create?
          body = json_body

          company = nil
          if body["company_key"].present?
            company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"])
            unless company
              return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key")
            end
          end

          authorize ::Experience::Lesson.new(enterprise: current_principal.enterprise, company:), :create?

          lesson = ::Experience::LessonManager.create!(
            enterprise: current_principal.enterprise,
            company:,
            actor: current_actor,
            attributes: {
              "source_episode_id" => body["source_episode_id"],
              "key" => body["key"],
              "version" => body["version"] || 1,
              "distillation_level" => body["distillation_level"],
              "evidence_level" => body["evidence_level"],
              "title" => body["title"],
              "mechanism" => body["mechanism"],
              "applicability" => body["applicability"] || {},
              "limitations" => body["limitations"] || [],
              "evaluation_evidence" => body["evaluation_evidence"] || {}
            }
          )

          render json: { data: IntelligenceSerializer.lesson(lesson) }, status: :created
        end

        def transition
          lesson = policy_scope(::Experience::Lesson).find(params[:id])
          authorize lesson, :transition?

          body = json_body
          to_status = body["to_status"].to_s.strip
          if to_status.blank?
            return render_problem(:unprocessable_content, "invalid-parameters", "to_status is required")
          end

          updated = ::Experience::LessonManager.transition!(
            lesson:,
            to_status:,
            actor: current_actor,
            evaluation_evidence: body["evaluation_evidence"],
            promoted_registry_item_key: body["promoted_registry_item_key"]
          )
          render json: { data: IntelligenceSerializer.lesson(updated) }
        end
      end
    end
  end
end
