module Evolution
  # Ruby port of `detectSprawl` (@aeos/intelligence, packages/intelligence/src/
  # orgEvolution.ts, Constitution v3.0 §14.5; ADR-0037). Pure: it reads a
  # snapshot hash and returns findings; Evolution::SprawlReport builds the
  # snapshot from the organization tables. Same rules, thresholds and wording
  # as the TypeScript function, held to the same scenario in the tests:
  #
  # 1. underutilized_agent: utilization below the threshold (retire when 0 or idle).
  # 2. duplicate_capability: agents of one company with the same non-empty
  #    capability set across roles or departments, or with low average utilization.
  # 3. overlapping_role: agents of different roles whose responsibilities and
  #    capabilities overlap (Jaccard) at or above the threshold.
  # 4. expired_temporary_team: a temporary team past its expiry and not retired.
  # 5. excessive_management_layers: a department deeper than the limit, or an
  #    agent whose reporting chain is longer than the limit.
  module SprawlDetector
    TYPES = %w[duplicate_capability overlapping_role underutilized_agent expired_temporary_team excessive_management_layers].freeze
    DEFAULTS = { underutilization_threshold: 0.25, role_overlap_threshold: 0.7, max_management_layers: 3,
                 duplicate_capability_utilization_cap: 0.6 }.freeze

    module_function

    def call(snapshot, thresholds = {})
      limits = DEFAULTS.merge(thresholds.compact)
      under = limits[:underutilization_threshold]
      findings = []
      active = snapshot[:agents].select { _1[:enterprise_id] == snapshot[:enterprise_id] && _1[:status] != "retired" }

      active.each do |agent|
        next unless agent[:utilization] < under

        idle = agent[:utilization].zero? || agent[:status] == "idle"
        findings << finding("underutilized_agent", idle ? "high" : "medium", agent[:company_id], [ agent[:id] ],
                            "Agent #{agent[:handle]} (#{agent[:role_key]}) has utilization #{number(agent[:utilization])}, below threshold #{number(under)}",
                            idle ? "retire" : "reassign", { utilization: agent[:utilization], threshold: under })
      end

      active.group_by { _1[:company_id] }.each do |company_id, agents|
        agents.group_by { normalized(_1[:capabilities]).sort.join("|") }.each do |signature, group|
          next if signature.empty? || group.size < 2

          roles = group.map { _1[:role_key] }.uniq.size
          departments = group.map { _1[:department_id] }.uniq.size
          average = group.sum { _1[:utilization] } / group.size.to_f
          next unless roles > 1 || departments > 1 || average < limits[:duplicate_capability_utilization_cap]

          findings << finding("duplicate_capability", roles > 1 || average < under ? "high" : "medium", company_id, group.map { _1[:id] }.sort,
                              "#{group.size} agents duplicate capability set [#{signature}] across #{roles} role(s) and #{departments} department(s) " \
                              "with average utilization #{to_fixed(average, 2)}",
                              average < 0.5 ? "merge" : "reassign", { agent_count: group.size, distinct_roles: roles, average_utilization: average.round(4) })
        end

        agents.combination(2).each do |a, b|
          next if a[:role_key] == b[:role_key]

          overlap = jaccard(normalized(a[:responsibilities] + a[:capabilities]), normalized(b[:responsibilities] + b[:capabilities]))
          next unless overlap >= limits[:role_overlap_threshold]

          findings << finding("overlapping_role", overlap >= 0.85 ? "high" : "medium", company_id, [ a[:id], b[:id] ].sort,
                              "Roles \"#{a[:role_key]}\" (#{a[:id]}) and \"#{b[:role_key]}\" (#{b[:id]}) overlap by #{to_fixed(overlap * 100, 1)}%",
                              "merge", { overlap_ratio: overlap.round(4), threshold: limits[:role_overlap_threshold] })
        end
      end

      captured_at = Time.iso8601(snapshot[:captured_at])
      snapshot[:temporary_teams].each do |team|
        next if team[:status] == "retired"
        next unless team[:status] == "expired" || Time.iso8601(team[:expires_at]) <= captured_at

        findings << finding("expired_temporary_team", "high", team[:company_id], [ team[:id], *team[:member_agent_ids] ],
                            "Temporary team \"#{team[:name]}\" (#{team[:id]}) expired at #{team[:expires_at]} and has not been retired",
                            "dissolve_team", { expires_at: team[:expires_at], member_count: team[:member_agent_ids].size })
      end

      max_layers = limits[:max_management_layers]
      snapshot[:departments].each do |department|
        next unless department[:status] == "active" && department[:management_depth] > max_layers

        findings << finding("excessive_management_layers", department[:management_depth] > max_layers + 1 ? "high" : "medium",
                            department[:company_id], [ department[:id] ],
                            "Department \"#{department[:name]}\" (#{department[:id]}) has management depth #{department[:management_depth]}, " \
                            "exceeding limit #{max_layers}",
                            "flatten_hierarchy", { management_depth: department[:management_depth], max_management_layers: max_layers })
      end

      by_id = active.index_by { _1[:id] }
      active.each do |agent|
        depth = 0
        cursor = agent
        seen = Set[agent[:id]]
        while cursor && cursor[:manager_id] && !seen.include?(cursor[:manager_id])
          seen << cursor[:manager_id]
          depth += 1
          cursor = by_id[cursor[:manager_id]]
        end
        next unless depth > max_layers

        findings << finding("excessive_management_layers", "medium", agent[:company_id], [ agent[:id] ],
                            "Agent #{agent[:handle]} has reporting chain depth #{depth}, exceeding max management layers #{max_layers}",
                            "flatten_hierarchy", { reporting_chain_depth: depth, max_management_layers: max_layers })
      end

      {
        enterprise_id: snapshot[:enterprise_id],
        captured_at: snapshot[:captured_at],
        findings:,
        summary: {
          total_findings: findings.size,
          counts_by_type: TYPES.index_with { |type| findings.count { _1[:type] == type } },
          active_agent_count: active.size,
          average_utilization: active.empty? ? nil : (active.sum { _1[:utilization] } / active.size.to_f).round(4)
        },
        thresholds: limits
      }
    end

    def finding(type, severity, company_id, affected_ids, detail, action, metrics)
      { type:, severity:, company_id:, affected_ids:, detail:, recommended_action: action, metrics: }
    end

    def normalized(items)
      Set.new(Array(items).map { _1.to_s.strip.downcase }.reject(&:empty?))
    end

    def jaccard(a, b)
      return 0.0 if a.empty? || b.empty?

      intersection = (a & b).size
      union = a.size + b.size - intersection
      union.zero? ? 0.0 : intersection.to_f / union
    end

    # JavaScript prints 0.15 and 0 (not 0.15 and 0.0) in the detail text.
    def number(value)
      value == value.to_i ? value.to_i.to_s : value.to_s
    end

    # Number#toFixed: rounds the exact binary value, ties away from zero, so
    # 0.075 (stored as 0.07499...) prints 0.07 as in the TypeScript function.
    def to_fixed(value, digits)
      scaled = (value.to_r * (10**digits)).round(half: :up)
      whole, fraction = scaled.abs.divmod(10**digits)
      "#{'-' if scaled.negative?}#{whole}.#{fraction.to_s.rjust(digits, '0')}"
    end

    private_class_method :finding, :normalized, :jaccard, :number, :to_fixed
  end
end
