module Workforce
  # Temporal occupancy of a position by an agent.
  class PositionAssignment < ApplicationRecord
    include EnterpriseScoped

    belongs_to :position, class_name: "Workforce::Position", inverse_of: :assignments
    belongs_to :agent, class_name: "Workforce::Agent", inverse_of: :assignments

    validates :started_at, presence: true
    validate { validate_same_enterprise(:position, :agent) }

    scope :current, -> { where(ended_at: nil) }

    def end!(at: Time.current)
      update!(ended_at: at)
    end
  end
end
