module CustomerIntake
  # Analysis and planning (ADR-0025). A person or an analysis agent submits a
  # draft plan version (customer-request-plan.v1); a different person approves or
  # rejects it. Approval turns the plan into Work Orders: one parent Work Order
  # for the request and one child per item (or an existing child carried over),
  # wires dependency edges with cycle prevention, retires edges of the superseded
  # version, cancels dropped children that have not started, and supersedes the
  # previous version. Nothing is deleted; every version stays readable.
  module Planning
    class Error < StandardError; end
    class NotPermitted < StandardError; end

    SCHEMA = "work/customer-request-plan.v1.schema.json".freeze
    PLANNABLE_STATES = %w[analyzing planned in_delivery].freeze
    # Children that may not silently leave the plan: they are executing or awaiting review.
    DROP_REFUSED_STATES = %w[queued running review].freeze
    DROP_CANCELLED_STATES = %w[draft clarifying ready approved blocked failed rework_required].freeze

    Resolved = Data.define(:companies, :units, :agents, :carried, :trigger)

    module_function

    def submit!(request:, principal:, document:, actor:)
      doc = Aeos::Contracts.validate!(SCHEMA, document)
      items = normalize_items(doc.fetch("items"))
      raise Error, "plans can be submitted while the request is #{PLANNABLE_STATES.join(', ')}; it is #{request.state}" unless PLANNABLE_STATES.include?(request.state)

      resolved = resolve!(request, items, trigger_key: doc["trigger_work_order_key"])
      now = Time.current
      Plan.transaction do
        request.lock!
        if (draft = request.plans.status_draft.first)
          raise Error, "#{request.key} already has draft plan v#{draft.version} awaiting a decision; reject it before submitting another"
        end

        plan = Plan.create!(
          enterprise_id: request.enterprise_id, customer_request: request, version: (request.plans.maximum(:version) || 0) + 1,
          status: "draft", summary: doc.fetch("summary").strip, items:, digest: Aeos::CanonicalJson.digest(items),
          revision_reason: doc["revision_reason"].to_s.strip.presence, supersedes: request.plans.status_approved.first,
          trigger_work_order: resolved.trigger, authored_by: principal, author_kind: principal.kind
        )
        Lifecycle.record!(request:, event: "plan_submitted", actor:, reason: plan.revision_reason,
                          data: { plan_id: plan.id, version: plan.version, author_kind: plan.author_kind, item_count: items.size,
                                  trigger_work_order_key: resolved.trigger&.key })
        Governance::AuditEvent.record!(enterprise: request.enterprise, action: "customer_request.plan_submitted", actor:, subject: request,
                                       occurred_at: now, data: { plan_id: plan.id, version: plan.version, digest: plan.digest })
        Governance::Events.publish!(
          event_type: "customer_request.plan_submitted", enterprise: request.enterprise, subject: request,
          company_id: request.company_id, actor:, occurred_at: now,
          data: { customer_request_id: request.id, customer_request_key: request.key, plan_id: plan.id, version: plan.version,
                  item_count: items.size, digest: plan.digest, author_kind: plan.author_kind, trigger_work_order_id: plan.trigger_work_order_id }
        )
        plan
      end
    end

    def decide!(plan:, principal:, decision:, note:, actor:)
      decision = decision.to_s
      raise Error, "decision must be approved or rejected" unless %w[approved rejected].include?(decision)
      raise NotPermitted, "only a person can decide on a plan" unless principal.human?

      request = plan.customer_request
      note = note.to_s.strip.presence&.first(2000)
      Plan.transaction do
        request.lock!
        plan.lock!
        raise Error, "plan v#{plan.version} is #{plan.status}; only a draft can be decided" unless plan.status_draft?

        decision == "rejected" ? reject!(request, plan, principal, note, actor) : approve!(request, plan, principal, note, actor)
      end
    end

    def reject!(request, plan, principal, note, actor)
      now = Time.current
      plan.update!(status: "rejected", decided_by: principal, decided_at: now, decision_note: note)
      Lifecycle.record!(request:, event: "plan_rejected", actor:, reason: note, data: { plan_id: plan.id, version: plan.version })
      publish_decision!(request, plan, actor, now, work_order_ids: [], superseded: nil)
      plan
    end
    private_class_method :reject!

    def approve!(request, plan, principal, note, actor)
      if plan.authored_by_principal_id == principal.id
        raise Error, "independent review: the author of plan v#{plan.version} cannot approve it"
      end
      raise Error, "plans can be approved while the request is #{PLANNABLE_STATES.join(', ')}; it is #{request.state}" unless PLANNABLE_STATES.include?(request.state)

      items = plan.items_list
      resolved = resolve!(request, items, trigger_key: plan.trigger_work_order&.key)
      previous = request.plans.status_approved.first
      previous_children = previous ? WorkManagement::WorkOrder.where(id: previous.work_order_map.values).to_a : []
      dropped = previous_children.reject { |wo| resolved.carried.values.any? { _1.id == wo.id } }

      # Assigning an agent routes work to the companies it is staffed in; an agent
      # with no current position can only be assigned by an enterprise admin.
      agent_company_ids = resolved.agents.values.uniq.flat_map { _1.current_company_ids.presence || [ nil ] }
      affected_company_ids = [ request.company_id ] + resolved.companies.values.map(&:id) + dropped.map(&:company_id) + agent_company_ids
      unmanageable = affected_company_ids.uniq.reject { can_manage_company?(principal, _1) }
      if unmanageable.any?
        names = Organizations::Company.where(id: unmanageable.compact).order(:key).pluck(:key)
        names << "unassigned agents (enterprise admins only)" if unmanageable.include?(nil)
        raise NotPermitted, "approving this plan needs manage rights on #{names.join(', ')}"
      end
      refused = dropped.select { DROP_REFUSED_STATES.include?(_1.state) }
      if refused.any?
        raise Error, "plan v#{plan.version} drops #{refused.map { "#{_1.key} (#{_1.state})" }.join(', ')}; carry it over or let it finish first"
      end

      now = Time.current
      parent = request.parent_work_order || create_parent!(request, items, actor)
      map = {}
      items.each do |item|
        map[item["ref"]] = (resolved.carried[item["ref"]] || create_child!(request, parent, plan, item, resolved, actor)).id
      end

      reason = "Superseded by plan v#{plan.version} of #{request.key}"
      dropped.select { DROP_CANCELLED_STATES.include?(_1.state) }.each do |wo|
        WorkManagement::Lifecycle.transition!(work_order: wo, event: "cancel", actor:, reason:)
      end
      sync_dependencies!(request, plan, items, map, actor, reason, visible_company_ids: Visibility.new(principal).company_ids)

      previous&.update!(status: "superseded")
      plan.update!(status: "approved", decided_by: principal, decided_at: now, decision_note: note, work_order_map: map)
      data = { plan_id: plan.id, version: plan.version, superseded_version: previous&.version, work_order_keys: keys_for(map.values) }
      if request.state_analyzing?
        Lifecycle.transition!(request:, event: "approve_plan", via: "plan_decision", actor:, reason: note || "Plan v#{plan.version} approved", data:)
      else
        Lifecycle.record!(request:, event: "plan_approved", actor:, reason: note, data:)
      end
      publish_decision!(request, plan, actor, now, work_order_ids: map.values, superseded: previous)
      plan
    end
    private_class_method :approve!

    def create_parent!(request, items, actor)
      attrs = {
        "title" => request.title,
        "description" => "Customer request #{request.key}.\n\nProblem: #{request.problem_statement}\n\nDesired outcome: #{request.desired_outcome}",
        "requesting_company_id" => request.requesting_company_id,
        "required_capabilities" => items.flat_map { _1["required_capabilities"] }.uniq,
        "acceptance_criteria" => [ {
          "id" => "AC-1", "statement" => request.desired_outcome.first(2000),
          "verification" => { "method" => "manual_review", "evidence" => "Customer acceptance recorded on #{request.key}" }
        } ],
        "idempotency_key" => "customer-request:#{request.id}:parent"
      }
      parent, = WorkManagement::Lifecycle.create!(enterprise: request.enterprise, company: request.company,
                                                  requester_principal: request.submitted_by, attributes: attrs, actor:)
      request.update!(parent_work_order: parent)
      parent
    end
    private_class_method :create_parent!

    def create_child!(request, parent, plan, item, resolved, actor)
      company = resolved.companies[item["company_key"]] || request.company
      attrs = {
        "title" => item["title"],
        "description" => item["description"],
        "parent_work_order_id" => parent.id,
        # Work for another subsidiary is a cross-company Work Order requested by the request's company.
        "requesting_company_id" => company.id == request.company_id ? request.requesting_company_id : request.company_id,
        "responsible_org_unit_id" => resolved.units[item["ref"]]&.id,
        "responsible_agent_id" => resolved.agents[item["ref"]]&.id,
        "required_capabilities" => item["required_capabilities"],
        "acceptance_criteria" => item["acceptance_criteria"],
        "risk" => item["risk"] || {},
        "idempotency_key" => "customer-request:#{request.id}:plan:#{plan.version}:#{item['ref']}"
      }
      child, = WorkManagement::Lifecycle.create!(enterprise: request.enterprise, company:, requester_principal: request.submitted_by,
                                                 attributes: attrs, actor:)
      child
    end
    private_class_method :create_child!

    # Edges of earlier versions that this version no longer lists are retired;
    # missing ones are added (each addition is cycle-checked against the whole
    # enterprise graph, including edges people added directly).
    def sync_dependencies!(request, plan, items, map, actor, reason, visible_company_ids:)
      desired = items.flat_map { |item| item["depends_on"].map { |ref| [ map.fetch(item["ref"]), map.fetch(ref) ] } }.to_set
      origin_prefix = "customer_request:#{request.key}:"
      WorkManagement::WorkOrderDependency.active.where(enterprise_id: request.enterprise_id)
                                         .where("origin LIKE ?", "#{ActiveRecord::Base.sanitize_sql_like(origin_prefix)}%")
                                         .find_each do |edge|
        next if desired.include?([ edge.work_order_id, edge.depends_on_work_order_id ])

        WorkManagement::Dependencies.retire!(edge:, actor:, reason:)
      end

      work_orders = WorkManagement::WorkOrder.where(id: map.values).index_by(&:id)
      desired.each do |work_order_id, depends_on_id|
        WorkManagement::Dependencies.add!(work_order: work_orders.fetch(work_order_id), depends_on: work_orders.fetch(depends_on_id),
                                          actor:, origin: "#{origin_prefix}v#{plan.version}", visible_company_ids:)
      end
    rescue WorkManagement::Dependencies::Error => e
      raise Error, e.message
    end
    private_class_method :sync_dependencies!

    def publish_decision!(request, plan, actor, now, work_order_ids:, superseded:)
      Governance::AuditEvent.record!(enterprise: request.enterprise, action: "customer_request.plan_decided", actor:, subject: request,
                                     occurred_at: now, data: { plan_id: plan.id, version: plan.version, decision: plan.status })
      Governance::Events.publish!(
        event_type: "customer_request.plan_decided", enterprise: request.enterprise, subject: request,
        company_id: request.company_id, work_order_id: request.parent_work_order_id, actor:, occurred_at: now,
        data: { customer_request_id: request.id, customer_request_key: request.key, plan_id: plan.id, version: plan.version,
                decision: plan.status, work_order_ids:, superseded_plan_id: superseded&.id }
      )
    end
    private_class_method :publish_decision!

    def normalize_items(items)
      items.map do |item|
        item.merge(
          "description" => item["description"].to_s.strip.presence,
          "company_key" => item["company_key"].presence,
          "depends_on" => Array(item["depends_on"]),
          "required" => item.fetch("required", true),
          "responsible_org_unit_key" => item["responsible_org_unit_key"].presence,
          "responsible_agent_handle" => item["responsible_agent_handle"].presence,
          "work_order_key" => item["work_order_key"].presence
        )
      end
    end
    private_class_method :normalize_items

    # Checks everything the schema cannot: references between items, cycles, and
    # that companies, capabilities, org units, agents and carried Work Orders exist.
    def resolve!(request, items, trigger_key:)
      enterprise = request.enterprise
      refs = items.map { _1["ref"] }
      duplicates = refs.tally.select { |_, count| count > 1 }.keys
      raise Error, "duplicate item ref(s): #{duplicates.join(', ')}" if duplicates.any?

      items.each do |item|
        unknown = item["depends_on"] - refs
        raise Error, "item #{item['ref']} depends on unknown ref(s): #{unknown.join(', ')}" if unknown.any?
        raise Error, "item #{item['ref']} cannot depend on itself" if item["depends_on"].include?(item["ref"])
      end
      if (cycle = WorkManagement::Dependencies.find_cycle(items.to_h { [ _1["ref"], _1["depends_on"] ] }))
        raise Error, "dependency cycle in plan: #{cycle.join(' → ')} (each depends on the next)"
      end

      company_keys = items.filter_map { _1["company_key"] }.uniq
      companies = Organizations::Company.where(enterprise:, key: company_keys).index_by(&:key)
      missing = company_keys - companies.keys
      raise Error, "unknown company key(s): #{missing.join(', ')}" if missing.any?
      ended = companies.values.select(&:ended?)
      raise Error, "company #{ended.map(&:key).join(', ')} is #{ended.map(&:lifecycle_state).uniq.join(', ')}" if ended.any?

      capability_keys = items.flat_map { _1["required_capabilities"] }.uniq
      known_capabilities = Capabilities::Capability.where(enterprise:, key: capability_keys).pluck(:key)
      unknown_capabilities = capability_keys - known_capabilities
      raise Error, "unknown capability key(s): #{unknown_capabilities.join(', ')}" if unknown_capabilities.any?

      units = {}
      agents = {}
      carried = {}
      children = request.parent_work_order_id ? WorkManagement::WorkOrder.where(enterprise:, parent_work_order_id: request.parent_work_order_id).index_by(&:key) : {}
      items.each do |item|
        company = companies[item["company_key"]] || request.company
        if (unit_key = item["responsible_org_unit_key"])
          units[item["ref"]] = Organizations::OrgUnit.current.find_by(enterprise:, company:, key: unit_key) or
            raise Error, "item #{item['ref']}: org unit #{unit_key} is not a current unit of #{company.key}"
        end
        if (handle = item["responsible_agent_handle"])
          agents[item["ref"]] = Workforce::Agent.status_active.find_by(enterprise:, handle:) or
            raise Error, "item #{item['ref']}: no active agent #{handle}"
        end
        next unless (wo_key = item["work_order_key"])

        work_order = children[wo_key] or raise Error, "item #{item['ref']}: #{wo_key} is not a child Work Order of #{request.key}"
        raise Error, "item #{item['ref']}: #{wo_key} belongs to #{work_order.company.key}, not #{company.key}" if work_order.company_id != company.id

        carried[item["ref"]] = work_order
      end
      carried_twice = carried.values.map(&:key).tally.select { |_, count| count > 1 }.keys
      raise Error, "Work Order(s) carried by more than one item: #{carried_twice.join(', ')}" if carried_twice.any?

      trigger = nil
      if trigger_key.present?
        trigger = children[trigger_key] or raise Error, "trigger #{trigger_key} is not a child Work Order of #{request.key}"
      end
      Resolved.new(companies:, units:, agents:, carried:, trigger:)
    end
    private_class_method :resolve!

    def can_manage_company?(principal, company_id)
      return true if principal.has_role?(:enterprise_admin)
      return false if company_id.nil?

      principal.grant_roles.any? { _1.role == "company_manager" && _1.company_id == company_id }
    end
    private_class_method :can_manage_company?

    def keys_for(ids)
      WorkManagement::WorkOrder.where(id: ids).pluck(:key).sort
    end
    private_class_method :keys_for
  end
end
