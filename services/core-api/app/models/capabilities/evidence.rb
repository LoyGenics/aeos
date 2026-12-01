module Capabilities
  # Append-only link from an agent skill to a concrete production record
  # (practice Work Order, agent run, sealed episode, lesson version, operational
  # outcome or regression) with the SHA-256 digest of the canonical facts read
  # from it (ADR-0029). synthetic_fixture and research data are never stored.
  class Evidence < ApplicationRecord
    self.table_name = "capability_evidence"

    include EnterpriseScoped

    KINDS = %w[practice_work_order agent_run episode lesson_version outcome regression].freeze
    PURPOSES = %w[practice operational knowledge].freeze

    belongs_to :agent_skill, class_name: "Capabilities::AgentSkill", inverse_of: :evidence
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true
    belongs_to :agent_run, class_name: "Execution::AgentRun", optional: true
    belongs_to :episode, class_name: "Experience::Episode", optional: true
    belongs_to :lesson_version, class_name: "Experience::LessonVersion", optional: true
    belongs_to :recorded_by_principal, class_name: "Identity::Principal", optional: true

    validates :kind, inclusion: { in: KINDS }
    validates :purpose, inclusion: { in: PURPOSES }
    validates :data_origin, inclusion: { in: %w[production], message: "must be production (synthetic_fixture and research data never count)" }
    validates :digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :facts, :recorded_at, presence: true
    validate { validate_same_enterprise(:agent_skill, :work_order, :agent_run, :episode, :lesson_version, :recorded_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "capability evidence is append-only" }

    def readonly? = persisted? || super
  end
end
