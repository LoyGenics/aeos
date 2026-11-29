module Evolution
  # Detects capability gaps from actual work (Constitution §14.1, ADR-0024) and
  # walks the 10-step escalation ladder of organization-change-proposal.v1
  # (same order as @aeos/intelligence evaluateCapabilityGap) to the least
  # expansive step the evidence supports. Nothing is created: steps 1–5 are
  # operational actions, steps 6–8 come with a proposal draft a person must
  # complete (costs, risks, pilot) and submit; steps 9–10 are never inferred
  # from work evidence alone.
  #
  # Signals, per (capability, company):
  # - unmatched: an open Work Order requires the capability and no active agent
  #   is staffed in a current unit of that company that owns it;
  # - repeated failure: failed/blocked/timed-out runs plus independent-QA
  #   rejections on Work Orders requiring it reach REPEATED_FAILURE_THRESHOLD.
  #
  # Read-only. Only companies in `company_ids` (what the caller may see) are
  # scanned or offered as sources of help.
  class CapabilityGapDetector
    OPEN_STATES = (WorkManagement::WorkOrder::STATES - %w[accepted delivered rejected cancelled]).freeze
    FAILED_RUN_STATUSES = %w[failed blocked timed_out].freeze
    QA_REJECTED_OUTCOMES = %w[rejected partially_resolved].freeze
    REPEATED_FAILURE_THRESHOLD = 2
    TRAINING_ESCALATION_THRESHOLD = 4
    MAX_ACTIVE_RUNS = 2
    SUSTAINED_MIN_WORK_ORDERS = 3
    SUSTAINED_MIN_SPAN_DAYS = 30
    SINGLE_SPECIALIST_MAX_OPEN = 2
    DRAFT_EXPIRY_DAYS = 30

    LADDER = [
      [ 1, "existing_agent" ], [ 2, "existing_skill" ], [ 3, "train_existing_employee" ], [ 4, "other_department" ],
      [ 5, "other_subsidiary" ], [ 6, "temporary_specialist" ], [ 7, "temporary_project_team" ], [ 8, "permanent_role" ],
      [ 9, "new_department" ], [ 10, "new_subsidiary" ]
    ].freeze
    PROPOSAL_TYPES = { 6 => "temporary_specialist", 7 => "temporary_team", 8 => "permanent_role" }.freeze

    def self.call(enterprise:, company_ids:, now: Time.current)
      new(enterprise:, company_ids:, now:).call
    end

    def initialize(enterprise:, company_ids:, now:)
      @enterprise = enterprise
      @company_ids = company_ids
      @now = now
    end

    def call
      work_orders = WorkManagement::WorkOrder.where(enterprise: @enterprise, company_id: @company_ids)
                                             .where("jsonb_array_length(work_orders.required_capabilities) > 0")
                                             .includes(:company, :responsible_org_unit).order(:key).to_a
      load_evidence(work_orders)
      load_staffing(work_orders.flat_map(&:required_capabilities).uniq)

      gaps = work_orders.flat_map { |wo| wo.required_capabilities.map { [ _1, wo.company_id, wo ] } }
                        .group_by { |cap, company_id, _| [ cap, company_id ] }
                        .filter_map { |(cap, company_id), rows| evaluate(cap, company_id, rows.map(&:last)) }
      {
        gaps: gaps.sort_by { [ -_1[:signals][:open_work_orders], _1[:capability][:key] ] },
        meta: {
          generated_at: @now.utc.iso8601,
          work_orders_scanned: work_orders.size,
          agent_runs_scanned: @runs.size,
          episodes_scanned: @episodes.size,
          thresholds: {
            repeated_failure: REPEATED_FAILURE_THRESHOLD, training_escalation: TRAINING_ESCALATION_THRESHOLD,
            max_active_runs_per_agent: MAX_ACTIVE_RUNS, sustained_min_work_orders: SUSTAINED_MIN_WORK_ORDERS,
            sustained_min_span_days: SUSTAINED_MIN_SPAN_DAYS
          }
        }
      }
    end

    private

    def load_evidence(work_orders)
      ids = work_orders.map(&:id)
      @runs = Execution::AgentRun.where(enterprise: @enterprise, work_order_id: ids).to_a
      @runs_by_work_order = @runs.group_by(&:work_order_id)
      @active_runs_by_agent = Execution::AgentRun.active.where(enterprise: @enterprise).group(:agent_id).count
      @episodes = Experience::Episode.where(enterprise: @enterprise, work_order_id: ids, data_origin: "production").to_a
      @episodes_by_work_order = @episodes.group_by(&:work_order_id)
      @rework_by_work_order = WorkManagement::WorkOrderTransition.where(enterprise: @enterprise, work_order_id: ids, to_state: "rework_required")
                                                                 .to_a.group_by(&:work_order_id)
    end

    # staffed[capability_key] = [{ agent:, unit:, company: }] for active agents
    # in current positions of current units that currently own the capability.
    def load_staffing(capability_keys)
      @capabilities = Capabilities::Capability.where(enterprise: @enterprise, key: capability_keys).index_by(&:key)
      ownerships = Capabilities::Ownership.current.where(enterprise: @enterprise, capability_id: @capabilities.values.map(&:id))
                                          .joins(:org_unit).merge(Organizations::OrgUnit.current)
                                          .where(org_units: { company_id: @company_ids })
                                          .includes(:capability, org_unit: :company).to_a
      @owning_units = ownerships.group_by { _1.capability.key }.transform_values { |list| list.map(&:org_unit).uniq }
      unit_ids = ownerships.map(&:org_unit_id).uniq
      assignments = Workforce::PositionAssignment.current.where(enterprise: @enterprise)
                                                 .joins(:position, :agent)
                                                 .merge(Workforce::Position.current)
                                                 .where(positions: { org_unit_id: unit_ids }, agents: { status: "active" })
                                                 .includes(:agent, position: :role).to_a
      by_unit = assignments.group_by { _1.position.org_unit_id }
      @staffed = @owning_units.transform_values do |units|
        units.flat_map { |unit| by_unit.fetch(unit.id, []).map { { agent: _1.agent, unit:, company: unit.company, role: _1.position.role } } }
             .uniq { _1[:agent].id }.sort_by { _1[:agent].handle }
      end
      @skills = Standards::RegistryItem.active.item_type_skill.where(enterprise: @enterprise).includes(:current_version).to_a
    end

    def evaluate(capability_key, company_id, work_orders)
      company = work_orders.first.company
      open_wos = work_orders.select { OPEN_STATES.include?(_1.state) }
      staffed_all = @staffed.fetch(capability_key, [])
      staffed_here = staffed_all.select { _1[:company].id == company_id }

      failed_runs = work_orders.flat_map { @runs_by_work_order.fetch(_1.id, []) }.select { FAILED_RUN_STATUSES.include?(_1.status) }
      rejected_episodes = work_orders.flat_map { @episodes_by_work_order.fetch(_1.id, []) }.select { QA_REJECTED_OUTCOMES.include?(_1.outcome_status) }
      rework = work_orders.flat_map { @rework_by_work_order.fetch(_1.id, []) }
      failure_count = failed_runs.size + rejected_episodes.size

      unmatched = open_wos.any? && staffed_here.empty?
      repeated_failure = failure_count >= REPEATED_FAILURE_THRESHOLD
      return nil unless unmatched || repeated_failure

      failing_agent_ids = (failed_runs.map(&:agent_id) + rejected_episodes.flat_map { authors(_1) }).tally
                                                                                                  .select { |_, n| n >= REPEATED_FAILURE_THRESHOLD }.keys.to_set
      requesting_unit_ids = work_orders.filter_map(&:responsible_org_unit_id).uniq
      context = {
        capability_key:, company:, work_orders:, open_wos:, staffed_all:, staffed_here:, failing_agent_ids:, requesting_unit_ids:,
        failure_count:, repeated_failure:, unmatched:
      }
      ladder = evaluate_ladder(context)
      recommended = ladder.find { _1[:feasible] } || ladder.find { _1[:step] == 8 }

      {
        id: "#{company.key}:#{capability_key}",
        capability: { key: capability_key, name: @capabilities[capability_key]&.name, registered: @capabilities.key?(capability_key) },
        company: { id: company.id, key: company.key, name: company.name },
        kinds: [ ("unmatched" if unmatched), ("repeated_failure" if repeated_failure) ].compact,
        signals: {
          open_work_orders: open_wos.size, work_orders: work_orders.size, failed_runs: failed_runs.size,
          qa_rejections: rejected_episodes.size, rework_requests: rework.size,
          staffed_agents_in_company: staffed_here.size, span_days: span_days(work_orders)
        },
        owning_units: @owning_units.fetch(capability_key, []).map { { key: _1.key, name: _1.name, company_key: _1.company.key } },
        evidence: evidence(work_orders, failed_runs, rejected_episodes, rework),
        ladder:,
        recommendation: recommendation(recommended, context)
      }
    end

    def evaluate_ladder(ctx)
      cap = ctx[:capability_key]
      healthy = ->(entry) { !ctx[:failing_agent_ids].include?(entry[:agent].id) && capacity?(entry[:agent]) }
      in_requesting = ->(entry) { ctx[:requesting_unit_ids].empty? || ctx[:requesting_unit_ids].include?(entry[:unit].id) }

      step1 = ctx[:staffed_here].select { healthy.call(_1) && in_requesting.call(_1) }
      skills = @skills.select { Array(_1.current_version&.content&.dig("applies_when", "task_types")).include?(cap) && _1.current_version.status == "verified" }
      trainable = ctx[:repeated_failure] && ctx[:failure_count] < TRAINING_ESCALATION_THRESHOLD ? ctx[:staffed_here].select { capacity?(_1[:agent]) } : []
      step4 = ctx[:requesting_unit_ids].empty? ? [] : ctx[:staffed_here].select { healthy.call(_1) && !in_requesting.call(_1) }
      step5 = ctx[:staffed_all].select { _1[:company].id != ctx[:company].id && healthy.call(_1) }
      count = ctx[:work_orders].size
      sustained = count >= SUSTAINED_MIN_WORK_ORDERS && span_days(ctx[:work_orders]) >= SUSTAINED_MIN_SPAN_DAYS
      open_count = ctx[:open_wos].size

      [
        rung(1, step1.any?, step1,
             yes: "#{step1.size} active agent(s) staffed for #{cap} in #{ctx[:company].key} have spare capacity and no repeated failures on it",
             no: "No healthy agent with spare capacity is staffed for #{cap} in the requesting unit(s) of #{ctx[:company].key}"),
        rung(2, skills.any? && ctx[:staffed_here].any? { capacity?(_1[:agent]) }, [],
             yes: "Verified skill(s) #{skills.map(&:key).join(', ')} declare task type #{cap} and a staffed agent has capacity to apply them",
             no: "No verified registry skill declares task type #{cap} for an agent with capacity",
             skills: skills.map(&:key)),
        rung(3, trainable.any?, trainable,
             yes: "#{ctx[:failure_count]} recorded failure(s) on #{cap} stay below the escalation threshold (#{TRAINING_ESCALATION_THRESHOLD}); upskill the staffed agents",
             no: ctx[:repeated_failure] ? "#{ctx[:failure_count]} failures reach the escalation threshold or no staffed agent has capacity" : "No recorded evidence that an existing employee can learn #{cap} (no staffed agent or training record)"),
        rung(4, step4.any?, step4,
             yes: "#{step4.size} agent(s) in another unit of #{ctx[:company].key} are staffed for #{cap} with spare capacity",
             no: ctx[:requesting_unit_ids].empty? ? "The Work Orders name no requesting unit, so other departments are covered by step 1" : "No other unit of #{ctx[:company].key} has a healthy agent with capacity for #{cap}"),
        rung(5, step5.any?, step5,
             yes: "#{step5.size} agent(s) in another visible company are staffed for #{cap} with spare capacity",
             no: "No other visible company has a healthy agent with capacity for #{cap}"),
        rung(6, !sustained && open_count.between?(1, SINGLE_SPECIALIST_MAX_OPEN), [],
             yes: "#{open_count} open Work Order(s) are bounded, non-recurring work one temporary specialist can carry",
             no: sustained ? "Work requiring #{cap} is sustained (#{count} Work Orders over #{span_days(ctx[:work_orders])} days)" : "#{open_count} open Work Orders exceed what one temporary specialist can carry"),
        rung(7, !sustained && open_count > SINGLE_SPECIALIST_MAX_OPEN, [],
             yes: "A burst of #{open_count} open Work Orders justifies a time-bounded temporary team",
             no: sustained ? "Sustained, recurring work outlives a temporary team" : "The open workload does not need more than one temporary specialist"),
        rung(8, sustained, [],
             yes: "#{count} Work Orders over #{span_days(ctx[:work_orders])} days show sustained, recurring demand for #{cap}",
             no: "Demand is not sustained (needs #{SUSTAINED_MIN_WORK_ORDERS}+ Work Orders over #{SUSTAINED_MIN_SPAN_DAYS}+ days)"),
        rung(9, false, [], yes: "", no: "Work evidence alone never justifies a new department; it needs a strategic case reviewed by people"),
        rung(10, false, [], yes: "", no: "Work evidence alone never justifies a new subsidiary; it needs Holding-level and explicit human authorization")
      ]
    end

    def rung(step, feasible, candidates, yes:, no:, skills: [])
      {
        step:, option: LADDER.to_h.fetch(step), feasible:, reason: feasible ? yes : no,
        candidates: candidates.map { candidate_ref(_1) }, skills:
      }
    end

    def candidate_ref(entry)
      {
        agent: { id: entry[:agent].id, handle: entry[:agent].handle, display_name: entry[:agent].display_name },
        org_unit: { key: entry[:unit].key, name: entry[:unit].name },
        company: { key: entry[:company].key, name: entry[:company].name },
        active_runs: @active_runs_by_agent.fetch(entry[:agent].id, 0)
      }
    end

    def recommendation(rung, ctx)
      proposal_type = PROPOSAL_TYPES[rung[:step]]
      {
        step: rung[:step], option: rung[:option], requires_proposal: proposal_type.present?, proposal_type:,
        requires_human_authorization: rung[:step] >= 8,
        action: action_for(rung, ctx),
        proposal_draft: proposal_type && proposal_draft(rung, proposal_type, ctx)
      }
    end

    def action_for(rung, ctx)
      cap = ctx[:capability_key]
      first = rung[:candidates].first
      keys = ctx[:open_wos].map(&:key).first(5).join(", ").presence || "the affected Work Orders"
      case rung[:step]
      when 1 then "Assign #{keys} to #{first[:agent][:handle]} (#{first[:org_unit][:key]})."
      when 2 then "Apply skill #{rung[:skills].first} to a staffed #{cap} agent before the next run."
      when 3 then "Request training for the staffed #{cap} agents using the rejected work as cases."
      when 4 then "Borrow #{first[:agent][:handle]} from #{first[:org_unit][:key]} for #{keys}."
      when 5 then "Raise a cross-company Work Order to #{first[:company][:key]} (#{first[:agent][:handle]}) for #{keys}."
      when 6 then "Draft a temporary specialist proposal for #{cap} in #{ctx[:company].key}; complete costs, risks and pilot before submitting."
      when 7 then "Draft a temporary team proposal for #{cap} in #{ctx[:company].key}; complete costs, risks and pilot before submitting."
      else "Draft a permanent role proposal for #{cap} in #{ctx[:company].key}; it needs human authorization and two independent reviews."
      end
    end

    # A partial organization-change-proposal.v1: the evidence-derived parts.
    # Costs, risks, pilot plan, evaluation criteria and the key are left to the
    # person who submits it; nothing here is estimated.
    def proposal_draft(rung, proposal_type, ctx)
      cap = ctx[:capability_key]
      unit = @owning_units.fetch(cap, []).find { _1.company_id == ctx[:company].id } ||
             ctx[:work_orders].filter_map(&:responsible_org_unit).first || ctx[:company].root_unit
      head = unit&.head_position || ctx[:company].ceo_position
      role = unit && Workforce::Position.current.where(org_unit: unit).includes(:role).order(:sort_order, :key).first&.role
      open_questions = [ "Estimate setup and monthly operating cost.", "Describe risks, the pilot plan and evaluation criteria." ]
      open_questions << "Choose a role for the new position (no current position in #{unit&.key || 'the unit'} to copy from)." unless role

      {
        proposal_type:,
        title: "#{rung[:option].humanize} for #{@capabilities[cap]&.name || cap} in #{ctx[:company].name}".first(200),
        problem: problem_statement(ctx),
        capability_gap: "#{cap} in #{ctx[:company].key}".first(2000),
        human_authorization_required: rung[:step] >= 8,
        evidence_refs: ctx[:work_orders].first(10).map do |wo|
          { kind: "work_order", id: wo.id, digest: nil, summary: "#{wo.key} (#{wo.state}) requires #{cap}".first(1000) }
        end,
        alternatives_evaluated: evaluate_ladder(ctx).first(rung[:step]).map { { step: _1[:step], option: _1[:option], feasible: _1[:feasible], reason: _1[:reason] } },
        duplication_assessment: {
          overlapping_capabilities: [ cap ],
          overlapping_units: @owning_units.fetch(cap, []).map(&:key),
          duplication_risk: @owning_units.fetch(cap, []).any? ? "low" : "none",
          rationale: @owning_units.fetch(cap, []).any? ? "Units already own #{cap} but have no healthy staffed agent with capacity." : "No current unit owns #{cap}."
        },
        interventions: role && head ? draft_interventions(proposal_type, cap, unit, role, head, ctx) : [],
        open_questions:
      }
    end

    def problem_statement(ctx)
      parts = []
      parts << "#{ctx[:open_wos].size} open Work Order(s) in #{ctx[:company].name} require #{ctx[:capability_key]} and no active agent is staffed for it there." if ctx[:unmatched]
      parts << "#{ctx[:failure_count]} failed, blocked or QA-rejected attempt(s) on Work Orders requiring #{ctx[:capability_key]}." if ctx[:repeated_failure]
      parts.join(" ").first(4000)
    end

    def draft_interventions(proposal_type, cap, unit, role, head, ctx)
      slug = cap.tr(".", "-").first(40)
      expires_at = proposal_type == "permanent_role" ? nil : (@now + DRAFT_EXPIRY_DAYS.days).utc.change(usec: 0).iso8601
      if proposal_type == "temporary_team"
        team_key = "#{ctx[:company].key}.temp-#{slug}-team"
        position_key = "#{team_key}.lead"
        [
          { id: "IV-1", kind: "create_temporary_team", unit_key: team_key, name: "Temporary #{cap} team".first(200),
            parent_unit_key: ctx[:company].root_unit&.key || unit.key, mandate: "Clear the open #{cap} Work Orders.", expires_at:,
            owns_capabilities: [ { capability_key: cap, name: @capabilities[cap] ? nil : cap, accountability: "contributor" } ] },
          { id: "IV-2", kind: "create_position", position_key:, title: "Temporary #{cap} lead".first(200), org_unit_key: team_key,
            role_key: role.key, reports_to_position_key: head.key, heads_unit: true, expires_at: },
          { id: "IV-3", kind: "create_agent", handle: position_key, display_name: "Temporary #{cap} lead".first(200), position_key:, expires_at: }
        ]
      else
        position_key = "#{unit.key}.#{proposal_type == 'permanent_role' ? '' : 'temp-'}#{slug}-specialist"
        title = "#{proposal_type == 'permanent_role' ? '' : 'Temporary '}#{cap} specialist".first(200)
        [
          { id: "IV-1", kind: "create_position", position_key:, title:, org_unit_key: unit.key, role_key: role.key,
            reports_to_position_key: head.key, heads_unit: false, expires_at: },
          { id: "IV-2", kind: "create_agent", handle: position_key, display_name: title, position_key:, expires_at: }
        ]
      end
    end

    def evidence(work_orders, failed_runs, rejected_episodes, rework)
      wo_keys = work_orders.index_by(&:id).transform_values(&:key)
      items = work_orders.map { { kind: "work_order", id: _1.id, work_order_key: _1.key, summary: "#{_1.key}: #{_1.title} (#{_1.state})" } }
      items += failed_runs.map { { kind: "agent_run", id: _1.id, work_order_key: wo_keys[_1.work_order_id], summary: "Run #{_1.status} on #{wo_keys[_1.work_order_id]}" } }
      items += rejected_episodes.map do |episode|
        { kind: "experience_episode", id: episode.id, work_order_key: wo_keys[episode.work_order_id],
          summary: "Independent QA outcome #{episode.outcome_status} on #{wo_keys[episode.work_order_id]}" }
      end
      items += rework.map do |transition|
        { kind: "work_order_transition", id: transition.id, work_order_key: wo_keys[transition.work_order_id],
          summary: "Rework requested on #{wo_keys[transition.work_order_id]}" }
      end
      items.first(50)
    end

    def authors(episode)
      Array(episode.payload["agents"]).select { %w[author repairer].include?(_1["participation"]) }.filter_map { _1["agent_id"] }
    end

    def capacity?(agent)
      @active_runs_by_agent.fetch(agent.id, 0) < MAX_ACTIVE_RUNS
    end

    def span_days(work_orders)
      times = work_orders.map(&:created_at)
      ((times.max - times.min) / 1.day).floor
    end
  end
end
