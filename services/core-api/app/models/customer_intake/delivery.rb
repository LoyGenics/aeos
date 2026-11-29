module CustomerIntake
  # Delivery and customer acceptance (ADR-0025). A person delivers a request once
  # every required item of the approved plan is accepted by its independent
  # reviewer; the accepted Work Orders move to `delivered` in the same step. The
  # customer's answer is recorded by a person on the customer's behalf (customers
  # are not principals yet): acceptance closes the request, a revision request
  # reopens it for replanning.
  module Delivery
    class Error < StandardError; end
    class NotPermitted < StandardError; end

    DELIVERABLE_STATES = %w[planned in_delivery].freeze

    module_function

    def deliver!(request:, principal:, note:, actor:)
      raise NotPermitted, "only a person can deliver a customer request" unless principal.human?

      note = note.to_s.strip.presence&.first(2000)
      CustomerRequest.transaction do
        request.lock!
        raise Error, "#{request.key} is #{request.state}; it can be delivered when planned or in delivery" unless DELIVERABLE_STATES.include?(request.state)

        plan = request.plans.status_approved.first or raise Error, "#{request.key} has no approved plan"
        work_orders = WorkManagement::WorkOrder.where(id: plan.work_order_map.values).index_by(&:id)
        pending = plan.items_list.select { _1["required"] }.filter_map do |item|
          wo = work_orders.fetch(plan.work_order_map.fetch(item["ref"]))
          "#{wo.key} (#{wo.state})" unless Progress::SATISFIED_STATES.include?(wo.state)
        end
        raise Error, "not every required Work Order is accepted: #{pending.join(', ')}" if pending.any?

        to_deliver = work_orders.values.select(&:state_accepted?)
        parent = request.parent_work_order
        to_deliver << parent if parent&.state_accepted?
        unmanageable = to_deliver.reject { WorkManagement::WorkOrderPolicy.new(principal, _1).transition? }
        raise NotPermitted, "delivering needs manage rights on #{unmanageable.map { _1.company.key }.uniq.sort.join(', ')}" if unmanageable.any?

        to_deliver.each do |wo|
          WorkManagement::Lifecycle.transition!(work_order: wo, event: "deliver", actor:, reason: "Delivered with #{request.key}")
        end
        now = Time.current
        Lifecycle.transition!(request:, event: "deliver", via: "delivery", actor:, reason: note,
                              data: { plan_version: plan.version, delivered_work_order_keys: to_deliver.map(&:key).sort }) do |r|
          r.delivered_at = now
          r.delivered_by = principal
          r.delivery_note = note
          r.customer_acceptance = nil
          r.customer_acceptance_note = nil
          r.customer_acceptance_recorded_at = nil
          r.customer_acceptance_recorded_by = nil
        end
      end
    end

    def record_acceptance!(request:, principal:, decision:, note:, actor:)
      decision = decision.to_s
      note = note.to_s.strip.presence&.first(2000)
      raise NotPermitted, "only a person can record the customer's decision" unless principal.human?
      raise Error, "decision must be one of #{CustomerRequest::ACCEPTANCE_DECISIONS.join(', ')}" unless CustomerRequest::ACCEPTANCE_DECISIONS.include?(decision)
      raise Error, "a revision request needs a note describing what the customer wants changed" if decision == "revision_requested" && note.blank?

      CustomerRequest.transaction do
        request.lock!
        raise Error, "#{request.key} is #{request.state}; the customer's decision is recorded after delivery" unless request.state_delivered?
        raise Error, "the customer's decision on this delivery is already recorded (#{request.customer_acceptance})" if request.customer_acceptance

        now = Time.current
        record = lambda do |r|
          r.customer_acceptance = decision
          r.customer_acceptance_note = note
          r.customer_acceptance_recorded_at = now
          r.customer_acceptance_recorded_by = principal
        end
        if decision == "accepted"
          record.call(request)
          request.save!
          Lifecycle.record!(request:, event: "customer_accepted", actor:, reason: note)
          Governance::AuditEvent.record!(enterprise: request.enterprise, action: "customer_request.customer_accepted", actor:, subject: request,
                                         occurred_at: now, data: { note: })
          request
        else
          Lifecycle.transition!(request:, event: "request_revision", via: "customer_acceptance", actor:, reason: note, &record)
        end
      end
    end
  end
end
