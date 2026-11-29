module Research
  # Locked, sealed experimental protocol record (Constitution §22–23).
  # Validates every manifest against experiment-manifest.v1.schema.json,
  # verifies its canonical JSON seal digest, and prevents manifest mutation
  # once locked.
  class Experiment < ApplicationRecord
    self.table_name = "research_experiments"

    include EnterpriseScoped

    TRACKS = %w[model_capability adaptive_agent organizational].freeze
    MODES = %w[end_to_end_evolution controlled_experience].freeze
    STATUSES = %w[draft locked running completed archived].freeze

    enum :track, TRACKS.index_by(&:itself), prefix: true, validate: true
    enum :evaluation_mode, MODES.index_by(&:itself), prefix: :mode, validate: true
    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true

    before_validation :sync_from_manifest

    validates :experiment_id, presence: true
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: [ :enterprise_id, :experiment_id ] }
    validates :manifest_digest, presence: true, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validate :manifest_conforms_to_contract_and_seal
    validate :manifest_immutable_once_locked, on: :update

    scope :newest_first, -> { order(created_at: :desc) }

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
  end
end
