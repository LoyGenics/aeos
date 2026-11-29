module Execution
  # Deterministic capability routing: resolves requested capability keys to
  # owning org units and currently staffed active AI employees within the
  # caller's visible companies. Unmatched capabilities are reported explicitly.
  module CapabilityMatcher
    module_function

    def match(enterprise:, capability_keys:, visible_company_ids:)
      keys = Array(capability_keys).map(&:to_s).map(&:strip).reject(&:blank?).uniq
      return { requested: [], matches: [], unmatched: [] } if keys.empty?

      capabilities = Capabilities::Capability.where(enterprise:, key: keys).index_by(&:key)
      ownerships = Capabilities::Ownership.current
                                          .where(enterprise:, capability_id: capabilities.values.map(&:id))
                                          .joins(:org_unit)
                                          .where(org_units: { company_id: visible_company_ids })
                                          .includes(org_unit: :company)
                                          .to_a

      unit_ids = ownerships.map(&:org_unit_id).uniq
      assignments = Workforce::PositionAssignment.current
                                                 .where(enterprise:)
                                                 .joins(:position, :agent)
                                                 .where(positions: { org_unit_id: unit_ids }, agents: { status: "active" })
                                                 .includes(:agent, position: :role)
                                                 .to_a
      assignments_by_unit = assignments.group_by { _1.position.org_unit_id }
      ownerships_by_cap = ownerships.group_by(&:capability_id)

      matches = []
      unmatched = []

      keys.each do |key|
        cap = capabilities[key]
        cap_ownerships = cap ? ownerships_by_cap.fetch(cap.id, []) : []
        if cap.nil? || cap_ownerships.empty?
          unmatched << key
          next
        end

        sorted_ownerships = cap_ownerships.sort_by { |o| [ o.accountability == "owner" ? 0 : 1, o.org_unit.key ] }
        candidates = sorted_ownerships.flat_map do |ownership|
          unit = ownership.org_unit
          assignments_by_unit.fetch(unit.id, []).sort_by { _1.agent.handle }.map do |assignment|
            {
              accountability: ownership.accountability,
              company: { key: unit.company.key, name: unit.company.name },
              org_unit: { key: unit.key, name: unit.name },
              agent: {
                id: assignment.agent.id,
                handle: assignment.agent.handle,
                display_name: assignment.agent.display_name,
                role_key: assignment.position.role.key
              }
            }
          end
        end

        if candidates.empty?
          unmatched << key
        else
          matches << {
            capability: { key: cap.key, name: cap.name, taxonomy_status: cap.taxonomy_status },
            candidates:
          }
        end
      end

      { requested: keys, matches:, unmatched: }
    end
  end
end
