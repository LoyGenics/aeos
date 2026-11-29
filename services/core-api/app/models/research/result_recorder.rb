module Research
  # Records the experiment-result.v1 document of an executed experiment once
  # (validated by Research::Experiment) and appends an audit event. Used by the
  # API and by `bin/rails "aeos:research:import[bundle]"`.
  module ResultRecorder
    class Error < StandardError; end

    module_function

    def call(experiment:, results:, actor:)
      raise Error, "results must be an experiment-result.v1 object" unless results.is_a?(Hash) && results.present?

      experiment.with_lock do
        raise Error, "results are already recorded for #{experiment.experiment_id} v#{experiment.version}; they are immutable" if experiment.results_recorded?

        experiment.results = results
        experiment.save!
        Governance::AuditEvent.record!(
          enterprise: experiment.enterprise,
          action: "research.results_recorded",
          actor:,
          subject: experiment,
          subject_key: experiment.experiment_id,
          data: {
            version: experiment.version,
            manifest_digest: experiment.manifest_digest,
            results_digest: experiment.results.dig("seal", "digest"),
            evidence_class: experiment.results["evidence_class"],
            runs_executed: experiment.results.dig("summary", "runs_executed"),
            status: experiment.results.dig("analysis", "status")
          }
        )
      end
      experiment
    end
  end
end
