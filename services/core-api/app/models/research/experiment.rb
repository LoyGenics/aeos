module Research
  # Locked, sealed experimental protocol record (Constitution §22–23).
  # Validates every manifest against experiment-manifest.v1.schema.json,
  # verifies its canonical JSON seal digest, and prevents manifest mutation
  # once locked. Results are an experiment-result.v1 document bound to the
  # manifest by digest, consistent with its conditions, tasks and executor,
  # counted only from executed runs, and immutable once recorded (ADR-0027).
  class Experiment < ApplicationRecord
    self.table_name = "research_experiments"

    include EnterpriseScoped

    TRACKS = %w[model_capability adaptive_agent organizational].freeze
    MODES = %w[end_to_end_evolution controlled_experience].freeze
    STATUSES = %w[draft locked running completed archived].freeze
    RESULT_SCHEMA = "research/experiment-result.v1.schema.json".freeze
    EXECUTED_RUN_STATUSES = %w[completed engineer_unsuccessful].freeze

    enum :track, TRACKS.index_by(&:itself), prefix: true, validate: true
    enum :evaluation_mode, MODES.index_by(&:itself), prefix: :mode, validate: true
    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true

    before_validation :sync_from_manifest
    before_validation :complete_when_results_recorded

    validates :experiment_id, presence: true
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: [ :enterprise_id, :experiment_id ] }
    validates :manifest_digest, presence: true, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validate :manifest_conforms_to_contract_and_seal
    validate :manifest_immutable_once_locked, on: :update
    validate :results_conform_to_contract_and_manifest, if: :results_recorded?
    validate :results_immutable_once_recorded, on: :update

    scope :newest_first, -> { order(created_at: :desc) }

    def results_recorded?
      results.is_a?(Hash) && results.present?
    end

    private

    def sync_from_manifest
      return unless manifest.is_a?(Hash) && manifest.present?

      doc = manifest.deep_stringify_keys
      self.manifest = doc
      self.experiment_id = doc["experiment_id"] if doc["experiment_id"].present?
      self.version = doc["version"] if doc["version"].present?
      self.track = doc["track"] if doc["track"].present?
      self.evaluation_mode = doc["evaluation_mode"] if doc["evaluation_mode"].present?
      self.manifest_digest = doc.dig("seal", "digest") if doc.dig("seal", "digest").present?
      if doc["locked_at"].present?
        self.locked_at = Time.iso8601(doc["locked_at"]).utc
        self.status = "locked" if new_record? && status == "draft"
      end
    rescue ArgumentError
      # Invalid timestamp will be caught by JSON Schema validation below.
    end

    def complete_when_results_recorded
      self.status = "completed" if results_recorded? && %w[locked running].include?(status)
    end

    def manifest_conforms_to_contract_and_seal
      normalized = Aeos::Contracts.validate!("research/experiment-manifest.v1.schema.json", manifest)
      self.manifest = normalized

      expected_digest = Aeos::ExperienceInvariants.seal_digest(normalized)
      actual_digest = normalized.dig("seal", "digest")
      unless actual_digest == expected_digest
        errors.add(:manifest_digest, "seal mismatch: expected #{expected_digest}, got #{actual_digest}")
      end

      secret_problems = Aeos::ExperienceInvariants.scan_secrets(normalized, "experiment #{experiment_id}")
      secret_problems.each { |p| errors.add(:manifest, p.message) }
    rescue Aeos::Contracts::ValidationError => error
      errors.add(:manifest, error.message)
    end

    def manifest_immutable_once_locked
      return unless will_save_change_to_manifest? && status_in_database != "draft"

      errors.add(:manifest, "cannot be modified once experiment is #{status_in_database}")
    end

    def results_conform_to_contract_and_manifest
      doc = Aeos::Contracts.validate!(RESULT_SCHEMA, results)
      self.results = doc
      errors.add(:results, "seal mismatch") unless doc.dig("seal", "digest") == Aeos::ExperienceInvariants.seal_digest(doc)
      result_binding_problems(doc).each { errors.add(:results, _1) }
      result_run_problems(doc).each { errors.add(:results, _1) }
      Aeos::ExperienceInvariants.scan_secrets(doc, "experiment #{experiment_id} results").each { errors.add(:results, _1.message) }
    rescue Aeos::Contracts::ValidationError => error
      errors.add(:results, error.message)
    end

    # The result belongs to exactly this manifest and its declared executor.
    def result_binding_problems(doc)
      expected = {
        "experiment_id" => experiment_id, "manifest_version" => version, "manifest_digest" => manifest_digest,
        "track" => track, "evaluation_mode" => evaluation_mode
      }
      problems = expected.filter_map { |key, value| "#{key} #{doc[key].inspect} does not match the experiment (#{value.inspect})" unless doc[key] == value }
      dataset_digest = manifest.dig("dataset", "digest")
      problems << "dataset digest does not match the manifest" if dataset_digest.present? && doc.dig("dataset", "digest") != dataset_digest
      executor = manifest.dig("run_plan", "executor")
      if executor.nil?
        problems << "the manifest has no run_plan, so no runner could have produced results"
      elsif doc["evidence_class"] != (executor == "deterministic_fixture" ? "test_fixture" : "executed_live")
        problems << "evidence_class #{doc['evidence_class']} does not match the manifest executor #{executor}"
      end
      problems
    end

    # Runs use declared conditions and tasks; counts and oracle outcomes come only from executed runs.
    def result_run_problems(doc)
      conditions = Array(manifest["conditions"]).map { _1["key"] }
      tasks = Array(manifest.dig("dataset", "dev_task_ids")) + Array(manifest.dig("dataset", "held_out_task_ids"))
      runs = Array(doc["runs"])
      problems = runs.flat_map do |run|
        executed = EXECUTED_RUN_STATUSES.include?(run["status"])
        [
          ("run #{run['sequence']} uses undeclared condition #{run['condition']}" unless conditions.include?(run["condition"])),
          ("run #{run['sequence']} uses a task outside the dataset split: #{run['task_id']}" unless tasks.include?(run["task_id"])),
          ("run #{run['sequence']} (#{run['status']}) #{executed ? 'has no' : 'cannot have an'} oracle evaluation" unless run.dig("oracle", "evaluated") == executed)
        ].compact
      end
      summary = doc["summary"] || {}
      counts = {
        "runs_planned" => runs.size,
        "runs_executed" => runs.count { EXECUTED_RUN_STATUSES.include?(_1["status"]) },
        "runs_not_run" => runs.count { _1["status"] == "not_run" },
        "runs_harness_error" => runs.count { _1["status"] == "harness_error" }
      }
      problems + counts.filter_map { |key, count| "summary #{key} #{summary[key]} does not match the #{count} recorded runs" unless summary[key] == count }
    end

    def results_immutable_once_recorded
      return unless will_save_change_to_results?

      previous = results_in_database
      errors.add(:results, "are immutable once recorded") if previous.is_a?(Hash) && previous.present?
    end
  end
end
