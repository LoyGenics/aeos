module CustomerIntake
  # Customer request intake and state machine backed by
  # packages/contracts/schemas/work/customer-request-lifecycle.v1.json
  # (ADR-0025). Every change writes the append-only request ledger, an audit
  # event and an outbox event in one transaction. Transitions marked `via` in the
  # contract happen only inside their owning service (plan decision, delivery,
  # customer acceptance); `human_only` transitions refuse non-human actors.
  module Lifecycle
    class Error < StandardError; end
    # The idempotency key already names a request of another company; it is never
    # returned to this caller (who may not be able to see it, ADR-0004).
    class IdempotencyConflict < Error; end

    module_function

    def definition
      @definition ||= JSON.parse(Aeos::Contracts.root.join("schemas/work/customer-request-lifecycle.v1.json").read).freeze
    end

    def create!(enterprise:, company:, principal:, attributes:, actor:)
      attrs = attributes.deep_stringify_keys
      idempotency_key = attrs["idempotency_key"].presence
      if idempotency_key
        existing = CustomerRequest.find_by(enterprise:, idempotency_key:)
        if existing
          raise IdempotencyConflict, "idempotency_key is already used; choose a different key" unless existing.company_id == company.id

          return [ existing, false ]
        end
      end

      now = Time.current
      CustomerRequest.transaction do
        request = CustomerRequest.create!(
          enterprise:, company:, requesting_company_id: attrs["requesting_company_id"],
          key: CustomerRequest.next_key(enterprise), title: attrs["title"].to_s.strip,
          requester_name: attrs["requester_name"].to_s.strip, requester_contact: attrs["requester_contact"].to_s.strip.presence,
          requester_organization: attrs["requester_organization"].to_s.strip.presence,
          problem_statement: attrs["problem_statement"].to_s.strip, desired_outcome: attrs["desired_outcome"].to_s.strip,
          constraints: Array(attrs["constraints"]).map { _1.is_a?(String) ? _1.strip : _1 },
          attachments: Array(attrs["attachments"]), priority: attrs["priority"].presence || "normal",
          state: definition.fetch("initial"), submitted_by: principal, idempotency_key:
        )
        write_ledger!(request, event: "received", from_state: request.state, to_state: request.state, actor:, occurred_at: now,
                      reason: nil, data: { priority: request.priority })
        Governance::AuditEvent.record!(enterprise:, action: "customer_request.received", actor:, subject: request, occurred_at: now,
                                       data: { company_key: company.key, priority: request.priority })
        Governance::Events.publish!(
          event_type: "customer_request.received", enterprise:, subject: request, company_id: company.id, actor:, occurred_at: now,
          data: { customer_request_id: request.id, customer_request_key: request.key, company_id: company.id,
                  requesting_company_id: request.requesting_company_id, priority: request.priority }
        )
        [ request, true ]
      end
    end

    # Applies a lifecycle event. The optional block may set further columns on the
    # locked request before it is saved (delivery and acceptance records).
    def transition!(request:, event:, actor:, reason: nil, via: nil, data: {})
      event = event.to_s
      reason = reason.to_s.strip.presence&.first(2000)
      now = Time.current

      CustomerRequest.transaction do
        request.lock!
        from_state = request.state
        spec = definition.fetch("transitions").find { _1["from"] == from_state && _1["event"] == event }
        raise Error, "transition '#{event}' is not allowed from state '#{from_state}'" unless spec
        raise Error, "'#{event}' happens only through the #{spec['via'].tr('_', ' ')}" if spec["via"] && spec["via"] != via
        raise Error, "'#{event}' requires a reason" if spec["requires_reason"] && reason.blank?
        raise Error, "'#{event}' is a decision only a person can make" if spec["human_only"] && actor.type != "human"

        request.state = spec.fetch("to")
        request.decline_reason = reason if event == "decline"
        yield request if block_given?
        request.save!

        write_ledger!(request, event:, from_state:, to_state: request.state, actor:, occurred_at: now, reason:, data:)
        Governance::AuditEvent.record!(enterprise: request.enterprise, action: "customer_request.state_changed", actor:, subject: request,
                                       occurred_at: now, data: { from_state:, to_state: request.state, event:, reason: })
        Governance::Events.publish!(
          event_type: "customer_request.state_changed", enterprise: request.enterprise, subject: request,
          company_id: request.company_id, work_order_id: request.parent_work_order_id, actor:, occurred_at: now,
          data: { customer_request_id: request.id, customer_request_key: request.key, from_state:, to_state: request.state, event:, reason: }
        )
        request
      end
    end

    # Ledger entry for something that happened to the request without a state change.
    def record!(request:, event:, actor:, reason: nil, data: {})
      write_ledger!(request, event:, from_state: request.state, to_state: request.state, actor:, occurred_at: Time.current,
                    reason: reason.to_s.strip.presence&.first(2000), data:)
    end

    def write_ledger!(request, event:, from_state:, to_state:, actor:, occurred_at:, reason:, data:)
      RequestEvent.create!(
        enterprise_id: request.enterprise_id, customer_request: request, event:, from_state:, to_state:, reason:, data:,
        actor_principal_id: actor.principal_id, actor_display: actor.display_name, correlation_id: Current.correlation_id, occurred_at:
      )
    end
    private_class_method :write_ledger!
  end
end
