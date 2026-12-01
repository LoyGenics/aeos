module Api
  module V1
    module Experience
      class EpisodesController < BaseController
        rescue_from ::Experience::EpisodeRecorder::Error do |error|
          errors = error.details ? { invariants: error.details.map { "#{_1[:code]}: #{_1[:message]}" } } : nil
          render_problem(:unprocessable_content, "experience-episode-invalid", "Experience episode rejected", detail: error.message, errors:)
        end
        rescue_from ::Experience::EpisodeRightsRecorder::Error do |error|
          render_problem(:unprocessable_content, "invalid-parameters", "Reuse consent rejected", detail: error.message)
        end

        def index
          authorize ::Experience::Episode
          scope = policy_scope(::Experience::Episode).newest_first.includes(:rights)
          scope = scope.where(work_order_id: params[:work_order_id]) if params[:work_order_id].present?
          scope = scope.where(outcome_status: params[:outcome_status]) if params[:outcome_status].present?
          scope = scope.where(data_origin: params[:data_origin]) if params[:data_origin].present?

          today = ::Experience::Episode.today
          render json: { data: scope.map { IntelligenceSerializer.episode(_1, today:) } }
        end

        # A person's reuse-consent decision (ADR-0040).
        def reuse_consent
          episode = policy_scope(::Experience::Episode).find(params[:id])
          authorize episode, :decide_reuse_consent?

          body = json_body
          unless [ true, false ].include?(body["granted"])
            return render_problem(:unprocessable_content, "invalid-parameters", "granted must be true or false")
          end

          ::Experience::EpisodeRightsRecorder.decide_consent!(episode:, granted: body["granted"], basis: body["basis"],
                                                              principal: current_principal, actor: current_actor)
          render json: { data: IntelligenceSerializer.episode(episode.reload) }
        end

        def create
          authorize ::Experience::Episode, :create?
          body = json_body
          payload = body["episode"]
          unless payload.is_a?(Hash)
            return render_problem(:unprocessable_content, "invalid-parameters", "episode object is required")
          end

          company = resolve_scope_company(payload["scope"])
          authorize ::Experience::Episode.new(enterprise: current_principal.enterprise, company:), :create?

          episode = ::Experience::EpisodeRecorder.record!(
            enterprise: current_principal.enterprise,
            payload:,
            actor: current_actor,
            company:
          )

          render json: { data: IntelligenceSerializer.episode(episode) }, status: :created
        end

        private

        def resolve_scope_company(scope)
          return nil unless scope.is_a?(Hash)

          if scope["company_id"].present?
            Organizations::Company.find_by(enterprise: current_principal.enterprise, id: scope["company_id"])
          elsif scope["company_key"].present?
            Organizations::Company.find_by(enterprise: current_principal.enterprise, key: scope["company_key"])
          end
        end
      end
    end
  end
end
