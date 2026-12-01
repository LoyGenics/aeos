module WorkManagement
  # Authoritative Work Order state machine backed by
  # packages/contracts/schemas/work/work-order-lifecycle.v1.json.
  # Enforces allowed transitions, runaway caps (max_retries, max_rework_cycles,
  # max_delegation_depth), blocking dependencies (ADR-0025), approval gates,
  # independent reviewer checks, audit
  # records, and transactional outbox event publication.
  module Lifecycle
    class TransitionError < StandardError; end
    # An idempotency key already names a Work Order of another company. The
    # replay never returns it: the caller may not be able to see it (ADR-0004).
    class IdempotencyConflict < TransitionError; end

    module_function

    def definition
      @definition ||= JSON.parse(Aeos::Contracts.root.join("schemas/work/work-order-lifecycle.v1.json").read).freeze
    end

    def create!(enterprise:, company:, requester_principal:, attributes:, actor:)
      attrs = attributes.deep_stringify_keys
      idempotency_key = attrs["idempotency_key"].presence

      if idempotency_key
        existing = WorkOrder.find_by(enterprise:, idempotency_key:)
        if existing
          # A replay is answered only within the company it was first made for.
          raise IdempotencyConflict, "idempotency_key is already used; choose a different key" unless existing.company_id == company.id

          return [ existing, false ]
        end
      end

      parent = nil
      if attrs["parent_work_order_id"].present?
        # Callers resolve the parent through the principal's policy scope first
        # (an invisible parent is "not found"); this lookup only fixes the tenant.
        parent = WorkOrder.find_by(enterprise:, id: attrs["parent_work_order_id"])
        raise TransitionError, "parent work order not found in enterprise" unless parent

        next_depth = parent.delegation_depth + 1
        if next_depth > parent.max_delegation_depth
          raise TransitionError, "delegation depth limit reached (#{parent.max_delegation_depth})"
        end
      end

      now = Time.current
      WorkOrder.transaction do
        key = attrs["key"].presence || WorkOrder.next_key(enterprise)
        work_order = WorkOrder.create!(
          enterprise:,
          company:,
          parent_work_order: parent,
          requesting_company_id: attrs["requesting_company_id"],
          key:,
          title: attrs["title"],
          description: attrs["description"],
          state: definition.fetch("initial"),
          requester_principal:,
          responsible_org_unit_id: attrs["responsible_org_unit_id"],
          responsible_agent_id: attrs["responsible_agent_id"],
          required_capabilities: attrs.fetch("required_capabilities", []),
          requirements: attrs.fetch("requirements", []),
          acceptance_criteria: attrs.fetch("acceptance_criteria", []),
          deliverables: attrs.fetch("deliverables", []),
          dependencies: attrs.fetch("dependencies", []),
          budget: attrs.fetch("budget", {}),
          risk: attrs.fetch("risk", {}),
          approval_policy: attrs.fetch("approval_policy", {}),
          deadline_at: attrs["deadline_at"],
          idempotency_key:
        )

        Governance::AuditEvent.record!(
          enterprise:,
          action: "work_order.created",
          actor:,
          subject: work_order,
          subject_key: work_order.key,
          data: { company_key: company.key, state: work_order.state, risk_classification: work_order.risk_classification },
          occurred_at: now
        )

        Governance::Events.publish!(
          event_type: "work_order.created",
          enterprise:,
          subject: work_order,
          company_id: company.id,
          work_order_id: work_order.id,
          actor:,
          occurred_at: now,
          data: {
            work_order_id: work_order.id,
            work_order_key: work_order.key,
            company_id: company.id,
            title: work_order.title,
            state: work_order.state,
            risk_classification: work_order.risk_classification,
            parent_work_order_id: work_order.parent_work_order_id
          }
        )

        if work_order.responsible_org_unit_id.present? || work_order.responsible_agent_id.present?
          Governance::Events.publish!(
            event_type: "work_order.assigned",
            enterprise:,
            subject: work_order,
            company_id: company.id,
            work_order_id: work_order.id,
            actor:,
            occurred_at: now,
            data: {
              work_order_id: work_order.id,
              work_order_key: work_order.key,
              responsible_org_unit_id: work_order.responsible_org_unit_id,
              responsible_agent_id: work_order.responsible_agent_id
            }
          )
        end

        [ work_order, true ]
      end
    end

    # `idempotency_key` (optional, ADR-0037): the first successful request with a
    # key stores it on its transition; a replay by the same principal with the
    # same request returns that transition without changing anything, and any
    # other use of the key on this Work Order raises IdempotencyConflict. The
    # lookup happens under the Work Order row lock, so concurrent replays wait.
    def transition!(work_order:, event:, actor:, to_state: nil, reason: nil, approval_id: nil, blocking_approval_id: nil, reviewer_principal: nil,
                    idempotency_key: nil)
      event_name = event.to_s
      now = Time.current
      request_digest = idempotency_key && transition_request_digest(event_name, to_state, reason, approval_id, blocking_approval_id)

      WorkOrder.transaction do
        work_order.lock!
        if idempotency_key && (stored = work_order.transitions.find_by(idempotency_key:))
          unless stored.request_digest == request_digest && stored.actor_principal_id.present? && stored.actor_principal_id == actor.principal_id
            raise IdempotencyConflict, "idempotency_key was already used on #{work_order.key} for a different transition request"
          end

          next [ work_order, stored ]
        end
        from_state = work_order.state

        spec = resolve_transition_spec(from_state, event_name, to_state)
        target_state = spec.fetch("to")

        enforce_runaway_limits!(work_order, spec)
        enforce_dependencies!(work_order, event_name)
        enforce_approval_gate!(work_order, spec, approval_id:)
        enforce_independent_reviewer!(work_order, spec, actor:, reviewer_principal:)

        work_order.state = target_state
        work_order.save!

        transition = WorkOrderTransition.create!(
          enterprise: work_order.enterprise,
          work_order:,
          from_state:,
          to_state: target_state,
          event: event_name,
          reason: reason.presence,
          actor_principal_id: actor.principal_id,
          actor_display: actor.display_name,
          correlation_id: Current.correlation_id,
          occurred_at: now,
          idempotency_key:,
          request_digest:
        )

        Governance::AuditEvent.record!(
          enterprise: work_order.enterprise,
          action: "work_order.state_changed",
          actor:,
          subject: work_order,
          subject_key: work_order.key,
          data: { from_state:, to_state: target_state, event: event_name, reason: reason.presence },
          occurred_at: now
        )

        Governance::Events.publish!(
          event_type: "work_order.state_changed",
          enterprise: work_order.enterprise,
          subject: work_order,
          company_id: work_order.company_id,
          work_order_id: work_order.id,
          actor:,
          occurred_at: now,
          data: {
            work_order_id: work_order.id,
            work_order_key: work_order.key,
            from_state:,
            to_state: target_state,
            event: event_name,
            reason: reason.presence
          }
        )

        if target_state == "ready"
          approval = ensure_before_execution_approval!(work_order, actor:)
          # A standing approval policy (ADR-0018) may already have approved it: advance as the policy.
          if approval&.status_approved? && approval.resolved_by_policy_id.present?
            transition!(work_order:, event: "approve", approval_id: approval.id,
                        actor: Governance::Actor.system("standing-approval-policy:#{approval.resolved_by_policy_id}"),
                        reason: approval.resolution_note)
          end
        end

        if target_state == "blocked"
          Governance::Events.publish!(
            event_type: "work_order.blocked",
            enterprise: work_order.enterprise,
            subject: work_order,
            company_id: work_order.company_id,
            work_order_id: work_order.id,
            actor:,
            occurred_at: now,
            data: {
              work_order_id: work_order.id,
              work_order_key: work_order.key,
              reason: reason.presence || "Work order blocked",
              blocking_approval_id: blocking_approval_id.presence
            }
          )
        end

        [ work_order, transition ]
      end
    end

    # A person approving a Work Order's before_execution approval is the decision to
    # execute it, so a Work Order still in `ready` advances to `approved` in the same
    # step, recorded as theirs. Their resolve permission equals the transition
    # permission (manage rights on the company); rejections never move the Work Order.
    def advance_after_approval!(approval:, actor:)
      return nil unless approval.status_approved? && approval.kind == "before_execution"

      work_order = approval.work_order
      return nil unless work_order && approval.subject_type == WorkOrder.name && approval.subject_id == work_order.id
      return nil unless work_order.reload.state == "ready"

      transition!(work_order:, event: "approve", approval_id: approval.id, actor:,
                  reason: "Approval #{approval.id} approved by #{actor.display_name}")
    end

    def transition_request_digest(event_name, to_state, reason, approval_id, blocking_approval_id)
      Digest::SHA256.hexdigest(Aeos::CanonicalJson.generate(
        "event" => event_name, "to_state" => to_state.to_s.presence, "reason" => reason.to_s.presence,
        "approval_id" => approval_id.to_s.presence, "blocking_approval_id" => blocking_approval_id.to_s.presence
      ))
    end
    private_class_method :transition_request_digest

    def resolve_transition_spec(from_state, event_name, to_state)
      candidates = definition.fetch("transitions").select { |t| t["from"] == from_state && t["event"] == event_name }
      candidates.select! { |t| t["to"] == to_state.to_s } if to_state.present?

      if candidates.empty?
        raise TransitionError, "transition '#{event_name}' is not allowed from state '#{from_state}'#{to_state.present? ? " to '#{to_state}'" : ''}"
      end
      if candidates.size > 1
        targets = candidates.map { _1["to"] }.join(", ")
        raise TransitionError, "transition '#{event_name}' from '#{from_state}' requires to_state (#{targets})"
      end

      candidates.first
    end
    private_class_method :resolve_transition_spec

    def enforce_runaway_limits!(work_order, spec)
      case spec["counts_against"]
      when "max_retries"
        if work_order.retries_used >= work_order.max_retries
          raise TransitionError, "retry limit reached (#{work_order.max_retries})"
        end

        work_order.retries_used += 1
      when "max_rework_cycles"
        if work_order.rework_cycles_used >= work_order.max_rework_cycles
          raise TransitionError, "rework cycle limit reached (#{work_order.max_rework_cycles})"
        end

        work_order.rework_cycles_used += 1
      end
    end
    private_class_method :enforce_runaway_limits!

    # A Work Order is not queued or started while a `blocks` dependency is not
    # accepted yet (ADR-0025).
    def enforce_dependencies!(work_order, event_name)
      return unless Dependencies::GATED_EVENTS.include?(event_name)

      unmet = Dependencies.unmet_blocking(work_order)
      return if unmet.empty?

      raise TransitionError, "#{work_order.key} waits for dependencies that are not accepted yet: #{unmet.map { "#{_1.key} (#{_1.state})" }.join(', ')}"
    end
    private_class_method :enforce_dependencies!

    def enforce_approval_gate!(work_order, spec, approval_id:)
      return unless spec["requires_approval"]

      approvals = work_order.approvals.status_approved
      approvals = approvals.where(id: approval_id) if approval_id.present?
      return if approvals.exists?

      raise TransitionError, "an approved approval record is required before transitioning to 'approved'"
    end
    private_class_method :enforce_approval_gate!

    # Accepting work is a person's decision (ADR-0012: agents never approve or
    # accept; ADR-0018: acceptance stays a manual, independent decision). Services
    # (the workflow worker) and AI principals keep their own transitions — enqueue,
    # start, submit_for_review, fail — but never one flagged
    # requires_independent_reviewer. When independent review is required (always
    # for medium risk and above) the person must not be an author of the work.
    def enforce_independent_reviewer!(work_order, spec, actor:, reviewer_principal:)
      return unless spec["requires_independent_reviewer"]

      reviewer_id = reviewer_principal&.id || actor.principal_id
      raise TransitionError, "independent review requires an authenticated reviewer principal" if reviewer_id.blank?

      reviewer_kind = reviewer_principal&.kind || actor.type
      unless reviewer_kind == "human" && actor.type == "human"
        raise TransitionError, "only a person can #{spec['event']} work; #{reviewer_kind} principals never accept work (ADR-0012)"
      end
      return unless work_order.independent_review_required?

      author_principal_ids = Set.new
      author_principal_ids.merge(work_order.transitions.where(event: "submit_for_review").where.not(actor_principal_id: nil).pluck(:actor_principal_id))
      run_agent_ids = work_order.agent_runs.pluck(:agent_id).uniq
      if run_agent_ids.any?
        author_principal_ids.merge(Identity::Principal.where(enterprise_id: work_order.enterprise_id, agent_id: run_agent_ids).pluck(:id))
      end
      author_principal_ids.add(work_order.requester_principal_id) if author_principal_ids.empty?

      if author_principal_ids.include?(reviewer_id)
        raise TransitionError, "independent review required: author cannot accept their own work"
      end
    end
    private_class_method :enforce_independent_reviewer!

    def ensure_before_execution_approval!(work_order, actor:)
      return nil if work_order.approvals.where(kind: "before_execution", status: %w[pending approved]).exists?

      Governance::ApprovalResolver.request!(
        enterprise: work_order.enterprise,
        subject: work_order,
        kind: "before_execution",
        actor:,
        company: work_order.company,
        work_order:,
        author_principal: work_order.requester_principal,
        independent_review_required: work_order.independent_review_required?
      )
    end
    private_class_method :ensure_before_execution_approval!
  end
end
