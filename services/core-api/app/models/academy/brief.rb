module Academy
  # One version of an AI Academy learning brief (ADR-0028): an
  # aeos.academy-brief/v1 document built deterministically from verified inputs
  # (radar entries, recorded advisories, lessons at status verified or above),
  # stored verbatim with its digest. Study material only (`authority` is always
  # data_only). One current version per topic and company; versions are
  # retired (superseded, source retired, stale), never deleted or edited.
  class Brief < ApplicationRecord
    self.table_name = "academy_briefs"

    include EnterpriseScoped

    KINDS = %w[security_advisory major_upgrade deprecation unmaintained verified_lesson].freeze
    RETIRED_REASONS = %w[superseded source_retired stale].freeze
    SCHEMA = "academy/academy-brief.v1.schema.json".freeze
    FRESH_DAYS = TechnologyRadar::Entry::FRESH_DAYS
    RETENTION_DAYS = TechnologyRadar::Entry::RETENTION_DAYS

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :generated_by, class_name: "Identity::Principal", foreign_key: :generated_by_principal_id
    belongs_to :superseded_by, class_name: "Academy::Brief", foreign_key: :superseded_by_brief_id, optional: true

    validates :topic_key, :title, :summary, :body_markdown, :priority_basis, :generated_at, presence: true
    validates :kind, inclusion: { in: KINDS }
    validates :version, numericality: { only_integer: true, greater_than_or_equal_to: 1 }
    validates :priority, numericality: { only_integer: true, in: 0..100 }
    validates :digest, :inputs_digest, format: { with: /\A[a-f0-9]{64}\z/ }
    validates :retired_reason, inclusion: { in: RETIRED_REASONS }, allow_nil: true
    validate { errors.add(:document, "must be data_only study material") unless document.is_a?(Hash) && document["authority"] == "data_only" }
    validate { validate_same_enterprise(:company, :generated_by, :superseded_by) }

    scope :current, -> { where(retired_at: nil) }
    scope :by_priority, -> { order(priority: :desc, topic_key: :asc) }

    # The document is immutable once stored; only the retirement columns change.
    before_update do
      immutable = %w[document digest inputs_digest topic_key kind version title summary body_markdown priority priority_basis
                     target_role_keys target_capability_keys evidence_observed_at generated_at]
      throw :abort if immutable.intersect?(changed)
    end

    def freshness(now = Time.current)
      return "retired" if retired_at
      return "fresh" if evidence_observed_at.nil? # lesson briefs: fresh while the lesson stays retrievable (else retired)

      now - evidence_observed_at <= FRESH_DAYS.days ? "fresh" : "stale"
    end

    def sources = document.fetch("sources", [])

    def targets = document.fetch("targets", { "roles" => [], "capabilities" => [] })
  end
end
