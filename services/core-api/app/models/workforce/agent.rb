module Workforce
  # Persistent AI employee identity (master prompt §8.1). Runtime executions are
  # separate, ephemeral records (Milestone 3+); ending a runtime never deletes
  # the identity, its history or its verified skills.
  class Agent < ApplicationRecord
    include EnterpriseScoped

    enum :status, { active: "active", suspended: "suspended", retired: "retired" }, prefix: true, validate: true
    enum :origin, { initial_staffing: "initial_staffing", org_change: "org_change", manual: "manual" }, prefix: true, validate: true

    has_many :assignments, class_name: "Workforce::PositionAssignment", inverse_of: :agent
    has_one :primary_assignment, -> { where(ended_at: nil, primary: true) }, class_name: "Workforce::PositionAssignment", inverse_of: :agent
    has_one :primary_position, through: :primary_assignment, source: :position

    validates :handle, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :display_name, presence: true
    validates :kind, inclusion: { in: %w[ai] }

    # Companies in which the agent currently holds a position (any assignment, not
    # only the primary one). Empty for an unassigned agent.
    def current_company_ids
      PositionAssignment.current.where(agent_id: id).joins(position: :org_unit).distinct.pluck("org_units.company_id")
    end
  end
end
