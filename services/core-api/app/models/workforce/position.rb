module Workforce
  # A seat in an org unit with a role. Reporting structure is defined between
  # positions (temporal ReportingLine rows); agents occupy positions through
  # temporal PositionAssignment rows.
  class Position < ApplicationRecord
    include EnterpriseScoped
    include Lifecycle

    belongs_to :org_unit, class_name: "Organizations::OrgUnit", inverse_of: :positions
    belongs_to :role, class_name: "Workforce::Role", inverse_of: :positions
    has_many :assignments, class_name: "Workforce::PositionAssignment", inverse_of: :position
    has_one :current_assignment, -> { where(ended_at: nil) }, class_name: "Workforce::PositionAssignment", inverse_of: :position
    has_one :occupant, through: :current_assignment, source: :agent
    has_many :reporting_lines, class_name: "Workforce::ReportingLine", inverse_of: :position
    has_one :current_reporting_line, -> { where(valid_to: nil, relation: "solid") }, class_name: "Workforce::ReportingLine", inverse_of: :position
    has_one :manager_position, through: :current_reporting_line, source: :manager_position

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :title, presence: true
    validate { validate_same_enterprise(:org_unit, :role) }

    scope :ordered, -> { order(:sort_order, :title) }

    def head?
      org_unit.head_position_id == id
    end
  end
end
