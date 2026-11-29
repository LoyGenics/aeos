module World
  # Builds contract-validated Living World scene definitions (world-scene.v1)
  # and anti-hallucination visual state projections (visual-state-projection.v1)
  # strictly from real enterprise topology, Concept A visual assets, and real
  # Execution::AgentRun / Execution::AgentInteraction evidence (ADR-0014).
  module ProjectionBuilder
    MANIFEST_PATH = Rails.root.join("../../design/assets/concept-a/manifest.json").expand_path
    LEVELS = %w[enterprise_world company_interior department_workspace agent_detail].freeze
    PORTRAIT_KEYS = %w[
      portrait-ceo
      portrait-business-analyst
      portrait-solution-architect
      portrait-security-engineer
      portrait-backend-engineer
      portrait-frontend-engineer
      portrait-qa-evaluator
      portrait-research-scientist
    ].freeze

    ROLE_PORTRAIT_RULES = [
      [ "portrait-ceo", /\b(ceo|chief|vp|director|executive|strategy|officer|head)\b/ ],
      [ "portrait-security-engineer", /\b(security|risk|compliance|audit|privacy|trust|sec)\b/ ],
      [ "portrait-qa-evaluator", /\b(qa|quality|test|evaluator|verification|reliability)\b/ ],
      [ "portrait-research-scientist", /\b(research|scientist|ml|ai|experiment|analytics|lab|data-scientist)\b/ ],
      [ "portrait-solution-architect", /\b(architect|staff|principal|platform|infra|sre|devops|cloud|systems?)\b/ ],
      [ "portrait-frontend-engineer", /\b(frontend|ui|ux|design|mobile|web|visual|illustrator|media|creative)\b/ ],
      [ "portrait-backend-engineer", /\b(backend|api|database|data-engineer|integration|engineer|developer)\b/ ],
      [ "portrait-business-analyst", /\b(analyst|product|requirements|project|operations|finance|legal|hr|marketing|sales|support)\b/ ]
    ].freeze

    EVENT_MAPPING_RULES = [
      { "event_type" => "agent_run.started", "target_visual_state" => "working", "requires_evidence" => true },
      { "event_type" => "agent_run.impact_predicted", "target_visual_state" => "working", "requires_evidence" => true },
      { "event_type" => "work_order.state_changed", "target_visual_state" => "reviewing", "requires_evidence" => true },
      { "event_type" => "work_order.blocked", "target_visual_state" => "blocked", "requires_evidence" => true }
    ].freeze

    module_function

    def asset_manifest_data
      @asset_manifest_data ||= JSON.parse(MANIFEST_PATH.read).freeze
    end

    def portrait_for_role(role_key)
      key = role_key.to_s.downcase
      ROLE_PORTRAIT_RULES.each do |asset_key, pattern|
        return asset_key if pattern.match?(key.tr("._-", " "))
      end
      index = Digest::SHA256.hexdigest(key).hex % PORTRAIT_KEYS.size
      PORTRAIT_KEYS[index]
    end

    def build_scene(enterprise:, level:, visible_company_ids:, company_key: nil, org_unit_key: nil)
      level = level.to_s
      raise ArgumentError, "invalid level '#{level}'" unless LEVELS.include?(level)

      manifest = compiled_asset_manifest
      companies = Organizations::Company.where(enterprise:, id: visible_company_ids).ordered.to_a

      scope_hash = {
        "enterprise_id" => enterprise.id,
        "company_id" => nil,
        "company_key" => nil,
        "org_unit_id" => nil,
        "org_unit_key" => nil
      }
      locations = []
      characters = []
      template_key = "concept-a-#{level.tr('_', '-')}"

      case level
      when "enterprise_world"
        locations = companies.each_with_index.map do |company, idx|
          {
            "location_id" => "loc-company-#{company.key}",
            "entity_type" => company.holding? ? "holding" : "company",
            "entity_id" => company.id,
            "entity_key" => company.key,
            "label" => company.name,
            "template_key" => "enterprise-world-stage",
            "coords" => { "x" => (idx % 4) * 320, "y" => (idx / 4) * 240, "z" => 0 },
            "bounds" => { "width" => 280, "height" => 200 }
          }
        end
        characters = build_characters(enterprise:, company_ids: companies.map(&:id), location_by_agent: ->(unit) { "loc-company-#{unit.company.key}" })
      when "company_interior"
        raise ArgumentError, "company_key is required for company_interior level" if company_key.blank?

        company = Organizations::Company.where(enterprise:, id: visible_company_ids).find_by!(key: company_key)
        scope_hash["company_id"] = company.id
        scope_hash["company_key"] = company.key

        units = company.org_units.where.not(lifecycle_state: "retired").ordered.to_a
        locations = units.each_with_index.map do |unit, idx|
          {
            "location_id" => "loc-unit-#{unit.key}",
            "entity_type" => "org_unit",
            "entity_id" => unit.id,
            "entity_key" => unit.key,
            "label" => unit.name,
            "template_key" => "software-interior-stage",
            "coords" => { "x" => (idx % 4) * 280, "y" => (idx / 4) * 200, "z" => 0 },
            "bounds" => { "width" => 240, "height" => 160 }
          }
        end
        characters = build_characters(enterprise:, company_ids: [ company.id ], location_by_agent: ->(unit) { "loc-unit-#{unit.key}" })
      when "department_workspace"
        raise ArgumentError, "org_unit_key is required for department_workspace level" if org_unit_key.blank?

        unit_scope = Organizations::OrgUnit.where(enterprise:, company_id: visible_company_ids)
        if company_key.present?
          company = Organizations::Company.where(enterprise:, id: visible_company_ids).find_by!(key: company_key)
          unit_scope = unit_scope.where(company:)
        end
        unit = unit_scope.includes(:company).find_by!(key: org_unit_key)
        scope_hash["company_id"] = unit.company_id
        scope_hash["company_key"] = unit.company.key
        scope_hash["org_unit_id"] = unit.id
        scope_hash["org_unit_key"] = unit.key

        positions = unit.positions.where.not(lifecycle_state: "retired").order(:sort_order, :key).to_a
        locations = [
          {
            "location_id" => "loc-unit-#{unit.key}",
            "entity_type" => "org_unit",
            "entity_id" => unit.id,
            "entity_key" => unit.key,
            "label" => unit.name,
            "template_key" => "software-interior-stage",
            "coords" => { "x" => 0, "y" => 0, "z" => 0 },
            "bounds" => { "width" => 1376, "height" => 768 }
          }
        ]
        positions.each_with_index do |position, idx|
          locations << {
            "location_id" => "loc-ws-#{position.key}",
            "entity_type" => "workstation",
            "entity_id" => position.id,
            "entity_key" => position.key,
            "label" => position.title,
            "template_key" => "software-interior-stage",
            "coords" => { "x" => 120 + (idx % 4) * 260, "y" => 120 + (idx / 4) * 180, "z" => 1 },
            "bounds" => { "width" => 180, "height" => 120 }
          }
        end
        characters = build_characters(
          enterprise:,
          company_ids: [ unit.company_id ],
          org_unit_id: unit.id,
          location_by_agent: ->(_unit, position) { "loc-ws-#{position.key}" }
        )
      when "agent_detail"
        target_company_ids =
          if company_key.present?
            company = Organizations::Company.where(enterprise:, id: visible_company_ids).find_by!(key: company_key)
            scope_hash["company_id"] = company.id
            scope_hash["company_key"] = company.key
            [ company.id ]
          else
            companies.map(&:id)
          end
        target_companies = companies.select { target_company_ids.include?(_1.id) }
        locations = target_companies.each_with_index.map do |company, idx|
          {
            "location_id" => "loc-company-#{company.key}",
            "entity_type" => company.holding? ? "holding" : "company",
            "entity_id" => company.id,
            "entity_key" => company.key,
            "label" => company.name,
            "template_key" => "enterprise-world-stage",
            "coords" => { "x" => idx * 320, "y" => 0, "z" => 0 },
            "bounds" => { "width" => 280, "height" => 200 }
          }
        end
        characters = build_characters(enterprise:, company_ids: target_company_ids, location_by_agent: ->(unit) { "loc-company-#{unit.company.key}" })
      end

      scene = {
        "schema" => "aeos.world-scene/v1",
        "scene_id" => SecureRandom.uuid_v7,
        "version" => "1.0.0",
        "level" => level,
        "visual_direction" => asset_manifest_data.fetch("visual_direction"),
        "template_key" => template_key,
        "scope" => scope_hash,
        "asset_manifest" => manifest,
        "locations" => locations,
        "characters" => characters,
        "data_origin" => "production"
      }

      Aeos::Contracts.validate!("world/world-scene.v1.schema.json", scene)
    end

    def build_projection(enterprise:, visible_company_ids:, staleness_threshold_seconds: 120, now: Time.current)
      now_utc = now.utc.change(usec: 0)
      threshold = [ Integer(staleness_threshold_seconds), 5 ].max

      assignments = Workforce::PositionAssignment.current
                                                 .where(enterprise:, primary: true)
                                                 .joins(position: :org_unit)
                                                 .where(org_units: { company_id: visible_company_ids })
                                                 .includes(:agent, position: { org_unit: :company })
                                                 .to_a
      visible_agents = assignments.map(&:agent).select(&:status_active?).uniq(&:id).sort_by(&:handle)
      assignment_by_agent = assignments.index_by(&:agent_id)
      visible_agent_ids = visible_agents.map(&:id)

      latest_runs_by_agent = {}
      if visible_agent_ids.any?
        Execution::AgentRun.where(enterprise:, agent_id: visible_agent_ids)
                           .includes(:work_order)
                           .order(created_at: :desc)
                           .each do |run|
          latest_runs_by_agent[run.agent_id] ||= run
        end
      end

      active_interactions = Execution::AgentInteraction.active
                                                       .where(enterprise:, source_agent_id: visible_agent_ids, target_agent_id: visible_agent_ids)
                                                       .includes(:work_order)
                                                       .order(started_at: :desc)
                                                       .to_a
      collaborating_agent_ids = active_interactions.flat_map { [ _1.source_agent_id, _1.target_agent_id ] }.to_set

      any_stale = false
      projected_agents = visible_agents.map do |agent|
        unit = assignment_by_agent[agent.id]&.position&.org_unit
        location_id = unit ? "loc-unit-#{unit.key}" : nil
        run = latest_runs_by_agent[agent.id]

        project_agent(agent, run, location_id:, collaborating: collaborating_agent_ids.include?(agent.id), now_utc:, threshold:).tap do |entry|
          any_stale = true if entry["evidence_stale"]
        end
      end

      has_active_agent = projected_agents.any? { %w[running review].include?(_1["operational_state"]) }

      projected_interactions = active_interactions.map do |interaction|
        {
          "interaction_id" => interaction.id,
          "source_agent_id" => interaction.source_agent_id,
          "target_agent_id" => interaction.target_agent_id,
          "work_order_id" => interaction.work_order_id,
          "kind" => interaction.kind,
          "started_event_id" => interaction.started_event_id,
          "started_at" => interaction.started_at.utc.change(usec: 0).iso8601,
          "active" => has_active_agent
        }
      end

      latest_event_id = Governance::OutboxEvent.where(enterprise:).order(occurred_at: :desc).pick(:id)
      projection = {
        "schema" => "aeos.visual-state-projection/v1",
        "enterprise_id" => enterprise.id,
        "projected_at" => now_utc.iso8601,
        "stream_cursor" => latest_event_id,
        "stream_health" => any_stale ? "degraded" : "connected",
        "staleness_threshold_seconds" => threshold,
        "data_origin" => "production",
        "demo_banner_required" => false,
        "agents" => projected_agents,
        "interactions" => projected_interactions,
        "event_mapping_rules" => EVENT_MAPPING_RULES
      }

      Aeos::Contracts.validate!("world/visual-state-projection.v1.schema.json", projection)
    end

    def compiled_asset_manifest
      raw = asset_manifest_data
      version = raw.fetch("manifest_version")
      license = raw.fetch("license")
      provenance = raw.fetch("provenance")
      assets = raw.fetch("assets").map do |asset|
        {
          "asset_key" => asset.fetch("asset_key"),
          "kind" => asset.fetch("kind"),
          "path" => asset.fetch("path"),
          "version" => version,
          "license" => license,
          "provenance" => provenance,
          "dimensions" => asset.fetch("dimensions"),
          "lod_levels" => asset.fetch("lod_levels")
        }
      end

      {
        "version" => version,
        "digest" => Aeos::CanonicalJson.digest(assets),
        "assets" => assets
      }
    end
    private_class_method :compiled_asset_manifest

    def build_characters(enterprise:, company_ids:, location_by_agent:, org_unit_id: nil)
      scope = Workforce::PositionAssignment.current
                                           .where(enterprise:, primary: true)
                                           .joins(:agent, position: :org_unit)
                                           .where(agents: { status: "active" }, org_units: { company_id: company_ids })
                                           .includes(:agent, position: [ :role, { org_unit: :company } ])
      scope = scope.where(positions: { org_unit_id: }) if org_unit_id.present?

      scope.to_a.sort_by { _1.agent.handle }.map do |assignment|
        agent = assignment.agent
        position = assignment.position
        unit = position.org_unit
        role_key = position.role.key
        portrait_key = portrait_for_role(role_key)
        home_location = location_by_agent.arity == 2 ? location_by_agent.call(unit, position) : location_by_agent.call(unit)

        {
          "agent_id" => agent.id,
          "agent_handle" => agent.handle,
          "display_name" => agent.display_name,
          "role_key" => role_key,
          "character_asset_key" => portrait_key,
          "portrait_asset_key" => portrait_key,
          "home_location_id" => home_location,
          "accessible_label" => "#{agent.display_name} (#{position.role.title}, #{unit.name})"
        }
      end
    end
    private_class_method :build_characters

    def project_agent(agent, run, location_id:, collaborating:, now_utc:, threshold:)
      if run.nil?
        return {
          "agent_id" => agent.id,
          "agent_handle" => agent.handle,
          "operational_state" => "no_activity_recorded",
          "visual_state" => "idle",
          "active_work_order_id" => nil,
          "active_execution_id" => nil,
          "last_evidence_event_id" => nil,
          "last_evidence_at" => nil,
          "evidence_stale" => false,
          "location_id" => location_id
        }
      end

      evidence_time = (run.heartbeat_at || run.ended_at || run.started_at || run.created_at)&.utc&.change(usec: 0)
      evidence_iso = evidence_time&.iso8601
      evidence_id = run.last_evidence_event_id

      if run.active?
        stale = evidence_time.nil? || (now_utc - evidence_time) > threshold || evidence_id.nil?
        if stale
          {
            "agent_id" => agent.id,
            "agent_handle" => agent.handle,
            "operational_state" => "stale",
            "visual_state" => "stale",
            "active_work_order_id" => run.work_order_id,
            "active_execution_id" => run.id,
            "last_evidence_event_id" => evidence_id,
            "last_evidence_at" => evidence_iso,
            "evidence_stale" => true,
            "location_id" => location_id
          }
        elsif run.work_order.state_review?
          {
            "agent_id" => agent.id,
            "agent_handle" => agent.handle,
            "operational_state" => "review",
            "visual_state" => "reviewing",
            "active_work_order_id" => run.work_order_id,
            "active_execution_id" => run.id,
            "last_evidence_event_id" => evidence_id,
            "last_evidence_at" => evidence_iso,
            "evidence_stale" => false,
            "location_id" => location_id
          }
        else
          {
            "agent_id" => agent.id,
            "agent_handle" => agent.handle,
            "operational_state" => "running",
            "visual_state" => collaborating ? "collaborating" : "working",
            "active_work_order_id" => run.work_order_id,
            "active_execution_id" => run.id,
            "last_evidence_event_id" => evidence_id,
            "last_evidence_at" => evidence_iso,
            "evidence_stale" => false,
            "location_id" => location_id
          }
        end
      elsif run.status_blocked? && evidence_id.present? && evidence_iso.present?
        {
          "agent_id" => agent.id,
          "agent_handle" => agent.handle,
          "operational_state" => "blocked",
          "visual_state" => "blocked",
          "active_work_order_id" => run.work_order_id,
          "active_execution_id" => run.id,
          "last_evidence_event_id" => evidence_id,
          "last_evidence_at" => evidence_iso,
          "evidence_stale" => false,
          "location_id" => location_id
        }
      else
        {
          "agent_id" => agent.id,
          "agent_handle" => agent.handle,
          "operational_state" => "idle",
          "visual_state" => "idle",
          "active_work_order_id" => nil,
          "active_execution_id" => nil,
          "last_evidence_event_id" => evidence_id,
          "last_evidence_at" => evidence_iso,
          "evidence_stale" => false,
          "location_id" => location_id
        }
      end
    end
    private_class_method :project_agent
  end
end
