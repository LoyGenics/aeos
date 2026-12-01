module Capabilities
  # A stored aeos.capability-package/v1 document (ADR-0029): exported here from
  # a verified or operational skill, or imported from another AEOS environment.
  # Append-only; one row per enterprise and digest.
  class Package < ApplicationRecord
    self.table_name = "capability_packages"

    include EnterpriseScoped

    SCHEMA = "capability/capability-package.v1.schema.json".freeze

    belongs_to :source_agent_skill, class_name: "Capabilities::AgentSkill", optional: true
    belongs_to :created_by_principal, class_name: "Identity::Principal"
    has_many :transfers, class_name: "Capabilities::Transfer", foreign_key: :capability_package_id, inverse_of: :package

    validates :origin, inclusion: { in: %w[exported imported] }
    validates :scope, inclusion: { in: Aeos::CapabilityGates::SCOPES }
    validates :digest, format: { with: Aeos::LessonGates::DIGEST_FORMAT }, uniqueness: { scope: :enterprise_id }
    validates :package_id, :document, :skill_key, presence: true
    validates :source_agent_skill, presence: true, if: -> { origin == "exported" }
    validate { validate_same_enterprise(:source_agent_skill, :created_by_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "capability packages are append-only" }

    def readonly? = persisted? || super

    # sha256 of the canonical JSON of the document without its digest member.
    def self.digest_of(document)
      Aeos::CanonicalJson.digest(document.except("digest"))
    end
  end
end
