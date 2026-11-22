module Organizations
  # One attempt to apply an organization blueprint. Kept forever as evidence of
  # which structure version was active when.
  class BlueprintImport < ApplicationRecord
    include EnterpriseScoped

    enum :status, { canonical: "canonical", derived: "derived", provisional: "provisional" }, prefix: true, validate: true
    enum :outcome, { applied: "applied", unchanged: "unchanged" }, prefix: true, validate: true

    belongs_to :imported_by, class_name: "Identity::Principal", foreign_key: :imported_by_principal_id, optional: true
    has_many :change_events, class_name: "Organizations::ChangeEvent", inverse_of: :blueprint_import

    validates :blueprint_key, :version, :source_sha256, presence: true
  end
end
