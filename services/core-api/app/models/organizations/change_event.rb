module Organizations
  # Immutable history of structural changes (created / updated / retired /
  # reactivated). Organization Change Proposals (Milestone 8) will reference
  # these via organization_change_proposal_id.
  class ChangeEvent < ApplicationRecord
    self.table_name = "organization_change_events"

    include EnterpriseScoped

    belongs_to :blueprint_import, class_name: "Organizations::BlueprintImport", optional: true, inverse_of: :change_events

    validates :change_type, :subject_type, :subject_id, :subject_key, :occurred_at, presence: true

    def readonly?
      persisted? || super
    end
  end
end
