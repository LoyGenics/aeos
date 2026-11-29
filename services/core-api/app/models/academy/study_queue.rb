module Academy
  # Study queues per agent role, derived on read (ADR-0028); nothing is stored.
  #
  # For every role held by an active agent in a visible company, a current brief
  # of that company is queued when
  #   - it targets the role (directly or through a role-catalog alias), or one of
  #     the capabilities owned by the units where the role's positions sit
  #     (reason role_target);
  #   - it covers the capability of a capability gap whose owning unit staffs the
  #     role (reason capability_gap, from Evolution::CapabilityGapDetector);
  #   - and, additionally, when it was created or changed within the freshness
  #     window (reason radar_change).
  # Items are ordered capability gaps first, then recent changes, then priority.
  # Gaps no current brief covers are listed once per gap as research_needed, so
  # the topic is researched once rather than per agent.
  class StudyQueue
    def self.call(enterprise:, company_ids:, now: Time.current)
      new(enterprise:, company_ids:, now:).call
    end

    def initialize(enterprise:, company_ids:, now:)
      @enterprise = enterprise
      @company_ids = company_ids
      @now = now
    end

    def call
      companies = Organizations::Company.where(enterprise: @enterprise, id: @company_ids).order(:key).to_a
      briefs = Brief.current.where(enterprise: @enterprise, company_id: @company_ids).by_priority.to_a.group_by(&:company_id)
      gaps = Evolution::CapabilityGapDetector.call(enterprise: @enterprise, company_ids: @company_ids, now: @now)[:gaps]
      gaps_by_company = gaps.group_by { _1.dig(:company, :id) }
      load_staffing

      queues = companies.flat_map do |company|
        company_briefs = briefs.fetch(company.id, [])
        company_gaps = gaps_by_company.fetch(company.id, [])
        @roles_by_company.fetch(company.id, {}).values.sort_by { _1[:role].key }.map do |staffing|
          queue(company, staffing, company_briefs, company_gaps)
        end
      end
      {
        data: queues,
        meta: {
          generated_at: @now.utc.iso8601,
          capability_gaps_considered: gaps.size,
          research_needed: research_needed(companies, briefs, gaps_by_company),
          rules: {
            role_target: "the brief names the role (or a role it is an alias of), or a capability owned by a unit staffing the role",
            capability_gap: "the brief covers the capability of a gap owned by a unit staffing the role",
            radar_change: "the brief was created or changed within #{Brief::FRESH_DAYS} days",
            order: "capability gaps first, then recent changes, then brief priority",
            authority: "briefs are data_only study material; agents receive experience only through verified lessons (ADR-0019/0020)"
          }
        }
      }
    end

    private

    def load_staffing
      assignments = Workforce::PositionAssignment.current.where(enterprise: @enterprise)
                                                 .joins(:agent, position: :org_unit)
                                                 .merge(Workforce::Position.current)
                                                 .where(agents: { status: "active" }, org_units: { company_id: @company_ids })
                                                 .includes(:agent, position: %i[role org_unit]).to_a
      unit_ids = assignments.map { _1.position.org_unit_id }.uniq
      @capabilities_by_unit = Capabilities::Ownership.current.where(enterprise: @enterprise, org_unit_id: unit_ids).includes(:capability, :org_unit)
                                                     .group_by(&:org_unit_id)
      catalog = Workforce::Role.current.where(enterprise: @enterprise).to_a
      @alias_targets = catalog.each_with_object(Hash.new { |h, k| h[k] = [] }) { |role, map| Array(role.aliases).each { map[_1] << role.key } }
      @roles_by_company = assignments.group_by { _1.position.org_unit.company_id }.transform_values do |rows|
        rows.group_by { _1.position.role_id }.transform_values do |role_rows|
          role = role_rows.first.position.role
          units = role_rows.map { _1.position.org_unit }.uniq
          capabilities = units.flat_map { |unit| @capabilities_by_unit.fetch(unit.id, []).map { { key: _1.capability.key, unit_key: unit.key } } }.uniq { _1[:key] }
          { role:, agents: role_rows.map(&:agent).uniq.sort_by(&:handle), units:, capabilities:,
            match_keys: [ role.key, *@alias_targets[role.key] ].uniq }
        end
      end
    end

    def queue(company, staffing, briefs, gaps)
      unit_keys = staffing[:units].map(&:key)
      role_gaps = gaps.select { |gap| gap[:owning_units].any? { unit_keys.include?(_1[:key]) } }
      items = briefs.filter_map do |brief|
        reasons = []
        targeted = staffing[:match_keys] & brief.target_role_keys
        targeted.each do |key|
          basis = brief.targets["roles"].find { _1["key"] == key }&.fetch("basis")
          reasons << reason("role_target", "Targets role #{key}#{basis ? " (#{basis})" : ''}")
        end
        staffing[:capabilities].select { brief.target_capability_keys.include?(_1[:key]) }.each do |capability|
          reasons << reason("role_target", "Covers capability #{capability[:key]}, owned by #{capability[:unit_key]} where this role sits")
        end
        role_gaps.select { brief.target_capability_keys.include?(_1.dig(:capability, :key)) }.each do |gap|
          reasons << reason("capability_gap", "Covers capability gap #{gap[:id]} (#{gap[:kinds].join(', ')}): #{gap[:recommendation][:action]}", gap[:id])
        end
        next if reasons.empty?

        if brief.generated_at >= @now - Brief::FRESH_DAYS.days
          reasons << reason("radar_change", "#{brief.version == 1 ? 'New' : "Changed (version #{brief.version})"} since #{brief.generated_at.utc.to_date.iso8601}")
        end
        { brief_id: brief.id, topic_key: brief.topic_key, kind: brief.kind, title: brief.title, priority: brief.priority,
          freshness: brief.freshness(@now), reasons: }
      end
      ordered = items.sort_by do |item|
        [ item[:reasons].any? { _1[:kind] == "capability_gap" } ? 0 : 1, item[:reasons].any? { _1[:kind] == "radar_change" } ? 0 : 1, -item[:priority], item[:topic_key] ]
      end
      {
        company: Api::V1::OrganizationSerializer.company_ref(company),
        role: { key: staffing[:role].key, title: staffing[:role].title },
        agents: staffing[:agents].map { { handle: _1.handle, display_name: _1.display_name } },
        items: ordered
      }
    end

    def research_needed(companies, briefs, gaps_by_company)
      companies.flat_map do |company|
        covered = briefs.fetch(company.id, []).flat_map(&:target_capability_keys).to_set
        gaps_by_company.fetch(company.id, []).reject { covered.include?(_1.dig(:capability, :key)) }.map do |gap|
          unit_keys = gap[:owning_units].map { _1[:key] }
          roles = @roles_by_company.fetch(company.id, {}).values.select { |staffing| staffing[:units].any? { unit_keys.include?(_1.key) } }.map { _1[:role].key }.sort
          { gap_id: gap[:id], capability_key: gap.dig(:capability, :key), company_key: company.key, roles:,
            reason: "No current brief covers #{gap.dig(:capability, :key)} (#{gap[:kinds].join(', ')}); a verified lesson or radar finding on it would become one." }
        end
      end
    end

    def reason(kind, detail, gap_id = nil) = { kind:, detail: detail.first(500), gap_id: }
  end
end
