module Capabilities
  # One immutable aeos.agent-capability-profile/v1 document of an agent
  # (ADR-0029), appended whenever one of its skills changes status.
  class ProfileVersion < ApplicationRecord
    self.table_name = "agent_capability_profile_versions"

    include EnterpriseScoped

    SCHEMA = "capability/agent-capability-profile.v1.schema.json".freeze

    belongs_to :agent, class_name: "Workforce::Agent"
    belongs_to :created_by_principal, class_name: "Identity::Principal", optional: true

    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, uniqueness: { scope: :agent_id }
    validates :reason, presence: true, length: { maximum: 200 }
    validates :digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }
    validates :snapshot, presence: true
    validate { validate_same_enterprise(:agent, :created_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "agent capability profile versions are append-only" }

    def readonly? = persisted? || super
  end
end
