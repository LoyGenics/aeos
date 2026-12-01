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
    # A Business Analyst question blocks the transition (ADR-0032).
    class ClarificationRequired < TransitionError
      attr_reader :open_questions

      def initialize(message, open_questions: [])
        super(message)
        @open_questions = open_questions
      end
    end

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
          # ADR-0040: defaults to the parent's classification, else `internal`.
          data_classification: attrs["data_classification"].presence || parent&.data_classification || "internal",
          deadline_at: attrs["deadline_at"],
          idempotency_key:
        )

        Governance::AuditEvent.record!(
          enterprise:,
          action: "work_order.created",
          actor:,
          subject: work_order,
          subject_key: work_order.key,
          data: { company_key: company.key, state: work_order.state, risk_classification: work_order.risk_classification,
                  data_classification: work_order.data_classification },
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
                    reason_code: nil, idempotency_key: nil)
      event_name = event.to_s
      reason_code = reason_code.presence
      now = Time.current
      request_digest = idempotency_key && transition_request_digest(event_name, to_state, reason, approval_id, blocking_approval_id, reason_code)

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
        enforce_clarifications!(work_order, from_state:, target_state:, event_name:, reason_code:)
        enforce_unblock_to_queue!(work_order, from_state:, target_state:)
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
          reason_code:,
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
          data: { from_state:, to_state: target_state, event: event_name, reason: reason.presence }.merge(reason_code ? { reason_code: } : {}),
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
          }.merge(reason_code ? { reason_code: } : {})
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
            }.merge(reason_code ? { reason_code: } : {})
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

    def transition_request_digest(event_name, to_state, reason, approval_id, blocking_approval_id, reason_code)
      Digest::SHA256.hexdigest(Aeos::CanonicalJson.generate(
        "event" => event_name, "to_state" => to_state.to_s.presence, "reason" => reason.to_s.presence,
        "approval_id" => approval_id.to_s.presence, "blocking_approval_id" => blocking_approval_id.to_s.presence,
        "reason_code" => reason_code.to_s.presence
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

    # Business Analyst questions (ADR-0032): nothing reaches `ready` while a blocking
    # question is open, a Work Order blocked for clarification unblocks only to
    # `clarifying` (its requirements changed: it passes ready and approval again),
    # and `clarification_required` is recorded only with a block that a recorded
    # open blocking question backs.
    def enforce_clarifications!(work_order, from_state:, target_state:, event_name:, reason_code:)
      if reason_code
        unless Clarifications::REASON_CODES.include?(reason_code) && event_name == "block"
          raise TransitionError, "reason_code must be one of #{Clarifications::REASON_CODES.join(', ')} and is accepted only with event 'block'"
        end
        if reason_code == "clarification_required" && !Clarifications.open_blocking(work_order).exists?
          raise TransitionError, "blocking for clarification requires an open blocking question recorded for #{work_order.key}"
        end
      end

      if from_state == "blocked" && !%w[clarifying cancelled].include?(target_state) && Clarifications.blocked_for_clarification?(work_order)
        raise ClarificationRequired.new(
          "#{work_order.key} is blocked for clarification: its requirements changed, so it unblocks only to 'clarifying' and passes 'ready' and approval again",
          open_questions: open_question_labels(work_order)
        )
      end
      return unless target_state == "ready"

      open = Clarifications.open_blocking(work_order).to_a
      return if open.empty?

      raise ClarificationRequired.new(
        "#{work_order.key} has #{open.size} unanswered blocking question(s) from the business analyst; the requester must answer them before it is ready",
        open_questions: open.map { "#{_1.label}: #{_1.question.truncate(200)}" }
      )
    end
    private_class_method :enforce_clarifications!

    # `blocked → queued` resumes approved work only (QA4-CP-1): the block must have
    # interrupted a queued or running order, an approval resolved after the latest
    # clarification answer must exist, and no blocking question may be open.
    # Anything else unblocks to `clarifying` or `ready` and is approved again, so a
    # block can never be used to skip approval.
    def enforce_unblock_to_queue!(work_order, from_state:, target_state:)
      return unless from_state == "blocked" && target_state == "queued"

      blocked_from = work_order.transitions.where(to_state: "blocked").reorder(:occurred_at, :id).last&.from_state
      unless %w[queued running].include?(blocked_from)
        raise TransitionError, "#{work_order.key} was blocked from '#{blocked_from || 'unknown'}', before it was queued; " \
                               "unblock it to 'clarifying' or 'ready' and have it approved"
      end
      if Clarifications.open_blocking(work_order).exists?
        raise ClarificationRequired.new("#{work_order.key} has unanswered blocking questions; it cannot be queued",
                                        open_questions: open_question_labels(work_order))
      end
      return if current_approvals(work_order.approvals.where(kind: "before_execution").status_approved, work_order).exists?

      raise TransitionError, "#{work_order.key} has no approval resolved after its latest clarification answer; " \
                             "unblock it to 'clarifying' or 'ready' and have it approved again"
    end
    private_class_method :enforce_unblock_to_queue!

    def open_question_labels(work_order)
      Clarifications.current(work_order).open.map { "#{_1.label}#{_1.blocking ? ' (blocking)' : ''}: #{_1.question.truncate(200)}" }
    end
    private_class_method :open_question_labels

    # An approval resolved before the latest clarification answer approved other
    # requirements; it no longer counts (ADR-0032).
    def enforce_approval_gate!(work_order, spec, approval_id:)
      return unless spec["requires_approval"]

      approvals = current_approvals(work_order.approvals.status_approved, work_order)
      approvals = approvals.where(id: approval_id) if approval_id.present?
      return if approvals.exists?

      if (answered_at = Clarifications.latest_answer_at(work_order))
        raise TransitionError, "an approval resolved after the latest clarification answer (#{answered_at.utc.iso8601}) is required before transitioning to 'approved'"
      end
      raise TransitionError, "an approved approval record is required before transitioning to 'approved'"
    end
    private_class_method :enforce_approval_gate!

    def current_approvals(approvals, work_order)
      answered_at = Clarifications.latest_answer_at(work_order)
      answered_at ? approvals.where(resolved_at: answered_at..) : approvals
    end
    private_class_method :current_approvals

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

      if author_principal_ids_by_work_order([ work_order ]).fetch(work_order.id).include?(reviewer_id)
        raise TransitionError, "independent review required: author cannot accept their own work"
      end
    end
    private_class_method :enforce_independent_reviewer!

    # The principals who count as authors of each Work Order's work and so may not
    # accept it under independent review: whoever submitted it for review and the
    # principals of the agents that ran it; the requester when neither exists.
    # One query per kind of fact, whatever the number of Work Orders (also used by
    # ActionItems to tell a person in advance whether they may accept).
    def author_principal_ids_by_work_order(work_orders)
      ids = work_orders.map(&:id)
      return {} if ids.empty?

      enterprise_id = work_orders.first.enterprise_id
      submitters = WorkOrderTransition.where(work_order_id: ids, event: "submit_for_review").where.not(actor_principal_id: nil)
                                      .distinct.pluck(:work_order_id, :actor_principal_id)
      run_agents = Execution::AgentRun.where(work_order_id: ids).distinct.pluck(:work_order_id, :agent_id)
      principals_by_agent = Identity::Principal.where(enterprise_id:, agent_id: run_agents.map(&:last).uniq)
                                               .pluck(:agent_id, :id).group_by(&:first).transform_values { _1.map(&:last) }

      authors = ids.index_with { Set.new }
      submitters.each { |work_order_id, principal_id| authors[work_order_id] << principal_id }
      run_agents.each { |work_order_id, agent_id| authors[work_order_id].merge(principals_by_agent.fetch(agent_id, [])) }
      work_orders.each { |work_order| authors[work_order.id] << work_order.requester_principal_id if authors[work_order.id].empty? }
      authors
    end

    def ensure_before_execution_approval!(work_order, actor:)
      before_execution = work_order.approvals.where(kind: "before_execution")
      return nil if before_execution.status_pending.exists?
      return nil if current_approvals(before_execution.status_approved, work_order).exists?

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
