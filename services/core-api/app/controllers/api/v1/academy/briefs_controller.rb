module Api
  module V1
    module Academy
      # AI Academy briefs (ADR-0028): deterministic study material built from
      # verified inputs. Reading needs visibility of the company; rebuilding
      # needs manage rights on it.
      class BriefsController < BaseController
        INCLUDES = %i[company].freeze

        def index
          authorize ::Academy::Brief
          scope = policy_scope(::Academy::Brief).includes(INCLUDES)
          scope = scope.current unless ActiveModel::Type::Boolean.new.cast(params[:include_retired])
          if params[:company].present?
            scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
          end
          scope = scope.where(kind: params[:kind]) if ::Academy::Brief::KINDS.include?(params[:kind])
          now = Time.current
          briefs = scope.by_priority.order(version: :desc).limit(500).to_a
          names = AcademySerializer.target_names(briefs)
          render json: { data: briefs.map { AcademySerializer.brief(_1, now:, names:) } }
        end

        def show
          brief = policy_scope(::Academy::Brief).includes(INCLUDES).find(params[:id])
          authorize brief
          history = ::Academy::Brief.where(enterprise_id: brief.enterprise_id, company_id: brief.company_id, topic_key: brief.topic_key).order(version: :desc)
          render json: { data: AcademySerializer.brief_detail(brief, history:) }
        end

        def build
          authorize ::Academy::Brief, :build?
          company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: json_body["company_key"].to_s)
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key '#{json_body['company_key']}'") unless company

          authorize ::Academy::Brief.new(enterprise: current_principal.enterprise, company:), :build?
          result = ::Academy::BriefBuilder.build!(company:, principal: current_principal, actor: current_actor)
          render json: { data: AcademySerializer.build_result(result) }
        end
      end
    end
  end
end
