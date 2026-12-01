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

    # Packages whose document carries a lesson with one of these content digests.
    scope :carrying_lesson_content, lambda { |digests|
      next none if digests.empty?

      where("EXISTS (SELECT 1 FROM jsonb_array_elements(capability_packages.document -> 'lessons') AS lesson " \
            "WHERE lesson ->> 'content_digest' IN (?))", digests)
    }

    # sha256 of the canonical JSON of the document without its digest member.
    def self.digest_of(document)
      Aeos::CanonicalJson.digest(document.except("digest"))
    end

    def self.lesson_content_digests(document)
      Array(document["lessons"]).filter_map { _1["content_digest"] }.uniq
    end

    # Packages of the enterprise that are the same package as the document
    # (ADR-0029 QA2 amendment): an unsigned document can be re-signed after a
    # cosmetic change, so identity is its digest, its package_id, or any lesson
    # content it shares.
    def self.same_identity(enterprise_id, document)
      scope = where(enterprise_id:)
      matches = scope.where(digest: document["digest"]).or(scope.where(package_id: document["package_id"]))
      digests = lesson_content_digests(document)
      digests.any? ? matches.or(scope.carrying_lesson_content(digests)) : matches
    end
  end
end
