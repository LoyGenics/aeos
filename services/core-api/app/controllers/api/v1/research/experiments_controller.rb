module Api
  module V1
    module Research
      class ExperimentsController < BaseController
        rescue_from ::Research::ResultRecorder::Error do |error|
          render_problem(:unprocessable_content, "research-results-rejected", "Experiment results rejected", detail: error.message)
        end

        def index
          authorize ::Research::Experiment
          scope = policy_scope(::Research::Experiment).newest_first
          scope = scope.where(track: params[:track]) if params[:track].present?
          scope = scope.where(status: params[:status]) if params[:status].present?

          render json: { data: scope.map { IntelligenceSerializer.experiment(_1) } }
        end

        def create
          authorize ::Research::Experiment, :create?
          body = json_body
          manifest = body["manifest"]
          unless manifest.is_a?(Hash)
            return render_problem(:unprocessable_content, "invalid-parameters", "manifest object is required")
          end

          experiment = ::Research::Experiment.create!(
            enterprise: current_principal.enterprise,
            manifest:,
            results: body["results"].is_a?(Hash) ? body["results"] : {}
          )

          Governance::AuditEvent.record!(
            enterprise: current_principal.enterprise,
            action: "research.experiment_created",
            actor: current_actor,
            subject: experiment,
            subject_key: experiment.experiment_id,
            data: { version: experiment.version, track: experiment.track, status: experiment.status, manifest_digest: experiment.manifest_digest }
          )

          render json: { data: IntelligenceSerializer.experiment(experiment) }, status: :created
        end

        # Records the experiment-result.v1 document of an executed experiment (once; immutable afterwards).
        def record_results
          experiment = policy_scope(::Research::Experiment).find(params[:id])
          authorize experiment, :record_results?
          results = json_body["results"]
          unless results.is_a?(Hash)
            return render_problem(:unprocessable_content, "invalid-parameters", "results object is required")
          end

          ::Research::ResultRecorder.call(experiment:, results:, actor: current_actor)
          render json: { data: IntelligenceSerializer.experiment(experiment.reload) }
        end
      end
    end
  end
end
