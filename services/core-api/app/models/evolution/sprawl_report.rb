module Evolution
  # Read-only anti-sprawl report (C-14.5-01, ADR-0037): builds the snapshot that
  # Evolution::SprawlDetector (port of @aeos/intelligence detectSprawl) expects
  # from the organization tables of the companies the principal can see, and
  # states how every input was derived. Nothing is changed; acting on a finding
  # is an Organization Change Proposal (ADR-0024).
  #
  # Inputs, all recorded data:
  # - agents: active and suspended (as `idle`) agents with a current primary
  #   position; role key and responsibilities from the role; department = the
  #   position's org unit; manager = the occupant of the position's current solid
  #   reporting line.
  # - capabilities: the agent's skills at verified or operational (ADR-0029).
  #   Org-unit capability ownership is not used: every member of a unit would
  #   share it and look duplicated.
  # - utilization: share of the last 30 UTC days with at least one agent run
  #   started by the agent. No recorded run is utilization 0, which the detector
  #   reports as an underutilized agent; it is never estimated.
  # - departments: org units below the company root; management depth = levels
  #   below the root (a root child is 1).
  # - temporary teams: org units of kind temporary_team that are not retired;
  #   members are the agents currently assigned to their positions.
  module SprawlReport
    WINDOW_DAYS = 30

    module_function

    def call(enterprise:, company_ids:, now: Time.current)
      now = now.utc.change(usec: 0)
      units = Organizations::OrgUnit.where(enterprise:, company_id: company_ids).to_a
      by_id = units.index_by(&:id)
      assignments = Workforce::PositionAssignment.current.where(enterprise:, position_id: Workforce::Position.where(org_unit_id: by_id.keys).select(:id))
                                                 .includes(:agent, position: [ :role, :current_reporting_line ]).to_a
      occupant_by_position = assignments.to_h { [ _1.position_id, _1.agent_id ] }
      primary = assignments.select { _1.primary && _1.agent.status != "retired" }
      agent_ids = primary.map(&:agent_id)
      skills = Capabilities::AgentSkill.where(enterprise:, agent_id: agent_ids, status: Aeos::CapabilityGates::MONITORED_STATUSES)
                                       .pluck(:agent_id, :skill_key).group_by(&:first).transform_values { _1.map(&:last) }
      active_days = Execution::AgentRun.where(enterprise:, agent_id: agent_ids, started_at: (now - WINDOW_DAYS.days)...now)
                                       .group(:agent_id).distinct.count(Arel.sql("date_trunc('day', started_at AT TIME ZONE 'UTC')"))

      snapshot = {
        enterprise_id: enterprise.id,
        captured_at: now.iso8601,
        agents: primary.map do |assignment|
          position = assignment.position
          unit = by_id.fetch(position.org_unit_id)
          {
            id: assignment.agent_id, handle: assignment.agent.handle, enterprise_id: enterprise.id, company_id: unit.company_id,
            department_id: unit.id, role_key: position.role.key, capabilities: skills.fetch(assignment.agent_id, []),
            responsibilities: Array(position.role.responsibilities).map(&:to_s),
            utilization: (active_days.fetch(assignment.agent_id, 0) / WINDOW_DAYS.to_f).round(4),
            status: assignment.agent.status == "suspended" ? "idle" : "active",
            manager_id: occupant_by_position[position.current_reporting_line&.manager_position_id]
          }
        end,
        departments: units.reject { _1.kind == "company_root" }.map do |unit|
          { id: unit.id, company_id: unit.company_id, name: unit.name, management_depth: depth(unit, by_id),
            status: unit.retired_at || unit.lifecycle_state == "retired" ? "retired" : (unit.lifecycle_state == "merged" ? "merged" : "active") }
        end,
        temporary_teams: units.select { _1.kind == "temporary_team" && _1.retired_at.nil? && _1.lifecycle_state != "retired" }.map do |unit|
          { id: unit.id, company_id: unit.company_id, name: unit.name, expires_at: unit.expires_at.utc.iso8601,
            member_agent_ids: assignments.select { _1.position.org_unit_id == unit.id }.map(&:agent_id).uniq.sort,
            status: unit.expires_at <= now ? "expired" : "active" }
        end
      }
      SprawlDetector.call(snapshot).merge(
        window_days: WINDOW_DAYS,
        inputs: {
          utilization: "Share of the last #{WINDOW_DAYS} UTC days with at least one agent run started by the agent; no run is 0.",
          capabilities: "The agent's skills at verified or operational status (ADR-0029); agents without such skills are not compared.",
          responsibilities: "The responsibilities of the agent's role.",
          management_depth: "Levels of the org unit below its company root.",
          reporting_chain: "Current solid reporting lines between occupied positions."
        }
      )
    end

    def depth(unit, by_id)
      levels = 0
      node = unit
      while node.parent_id && (parent = by_id[node.parent_id]) && levels < Organizations::OrgUnit::MAX_DEPTH
        levels += 1
        node = parent
      end
      levels
    end
    private_class_method :depth
  end
end
