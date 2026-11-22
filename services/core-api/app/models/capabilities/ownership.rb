module Capabilities
  # Temporal ownership of a capability by an org unit. Distinct from reporting
  # relationships and from work assignments.
  class Ownership < ApplicationRecord
    self.table_name = "capability_ownerships"

    include EnterpriseScoped

    enum :accountability, { owner: "owner", contributor: "contributor" }, validate: true

    belongs_to :capability, class_name: "Capabilities::Capability", inverse_of: :ownerships
    belongs_to :org_unit, class_name: "Organizations::OrgUnit", inverse_of: :capability_ownerships

    validates :valid_from, presence: true
    validate { validate_same_enterprise(:capability, :org_unit) }

    scope :current, -> { where(valid_to: nil) }
  end
end
