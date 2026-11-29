module Finance
  # Aggregates external resource consumption and cost strictly separated by
  # measurement provenance (`actual`, `estimated`, `allocated_subscription`,
  # `unknown`) and execution phase. Internal chargebacks are excluded from
  # external spend and estimates are never summed with actuals.
  module CostSummary
    module_function

    def call(enterprise:, company_ids:, company_key: nil, work_order_key: nil)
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
        by_phase:
      }
    end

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
