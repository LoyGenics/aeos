module Finance
  # Aggregates external resource consumption and cost strictly separated by
  # measurement provenance (`actual`, `estimated`, `allocated_subscription`,
  # `unknown`) and execution phase. Internal chargebacks are excluded from
  # external spend and estimates are never summed with actuals.
  module CostSummary
    module_function

    # `agent_scope` is the principal's visible agents (Workforce::AgentPolicy):
    # cost of other agents is still counted, but grouped as `not_visible`.
    def call(enterprise:, company_ids:, company_key: nil, work_order_key: nil, agent_scope: nil)
      base = UsageEvent.where(enterprise:, company_id: company_ids)
      if company_key.present?
        company = Organizations::Company.find_by(enterprise:, id: company_ids, key: company_key)
        base = company ? base.where(company_id: company.id) : base.none
      end
      if work_order_key.present?
        wo = WorkManagement::WorkOrder.find_by(enterprise:, company_id: company_ids, key: work_order_key)
        base = wo ? base.where(work_order_id: wo.id) : base.none
      end

      internal_chargeback_excluded_count = base.where(internal_chargeback: true).count
      events = base.external_only.to_a

      by_measurement = {}
      UsageEvent::MEASUREMENTS.each do |measurement|
        group = events.select { _1.measurement == measurement }
        by_measurement[measurement] = summarize_group(group, unknown: measurement == "unknown")
      end

      by_phase = events.group_by(&:phase).sort.to_h do |phase, phase_events|
        phase_breakdown = UsageEvent::MEASUREMENTS.each_with_object({}) do |measurement, acc|
          subset = phase_events.select { _1.measurement == measurement }
          next if subset.empty?

          acc[measurement] = summarize_group(subset, unknown: measurement == "unknown")
        end
        [ phase, phase_breakdown ]
      end

      {
        event_count: events.size,
        internal_chargeback_excluded_count:,
        by_measurement:,
        by_phase:,
        by_org_unit: by_org_unit(events, company_ids),
        by_agent: by_agent(events, agent_scope)
      }
    end

    # Department breakdown (C-20.3-02): the org unit recorded on each usage
    # event (the agent's primary unit when the run completed).
    def by_org_unit(events, company_ids)
      ids = events.filter_map(&:org_unit_id).uniq
      units = Organizations::OrgUnit.where(id: ids, company_id: company_ids).includes(:company).index_by(&:id)
      breakdown(events) { |e| e.org_unit_id.nil? ? [ "unattributed", nil ] : [ units[e.org_unit_id] ? "attributed" : "not_visible", units[e.org_unit_id] ] }
        .sort_by { |entry| [ ATTRIBUTION_ORDER.index(entry[:attribution]), entry[:subject]&.key.to_s ] }
        .map { |entry| entry.merge(org_unit: entry.delete(:subject)) }
    end

    def by_agent(events, agent_scope)
      ids = events.filter_map(&:agent_id).uniq
      agents = agent_scope ? agent_scope.where(id: ids).index_by(&:id) : {}
      breakdown(events) { |e| e.agent_id.nil? ? [ "unattributed", nil ] : [ agents[e.agent_id] ? "attributed" : "not_visible", agents[e.agent_id] ] }
        .sort_by { |entry| [ ATTRIBUTION_ORDER.index(entry[:attribution]), entry[:subject]&.handle.to_s ] }
        .map { |entry| entry.merge(agent: entry.delete(:subject)) }
    end

    ATTRIBUTION_ORDER = %w[attributed not_visible unattributed].freeze

    # Groups events by the yielded [attribution, subject] and keeps every
    # measurement provenance separate, as the top-level summary does.
    def breakdown(events)
      events.group_by { |event| yield(event) }.map do |(attribution, subject), group|
        {
          attribution:, subject:, event_count: group.size,
          by_measurement: UsageEvent::MEASUREMENTS.to_h { |m| [ m, summarize_group(group.select { _1.measurement == m }, unknown: m == "unknown") ] }
        }
      end
    end
    private_class_method :by_org_unit, :by_agent, :breakdown

    def summarize_group(events, unknown:)
      grouped = events.group_by { |e| [ e.kind, e.unit, e.currency ] }
      grouped.sort_by { |k, _| k.map(&:to_s) }.map do |(kind, unit, currency), items|
        total = unknown ? nil : format_decimal(items.sum(BigDecimal("0")) { |e| e.amount || BigDecimal("0") })
        {
          kind:,
          unit:,
          currency:,
          event_count: items.size,
          total:
        }
      end
    end
    private_class_method :summarize_group

    def format_decimal(value)
      return "0" if value.zero?

      str = value.to_s("F")
      str = str.sub(/(\.[0-9]*[1-9])0+\z/, '\1').sub(/\.0+\z/, "")
      str
    end
    private_class_method :format_decimal
  end
end
