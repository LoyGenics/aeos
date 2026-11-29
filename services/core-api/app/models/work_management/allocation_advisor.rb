module WorkManagement
  # Suggests who should do work that needs given capabilities (ADR-0025): the
  # staffed candidates of Execution::CapabilityMatcher, ranked in-house first,
  # then owner before contributor, then by current workload — open Work Orders
  # the agent is responsible for plus the agent's active runs, both read from
  # persisted records. A candidate in another subsidiary is marked cross-company.
  # Suggestions are advice; nothing is assigned here.
  module AllocationAdvisor
    OPEN_STATES = (WorkOrder::STATES - %w[accepted delivered rejected cancelled]).freeze

    module_function

    def suggest(enterprise:, capability_keys:, visible_company_ids:, company: nil)
      matched = Execution::CapabilityMatcher.match(enterprise:, capability_keys:, visible_company_ids:)
      candidates = matched[:matches].flat_map { _1[:candidates] }
      agent_ids = candidates.map { _1.dig(:agent, :id) }.uniq
      unit_ids = Organizations::OrgUnit.where(enterprise:, key: candidates.map { _1.dig(:org_unit, :key) }.uniq).pluck(:key, :id).to_h

      open_by_agent = WorkOrder.where(enterprise:, responsible_agent_id: agent_ids, state: OPEN_STATES).group(:responsible_agent_id).count
      runs_by_agent = Execution::AgentRun.active.where(enterprise:, agent_id: agent_ids).group(:agent_id).count
      open_by_unit = WorkOrder.where(enterprise:, responsible_org_unit_id: unit_ids.values, state: OPEN_STATES).group(:responsible_org_unit_id).count

      suggestions = matched[:matches].map do |match|
        ranked = match[:candidates].map do |candidate|
          agent_id = candidate.dig(:agent, :id)
          candidate.merge(
            cross_company: company.present? && candidate.dig(:company, :key) != company.key,
            workload: {
              open_work_orders: open_by_agent.fetch(agent_id, 0),
              active_runs: runs_by_agent.fetch(agent_id, 0),
              org_unit_open_work_orders: open_by_unit.fetch(unit_ids[candidate.dig(:org_unit, :key)], 0)
            }
          )
        end
        ranked.sort_by! do |c|
          load = c[:workload]
          [ c[:cross_company] ? 1 : 0, c[:accountability] == "owner" ? 0 : 1,
            load[:open_work_orders] + load[:active_runs], load[:org_unit_open_work_orders], c.dig(:agent, :handle) ]
        end
        { capability: match[:capability], recommended: ranked.first, candidates: ranked }
      end

      { requested: matched[:requested], unmatched: matched[:unmatched], company_key: company&.key, suggestions: }
    end
  end
end
