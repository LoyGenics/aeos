module Organizations
  # Immutable history of structural changes (created / updated / retired /
  # reactivated). Changes made by applying or reverting an Organization Change
  # Proposal reference it and the application record (ADR-0024).
  class ChangeEvent < ApplicationRecord
    self.table_name = "organization_change_events"

    include EnterpriseScoped

    belongs_to :blueprint_import, class_name: "Organizations::BlueprintImport", optional: true, inverse_of: :change_events
    belongs_to :change_application, class_name: "Evolution::ChangeApplication", foreign_key: :organization_change_application_id, optional: true

    validates :change_type, :subject_type, :subject_id, :subject_key, :occurred_at, presence: true

    def readonly?
      persisted? || super
    end
  end
end
