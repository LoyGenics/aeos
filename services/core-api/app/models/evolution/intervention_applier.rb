module Evolution
  # Applies an authorized Organization Change Proposal's interventions to the
  # real organization in one transaction, and reverses such an application
  # (ADR-0024). Documented cross-context writer (MODULE_BOUNDARIES rule 1):
  # Organizations (companies, units), Workforce (roles, positions, reporting
  # lines, agents, assignments), Capabilities (ownership) and the responsible
  # unit of open Work Orders.
  #
  # Every row-level change is an effect (create / update / end) recorded on an
  # append-only Evolution::ChangeApplication and mirrored as an
  # Organizations::ChangeEvent. A reversal walks the effects backwards and
  # restores the prior structure with lifecycle changes and new rows; nothing
  # is deleted. Changes made outside the application since it was applied are
  # detected and block the reversal instead of being overwritten.
  class InterventionApplier
    class Error < StandardError
      attr_reader :details

      def initialize(message, details: nil)
        @details = details
        super(message)
      end
    end

    RECORD_TYPES = {
      "Workforce::Role" => Workforce::Role,
      "Workforce::Position" => Workforce::Position,
      "Workforce::PositionAssignment" => Workforce::PositionAssignment,
      "Workforce::ReportingLine" => Workforce::ReportingLine,
      "Workforce::Agent" => Workforce::Agent,
      "Organizations::OrgUnit" => Organizations::OrgUnit,
      "Organizations::Company" => Organizations::Company,
      "Capabilities::Capability" => Capabilities::Capability,
      "Capabilities::Ownership" => Capabilities::Ownership,
      "WorkManagement::WorkOrder" => WorkManagement::WorkOrder
    }.freeze
    CLOSED_WORK_ORDER_STATES = %w[accepted delivered rejected cancelled].freeze
    APPLICABLE_STATES = %w[pilot active].freeze

    def self.apply!(proposal:, principal:, now: Time.current)
      new(proposal:, principal:, now:).apply!
    end

    def self.revert!(proposal:, principal:, reason:, now: Time.current)
      new(proposal:, principal:, now:).revert!(reason)
    end

    def initialize(proposal:, principal:, now:)
      @proposal = proposal
      @principal = principal
      @enterprise = proposal.enterprise
      @now = now
      @actor = Governance::Actor.for_principal(principal)
      @effects = []
      @changes = []
    end

    def apply!
      raise Error, "principal must belong to the proposal's enterprise" unless @principal.enterprise_id == @enterprise.id

      Current.correlation_id ||= SecureRandom.uuid
      OrganizationChangeProposal.transaction do
        @proposal.lock!
        interventions = @proposal.interventions
        raise Error, "proposal #{@proposal.key} has no interventions to apply" if interventions.empty?
        unless APPLICABLE_STATES.include?(@proposal.state)
          raise Error, "proposal #{@proposal.key} must be in pilot or active to be applied (it is #{@proposal.state})"
        end
        raise Error, "proposal #{@proposal.key} has already been applied" if @proposal.applications.kind_apply.exists?

        begin
          Interventions.validate_for_type!(@proposal.proposal_type, interventions)
        rescue Interventions::Invalid => error
          raise Error, error.message
        end
        problems = Interventions.authorization_problems(proposal: @proposal, principal: @principal, interventions:)
        raise Error.new("proposal #{@proposal.key} is not authorized to be applied: #{problems.join('; ')}", details: problems) if problems.any?

        interventions.each do |intervention|
          @intervention = intervention
          apply_intervention(intervention)
        end

        application = persist_application!(kind: "apply", impact: Interventions.impact(interventions), interventions:)
        Governance::AuditEvent.record!(
          enterprise: @enterprise, action: "organization.change_applied", actor: @actor, subject: @proposal, subject_key: @proposal.key,
          data: { application_id: application.id, impact: application.impact, intervention_count: interventions.size,
                  change_event_count: application.change_event_count },
          occurred_at: @now
        )
        Governance::Events.publish!(
          event_type: "organization.change_applied", enterprise: @enterprise, subject: @proposal, company_id: @proposal.company_id,
          actor: @actor, occurred_at: @now,
          data: { proposal_id: @proposal.id, proposal_key: @proposal.key, proposal_type: @proposal.proposal_type, state: @proposal.state,
                  change_event_count: application.change_event_count, application_id: application.id }
        )
        application
      end
    end

    def revert!(reason)
      raise Error, "principal must belong to the proposal's enterprise" unless @principal.enterprise_id == @enterprise.id

      reason = reason.to_s.strip
      raise Error, "a reason of at least 5 characters is required to revert an applied change" if reason.length < 5

      Current.correlation_id ||= SecureRandom.uuid
      OrganizationChangeProposal.transaction do
        @proposal.lock!
        applied = @proposal.applications.kind_apply.first
        raise Error, "proposal #{@proposal.key} has not been applied" unless applied
        raise Error, "proposal #{@proposal.key} has already been reverted" if @proposal.applications.kind_revert.exists?
        raise Error, "AI principals cannot apply or revert organizational change" if @principal.kind == "ai"
        if applied.impact == "high" && @principal.kind != "human"
          raise Error, "high-impact changes must be reverted by a human principal"
        end

        applied.effects.reverse_each do |effect|
          @intervention = { "id" => effect["intervention_id"] }
          revert_effect(effect)
        end

        application = persist_application!(kind: "revert", impact: applied.impact, interventions: applied.interventions,
                                           reverses: applied, reason:)
        Governance::AuditEvent.record!(
          enterprise: @enterprise, action: "organization.change_reverted", actor: @actor, subject: @proposal, subject_key: @proposal.key,
          data: { application_id: application.id, reverted_application_id: applied.id, reason:, change_event_count: application.change_event_count },
          occurred_at: @now
        )
        Governance::Events.publish!(
          event_type: "organization.change_reverted", enterprise: @enterprise, subject: @proposal, company_id: @proposal.company_id,
          actor: @actor, occurred_at: @now,
          data: { proposal_id: @proposal.id, proposal_key: @proposal.key, proposal_type: @proposal.proposal_type,
                  application_id: application.id, reverted_application_id: applied.id, change_event_count: application.change_event_count }
        )
        application
      end
    end

    private

    # ------------------------------------------------------------ interventions

    def apply_intervention(iv)
      case iv.fetch("kind")
      when "create_role" then apply_create_role(iv)
      when "create_position" then apply_create_position(iv)
      when "create_agent" then apply_create_agent(iv)
      when "assign_agent" then apply_assign_agent(iv)
      when "transfer_agent" then apply_transfer_agent(iv)
      when "create_temporary_team" then create_unit_from(iv, kind: "temporary_team", expires_at: expiry(iv, required: true))
      when "create_unit" then create_unit_from(iv, kind: iv["unit_kind"], expires_at: nil)
      when "create_company" then apply_create_company(iv)
      when "merge_units" then apply_merge_units(iv)
      when "retire_unit" then apply_retire_unit(iv)
      when "retire_position" then apply_retire_position(iv)
      when "merge_positions" then apply_merge_positions(iv)
      else refuse!("unknown intervention kind #{iv['kind'].inspect}")
      end
    end

    def apply_create_role(iv)
      refuse!("role '#{iv['role_key']}' already exists") if Workforce::Role.exists?(enterprise: @enterprise, key: iv["role_key"])

      role = Workforce::Role.create!(
        enterprise: @enterprise, key: iv["role_key"], title: iv["title"], family: iv["family"], description: iv["description"],
        responsibilities: iv["responsibilities"], aliases: [], critical: false, source: "org_change"
      )
      created(role, "role.created", after: { "title" => role.title, "family" => role.family })
    end

    def apply_create_position(iv)
      unit = unit!(iv["org_unit_key"])
      role = role!(iv["role_key"])
      manager = position!(iv["reports_to_position_key"])
      expires_at = expiry(iv)
      if unit.expires_at && (expires_at.nil? || expires_at > unit.expires_at)
        refuse!("positions in temporary unit '#{unit.key}' must expire no later than the unit (#{unit.expires_at.utc.iso8601})")
      end
      refuse!("position '#{iv['position_key']}' already exists") if Workforce::Position.exists?(enterprise: @enterprise, key: iv["position_key"])

      position = Workforce::Position.create!(
        enterprise: @enterprise, org_unit: unit, role:, key: iv["position_key"], title: iv["title"],
        sort_order: next_sort_order(Workforce::Position.where(org_unit: unit)), lifecycle_state: "active", activated_at: @now, expires_at:
      )
      created(position, "position.created", after: { "org_unit_key" => unit.key, "role_key" => role.key, "expires_at" => iso(expires_at) })
      open_reporting_line(position, manager)
      changed(unit, { "head_position_id" => position.id }, "org_unit.head_changed") if iv["heads_unit"]
    end

    def apply_create_agent(iv)
      position = vacant_position!(iv["position_key"])
      expires_at = expiry(iv)
      check_within_position_expiry!(position, expires_at)
      refuse!("agent handle '#{iv['handle']}' is already taken") if Workforce::Agent.exists?(enterprise: @enterprise, handle: iv["handle"])

      agent = Workforce::Agent.create!(
        enterprise: @enterprise, handle: iv["handle"], display_name: iv["display_name"], origin: "org_change", status: "active",
        profile: { "created_by_proposal" => @proposal.key, "staffed_for_position" => position.key,
                   "temporary" => expires_at.present?, "expires_at" => iso(expires_at) }
      )
      created(agent, "agent.created", after: { "display_name" => agent.display_name, "origin" => agent.origin, "expires_at" => iso(expires_at) })
      start_assignment(agent, position, primary: true, expires_at:)
    end

    def apply_assign_agent(iv)
      agent = agent!(iv["agent_handle"])
      position = vacant_position!(iv["position_key"])
      expires_at = expiry(iv)
      check_within_position_expiry!(position, expires_at)
      if iv["primary"] && agent.primary_assignment
        refuse!("agent '#{agent.handle}' already has a primary position (#{agent.primary_assignment.position.key}); use transfer_agent")
      end

      start_assignment(agent, position, primary: iv["primary"], expires_at:)
    end

    def apply_transfer_agent(iv)
      agent = agent!(iv["agent_handle"])
      current = agent.primary_assignment
      refuse!("agent '#{agent.handle}' has no current primary position to transfer from") unless current
      target = vacant_position!(iv["to_position_key"])
      check_within_position_expiry!(target, nil)

      end_assignment(current)
      start_assignment(agent, target, primary: true, expires_at: nil)
    end

    def apply_create_company(iv)
      holding = Organizations::Company.current.find_by(enterprise: @enterprise, kind: "holding")
      holding_ceo = holding&.ceo_position
      refuse!("the enterprise has no current holding CEO position to report to") unless holding_ceo
      refuse!("company '#{iv['company_key']}' already exists") if Organizations::Company.exists?(enterprise: @enterprise, key: iv["company_key"])
      refuse!("org unit '#{iv['company_key']}' already exists") if Organizations::OrgUnit.exists?(enterprise: @enterprise, key: iv["company_key"])
      refuse!("position '#{iv['ceo_position_key']}' already exists") if Workforce::Position.exists?(enterprise: @enterprise, key: iv["ceo_position_key"])
      role = role!(iv["ceo_role_key"])

      company = Organizations::Company.create!(
        enterprise: @enterprise, parent_company: holding, kind: "subsidiary", key: iv["company_key"], name: iv["name"],
        short_name: iv["short_name"], category: iv["category"], color: iv["color"], lifecycle_state: "active", activated_at: @now
      )
      created(company, "company.created", after: { "name" => company.name, "parent_company_key" => holding.key })
      root = Organizations::OrgUnit.create!(
        enterprise: @enterprise, company:, kind: "company_root", key: company.key, name: company.name, lifecycle_state: "active", activated_at: @now
      )
      created(root, "org_unit.created", after: { "kind" => root.kind, "company_key" => company.key })
      ceo = Workforce::Position.create!(
        enterprise: @enterprise, org_unit: root, role:, key: iv["ceo_position_key"], title: iv["ceo_title"], lifecycle_state: "active", activated_at: @now
      )
      created(ceo, "position.created", after: { "org_unit_key" => root.key, "role_key" => role.key })
      open_reporting_line(ceo, holding_ceo)
      changed(root, { "head_position_id" => ceo.id }, "org_unit.head_changed")
    end

    def apply_merge_units(iv)
      source = unit!(iv["source_unit_key"])
      target = unit!(iv["target_unit_key"])
      check_transfer_target!(source, target)

      changed(source, { "lifecycle_state" => "merged", "retired_at" => @now }, "org_unit.merged",
              extra_after: { "merged_into" => target.key })
      transfer_unit_contents(source, target)
    end

    def apply_retire_unit(iv)
      unit = unit!(iv["unit_key"])
      refuse!("company root units cannot be retired by this intervention") if unit.company_root?
      target = iv["transfer_to_unit_key"].present? ? unit!(iv["transfer_to_unit_key"]) : nil
      if target
        check_transfer_target!(unit, target)
      elsif unit_holds_anything?(unit)
        refuse!("unit '#{unit.key}' still has positions, child units, capability ownership or open Work Orders; set transfer_to_unit_key")
      end

      changed(unit, { "lifecycle_state" => "retired", "retired_at" => @now }, "org_unit.retired",
              extra_after: { "transferred_to" => target&.key })
      transfer_unit_contents(unit, target) if target
    end

    def apply_retire_position(iv)
      source = position!(iv["position_key"])
      occupant_to = iv["occupant_to_position_key"].present? ? position!(iv["occupant_to_position_key"]) : nil
      successor = iv["successor_head_position_key"].present? ? position!(iv["successor_head_position_key"]) : nil
      end_position(source, lifecycle: "retired", occupant_to:, reports_to: source.manager_position, successor_head: successor)
    end

    def apply_merge_positions(iv)
      source = position!(iv["source_position_key"])
      target = position!(iv["target_position_key"])
      refuse!("a position cannot be merged into itself") if source.id == target.id
      end_position(source, lifecycle: "merged", occupant_to: source.current_assignment ? target : nil, reports_to: target, successor_head: target)
    end

    # --------------------------------------------------------------- structure

    def create_unit_from(iv, kind:, expires_at:)
      parent = unit!(iv["parent_unit_key"])
      refuse!("org unit '#{iv['unit_key']}' already exists") if Organizations::OrgUnit.exists?(enterprise: @enterprise, key: iv["unit_key"])
      if parent.expires_at && (expires_at.nil? || expires_at > parent.expires_at)
        refuse!("units inside temporary unit '#{parent.key}' must expire no later than it")
      end

      unit = Organizations::OrgUnit.create!(
        enterprise: @enterprise, company: parent.company, parent:, kind:, key: iv["unit_key"], name: iv["name"], mandate: iv["mandate"],
        sort_order: next_sort_order(Organizations::OrgUnit.where(parent:)), lifecycle_state: "active", activated_at: @now, expires_at:
      )
      created(unit, "org_unit.created", after: { "kind" => kind, "parent_key" => parent.key, "expires_at" => iso(expires_at) })
      Array(iv["owns_capabilities"]).each { own_capability(unit, _1) }
    end

    def own_capability(unit, item)
      capability = Capabilities::Capability.find_by(enterprise: @enterprise, key: item["capability_key"])
      if capability.nil?
        refuse!("capability '#{item['capability_key']}' is not registered; give it a name to create it") if item["name"].blank?
        capability = Capabilities::Capability.create!(
          enterprise: @enterprise, key: item["capability_key"], name: item["name"], source: "organization change #{@proposal.key}"
        )
        created(capability, "capability.created", after: { "name" => capability.name })
      end
      return if Capabilities::Ownership.current.exists?(capability:, org_unit: unit)

      ownership = Capabilities::Ownership.create!(
        enterprise: @enterprise, capability:, org_unit: unit, accountability: item["accountability"], valid_from: @now
      )
      created(ownership, "capability.ownership_opened", after: { "accountability" => ownership.accountability })
    end

    def check_transfer_target!(source, target)
      refuse!("a unit cannot be merged into itself") if source.id == target.id
      refuse!("company root units cannot be merged or retired by this intervention") if source.company_root?
      refuse!("units can only transfer into a unit of the same company") unless source.company_id == target.company_id
      refuse!("'#{target.key}' is inside '#{source.key}'; choose a target outside it") if target.ancestors.any? { _1.id == source.id }
    end

    def unit_holds_anything?(unit)
      Workforce::Position.current.exists?(org_unit: unit) ||
        Organizations::OrgUnit.current.exists?(parent: unit) ||
        Capabilities::Ownership.current.exists?(org_unit: unit) ||
        open_work_orders_for(unit).exists?
    end

    def transfer_unit_contents(source, target)
      Workforce::Position.current.where(org_unit: source).order(:key).each do |position|
        changed(position, { "org_unit_id" => target.id }, "position.moved", extra_after: { "org_unit_key" => target.key })
      end
      # Child units keep their own heads; the head check runs again once the
      # whole intervention is applied, so per-row validation is skipped here.
      Organizations::OrgUnit.current.where(parent: source).order(:key).each do |child|
        changed(child, { "parent_id" => target.id }, "org_unit.reparented", validate: false, extra_after: { "parent_key" => target.key })
      end
      Capabilities::Ownership.current.where(org_unit: source).includes(:capability).each do |ownership|
        ended(ownership, "capability.ownership_closed")
        next if Capabilities::Ownership.current.exists?(capability_id: ownership.capability_id, org_unit: target)

        moved = Capabilities::Ownership.create!(
          enterprise: @enterprise, capability_id: ownership.capability_id, org_unit: target, accountability: ownership.accountability, valid_from: @now
        )
        created(moved, "capability.ownership_opened", after: { "accountability" => moved.accountability, "transferred_from" => source.key })
      end
      open_work_orders_for(source).order(:key).each do |work_order|
        changed(work_order, { "responsible_org_unit_id" => target.id }, "work_order.responsibility_transferred",
                extra_after: { "responsible_org_unit_key" => target.key })
      end
    end

    def open_work_orders_for(unit)
      WorkManagement::WorkOrder.where(enterprise: @enterprise, responsible_org_unit_id: unit.id).where.not(state: CLOSED_WORK_ORDER_STATES)
    end

    def end_position(source, lifecycle:, occupant_to:, reports_to:, successor_head:)
      direct_reports = Workforce::ReportingLine.current.where(manager_position: source).includes(:position)
                                               .select { !_1.position.ended? }
      headed_units = Organizations::OrgUnit.current.where(head_position: source).to_a
      occupant = source.current_assignment

      refuse!("position '#{source.key}' heads #{headed_units.map(&:key).join(', ')}; name a successor head") if headed_units.any? && successor_head.nil?
      if occupant && occupant_to.nil?
        refuse!("position '#{source.key}' is held by '#{occupant.agent.handle}'; name the position the agent moves to")
      end
      refuse!("position '#{source.key}' has direct reports but no manager to take them over") if direct_reports.any? && reports_to.nil?

      direct_reports.each do |line|
        new_manager = line.position_id == reports_to.id ? source.manager_position : reports_to
        refuse!("cannot re-point '#{line.position.key}' to a manager") if new_manager.nil? || new_manager.id == line.position_id

        ended(line, "reporting_line.closed")
        open_reporting_line(line.position, new_manager, relation: line.relation)
      end
      headed_units.each { changed(_1, { "head_position_id" => successor_head.id }, "org_unit.head_changed") }
      if occupant
        refuse!("position '#{occupant_to.key}' is occupied") if occupant_to.current_assignment
        end_assignment(occupant)
        start_assignment(occupant.agent, occupant_to, primary: occupant.primary, expires_at: nil)
      end
      Workforce::ReportingLine.current.where(position: source).find_each { ended(_1, "reporting_line.closed") }
      changed(source, { "lifecycle_state" => lifecycle, "retired_at" => @now }, "position.#{lifecycle}",
              extra_after: { "successor_position_key" => (lifecycle == "merged" ? reports_to.key : nil) })
    end

    def open_reporting_line(position, manager, relation: "solid")
      line = Workforce::ReportingLine.create!(
        enterprise: @enterprise, position:, manager_position: manager, relation:, basis: "org_change", valid_from: @now
      )
      created(line, "reporting_line.opened", after: { "manager_position_key" => manager.key, "relation" => relation })
    end

    def start_assignment(agent, position, primary:, expires_at:)
      assignment = Workforce::PositionAssignment.create!(
        enterprise: @enterprise, position:, agent:, primary:, started_at: @now, expires_at:
      )
      created(assignment, "position_assignment.started", after: { "primary" => primary, "expires_at" => iso(expires_at) })
    end

    def end_assignment(assignment)
      ended(assignment, "position_assignment.ended")
    end

    # ----------------------------------------------------------------- reversal

    def revert_effect(effect)
      model = RECORD_TYPES.fetch(effect["type"]) { raise Error, "unknown effect subject #{effect['type']}" }
      record = model.find_by(enterprise: @enterprise, id: effect["id"])
      conflict!("#{effect['type']} #{effect['key']} no longer exists") unless record

      case effect["op"]
      when "create" then undo_create(record)
      when "update" then undo_update(record, effect)
      when "end" then undo_end(record)
      else raise Error, "unknown effect op #{effect['op']}"
      end
    end

    def undo_create(record)
      case record
      when Workforce::PositionAssignment
        ended(record, "position_assignment.ended") if record.ended_at.nil?
      when Workforce::ReportingLine
        ended(record, "reporting_line.closed") if record.valid_to.nil?
      when Capabilities::Ownership
        ended(record, "capability.ownership_closed") if record.valid_to.nil?
      when Workforce::Position
        return if record.ended?

        conflict!("position #{record.key} is occupied by #{record.occupant.handle}") if record.current_assignment
        conflict!("position #{record.key} has direct reports added since the change") if Workforce::ReportingLine.current.exists?(manager_position: record)
        conflict!("position #{record.key} heads a unit") if Organizations::OrgUnit.current.exists?(head_position: record)
        changed(record, { "lifecycle_state" => "retired", "retired_at" => @now }, "position.retired")
      when Organizations::OrgUnit
        return if record.ended?

        conflict!("unit #{record.key} still has positions") if Workforce::Position.current.exists?(org_unit: record)
        conflict!("unit #{record.key} still has child units") if Organizations::OrgUnit.current.exists?(parent: record)
        conflict!("unit #{record.key} still owns capabilities") if Capabilities::Ownership.current.exists?(org_unit: record)
        conflict!("unit #{record.key} is responsible for open Work Orders") if open_work_orders_for(record).exists?
        changed(record, { "lifecycle_state" => "retired", "retired_at" => @now }, "org_unit.retired")
      when Organizations::Company
        return if record.ended?

        conflict!("company #{record.key} still has current units") if Organizations::OrgUnit.current.exists?(company: record)
        changed(record, { "lifecycle_state" => "retired", "retired_at" => @now }, "company.retired")
      when Workforce::Agent
        return if record.status_retired?

        conflict!("agent #{record.handle} holds positions assigned since the change") if record.assignments.current.exists?
        conflict!("agent #{record.handle} has active runs") if Execution::AgentRun.active.exists?(agent: record)
        changed(record, { "status" => "retired", "retired_at" => @now }, "agent.retired")
      when Workforce::Role
        return if record.retired_at

        conflict!("role #{record.key} is used by current positions") if Workforce::Position.current.exists?(role: record)
        changed(record, { "retired_at" => @now }, "role.retired")
      when Capabilities::Capability
        nil # capabilities have no lifecycle; their ownership rows were closed above
      end
    end

    def undo_update(record, effect)
      # Structure that has since ended (e.g. an expired temporary team) has
      # nothing left to restore except its own lifecycle change.
      return if record.respond_to?(:ended?) && record.ended? && !effect["after"].key?("lifecycle_state")

      drifted = effect["after"].reject { |attr, _| attr.end_with?("_at") }.select { |attr, value| serialize(record.public_send(attr)) != value }
      if drifted.any?
        conflict!("#{effect['key']} changed after the proposal was applied (#{drifted.keys.join(', ')}); resolve it before reverting")
      end

      changed(record, effect["before"], "#{subject_name(record)}.restored", validate: effect.fetch("validate", true))
    end

    def undo_end(record)
      case record
      when Workforce::PositionAssignment
        position = record.position
        conflict!("position #{position.key} is no longer current") if position.ended?
        conflict!("position #{position.key} is occupied") if position.current_assignment
        conflict!("agent #{record.agent.handle} is no longer active") unless record.agent.status_active?
        conflict!("agent #{record.agent.handle} already has a primary position") if record.primary && record.agent.primary_assignment
        expires_at = record.expires_at && record.expires_at > @now ? record.expires_at : nil
        start_assignment(record.agent, position, primary: record.primary, expires_at:)
      when Workforce::ReportingLine
        conflict!("position #{record.position.key} is no longer current") if record.position.ended?
        conflict!("manager position #{record.manager_position.key} is no longer current") if record.manager_position.ended?
        if record.solid? && Workforce::ReportingLine.current.exists?(position: record.position, relation: "solid")
          conflict!("position #{record.position.key} already has a solid reporting line")
        end
        open_reporting_line(record.position, record.manager_position, relation: record.relation)
      when Capabilities::Ownership
        return if Capabilities::Ownership.current.exists?(capability_id: record.capability_id, org_unit_id: record.org_unit_id)

        restored = Capabilities::Ownership.create!(
          enterprise: @enterprise, capability_id: record.capability_id, org_unit_id: record.org_unit_id,
          accountability: record.accountability, valid_from: @now
        )
        created(restored, "capability.ownership_opened", after: { "accountability" => restored.accountability, "restored" => true })
      end
    end

    # ----------------------------------------------------------------- effects

    def created(record, change_type, after:)
      add_effect("create", record)
      add_change(change_type, record, before: nil, after: after.compact)
    end

    def changed(record, attributes, change_type, validate: true, extra_after: {})
      before = attributes.keys.to_h { [ _1, serialize(record.public_send(_1)) ] }
      record.assign_attributes(attributes)
      validate ? record.save! : record.save!(validate: false)
      after = attributes.keys.to_h { [ _1, serialize(record.public_send(_1)) ] }
      add_effect("update", record, before:, after:, validate:)
      add_change(change_type, record, before:, after: after.merge(extra_after.compact))
    end

    def ended(record, change_type)
      column = record.is_a?(Workforce::PositionAssignment) ? :ended_at : :valid_to
      record.update!(column => @now)
      add_effect("end", record)
      add_change(change_type, record, before: nil, after: { column.to_s => iso(@now) })
    end

    def add_effect(op, record, before: nil, after: nil, validate: true)
      effect = { "op" => op, "type" => record.class.name, "id" => record.id, "key" => subject_key(record),
                 "intervention_id" => @intervention&.fetch("id", nil) }
      effect.merge!("before" => before, "after" => after) if op == "update"
      effect["validate"] = false unless validate
      @effects << effect
    end

    def add_change(change_type, record, before:, after:)
      @changes << {
        enterprise_id: @enterprise.id, change_type:, subject_type: record.class.name, subject_id: record.id,
        subject_key: subject_key(record), before:, after:, organization_change_proposal_id: @proposal.id,
        correlation_id: Current.correlation_id, occurred_at: @now
      }
    end

    def persist_application!(kind:, impact:, interventions:, reverses: nil, reason: nil)
      application = ChangeApplication.create!(
        enterprise: @enterprise, proposal: @proposal, kind:, reverses:, actor_principal: @principal, actor_display: @actor.display_name,
        impact:, interventions:, interventions_digest: Interventions.interventions_digest(interventions), effects: @effects,
        change_event_count: @changes.size, reason:, occurred_at: @now, created_at: @now
      )
      if @changes.any?
        Organizations::ChangeEvent.insert_all!(@changes.map { _1.merge(organization_change_application_id: application.id) })
      end
      application
    end

    # ----------------------------------------------------------------- lookups

    def unit!(key)
      Organizations::OrgUnit.current.find_by(enterprise: @enterprise, key:) || refuse!("org unit '#{key}' does not exist or is not current")
    end

    def position!(key)
      Workforce::Position.current.find_by(enterprise: @enterprise, key:) || refuse!("position '#{key}' does not exist or is not current")
    end

    def vacant_position!(key)
      position = position!(key)
      refuse!("position '#{key}' is occupied by '#{position.occupant.handle}'") if position.current_assignment
      position
    end

    def role!(key)
      Workforce::Role.current.find_by(enterprise: @enterprise, key:) || refuse!("role '#{key}' does not exist or is retired")
    end

    def agent!(handle)
      agent = Workforce::Agent.find_by(enterprise: @enterprise, handle:)
      refuse!("agent '#{handle}' does not exist") unless agent
      refuse!("agent '#{handle}' is #{agent.status}, not active") unless agent.status_active?
      agent
    end

    def expiry(iv, required: false)
      raw = iv["expires_at"]
      if raw.blank?
        refuse!("expires_at is required") if required
        return nil
      end

      value = Time.iso8601(raw)
      refuse!("expires_at #{raw} must be in the future") unless value > @now
      refuse!("expires_at #{raw} must be at most 365 days after the change is applied") if value > @now + Interventions::MAX_EXPIRY
      value
    end

    def check_within_position_expiry!(position, expires_at)
      return unless position.expires_at
      return if expires_at && expires_at <= position.expires_at

      refuse!("assignments to temporary position '#{position.key}' must expire no later than it (#{position.expires_at.utc.iso8601})")
    end

    def next_sort_order(scope)
      (scope.maximum(:sort_order) || 0) + 1
    end

    def subject_key(record)
      case record
      when Workforce::Agent then record.handle
      when Workforce::PositionAssignment then "#{record.agent.handle}@#{record.position.key}"
      when Workforce::ReportingLine then "#{record.position.key}->#{record.manager_position.key}"
      when Capabilities::Ownership then "#{record.capability.key}@#{record.org_unit.key}"
      else record.key
      end
    end

    def subject_name(record)
      record.class.name.demodulize.underscore
    end

    def serialize(value)
      value.respond_to?(:iso8601) ? iso(value) : value
    end

    def iso(time)
      time&.utc&.iso8601(6)
    end

    def refuse!(message)
      raise Error, "#{@intervention&.fetch('id', nil)}: #{message}"
    end

    def conflict!(message)
      raise Error, "cannot revert (#{@intervention&.fetch('id', nil)}): #{message}"
    end
  end
end
