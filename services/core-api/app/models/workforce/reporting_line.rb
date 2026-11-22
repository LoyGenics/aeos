module Workforce
  # Temporal "reports to" relationship between two positions. Closing a line
  # sets valid_to; lines are never deleted so historical chains of command can
  # be reconstructed.
  class ReportingLine < ApplicationRecord
    include EnterpriseScoped

    enum :relation, { solid: "solid", dotted: "dotted" }, validate: true
    enum :basis, { blueprint: "blueprint", derived: "derived", org_change: "org_change" }, prefix: true, validate: true

    belongs_to :position, class_name: "Workforce::Position", inverse_of: :reporting_lines
    belongs_to :manager_position, class_name: "Workforce::Position"

    validates :valid_from, presence: true
    validate { validate_same_enterprise(:position, :manager_position) }
    validate { errors.add(:manager_position, "cannot be the position itself") if position_id.present? && position_id == manager_position_id }

    scope :current, -> { where(valid_to: nil) }

    def close!(at: Time.current)
      update!(valid_to: at)
    end
  end
end
