module Execution
  # Real inter-agent interaction (handoff, review, consultation, escalation)
  # recorded from verified operational events. Used by World::ProjectionBuilder
  # without ever fabricating collaboration animations.
  class AgentInteraction < ApplicationRecord
    self.table_name = "agent_interactions"

    include EnterpriseScoped

    enum :kind, { handoff: "handoff", review: "review", consultation: "consultation", escalation: "escalation" }, prefix: true, validate: true

    belongs_to :work_order, class_name: "WorkManagement::WorkOrder"
    belongs_to :source_agent, class_name: "Workforce::Agent"
    belongs_to :target_agent, class_name: "Workforce::Agent"
    belongs_to :source_agent_run, class_name: "Execution::AgentRun", optional: true
    belongs_to :target_agent_run, class_name: "Execution::AgentRun", optional: true

    validates :started_event_id, :started_at, presence: true
    validate { validate_same_enterprise(:work_order, :source_agent, :target_agent, :source_agent_run, :target_agent_run) }
    validate :distinct_agents

    scope :active, -> { where(ended_at: nil) }

    private

    def distinct_agents
      return if source_agent_id.blank? || target_agent_id.blank?
      return unless source_agent_id == target_agent_id

      errors.add(:target_agent, "must differ from source agent")
    end
  end
end
