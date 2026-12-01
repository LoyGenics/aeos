module Capabilities
  # Append-only history of an agent skill: opening, evidence, assessments,
  # status changes and transfer decisions (ADR-0029).
  class SkillEvent < ApplicationRecord
    self.table_name = "agent_skill_events"

    include EnterpriseScoped

    TYPES = %w[opened evidence_recorded assessed transitioned transfer_imported transfer_decided transfer_quarantined transfer_rolled_back
               transfer_regression_detected].freeze

    belongs_to :agent_skill, class_name: "Capabilities::AgentSkill", inverse_of: :events
    belongs_to :actor_principal, class_name: "Identity::Principal", optional: true

    validates :event_type, inclusion: { in: TYPES }
    validates :actor_type, inclusion: { in: %w[human ai service system] }
    validates :occurred_at, presence: true
    validate { validate_same_enterprise(:agent_skill, :actor_principal) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "agent skill events are append-only" }

    def readonly? = persisted? || super

    def self.record!(skill:, event_type:, actor:, occurred_at:, from_status: nil, to_status: nil, reason: nil, data: {})
      create!(enterprise_id: skill.enterprise_id, agent_skill: skill, event_type:, from_status:, to_status:,
              actor_type: actor.type, actor_principal_id: actor.principal_id, reason:, data:, occurred_at:, created_at: occurred_at)
    end
  end
end
