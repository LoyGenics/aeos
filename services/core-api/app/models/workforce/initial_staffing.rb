module Workforce
  # Creates one persistent AI employee identity for every vacant, active
  # position and assigns it. Idempotent: occupied positions are skipped, and an
  # existing unassigned agent whose handle matches the position is re-assigned
  # instead of duplicated.
  #
  # Agents are identities, not running processes: creating them consumes no
  # model tokens. Execution runtimes are started on demand in later milestones.
  class InitialStaffing
    Result = Data.define(:created, :reassigned, :already_staffed)

    def self.call(enterprise:, actor:)
      new(enterprise:, actor:).call
    end

    def initialize(enterprise:, actor:)
      @enterprise = enterprise
      @actor = actor
      @now = Time.current
    end

    def call
      counts = Hash.new(0)
      ApplicationRecord.transaction do
        occupied = PositionAssignment.current.where(enterprise: @enterprise).pluck(:position_id).to_set
        agents = Agent.where(enterprise: @enterprise).index_by(&:handle)
        assigned_agents = PositionAssignment.current.where(enterprise: @enterprise, primary: true).pluck(:agent_id).to_set

        Position.current.where(enterprise: @enterprise).includes(:org_unit).order(:key).each do |position|
          if occupied.include?(position.id)
            counts[:already_staffed] += 1
            next
          end

          agent = agents[position.key]
          if agent && !assigned_agents.include?(agent.id) && agent.status_active?
            counts[:reassigned] += 1
          elsif agent.nil?
            agent = Agent.create!(
              enterprise: @enterprise, handle: position.key, display_name: position.title, origin: "initial_staffing",
              profile: { "staffed_for_position" => position.key, "staffed_at" => @now.iso8601 }
            )
            counts[:created] += 1
          else
            next # handle taken by an agent that is busy or not active: leave the vacancy visible
          end
          PositionAssignment.create!(enterprise: @enterprise, position:, agent:, primary: true, started_at: @now)
        end

        if counts[:created].positive? || counts[:reassigned].positive?
          Governance::AuditEvent.record!(enterprise: @enterprise, action: "workforce.initial_staffing_completed", actor: @actor,
                                         subject_key: @enterprise.key, data: counts)
        end
      end
      Result.new(created: counts[:created], reassigned: counts[:reassigned], already_staffed: counts[:already_staffed])
    end
  end
end
