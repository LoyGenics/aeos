module ActionItems
  # Work Orders with open Business Analyst questions (ADR-0032): a person with
  # transition rights answers them; the next BA run reads the answers as quoted
  # requester data. One item per Work Order, blocking questions first.
  module ClarificationAnswers
    KIND = "clarification_answer".freeze

    module_function

    def collect(context, limit:)
      open_questions = WorkManagement::Clarification.current.open.where(enterprise_id: context.enterprise_id)
      scope = context.scope(WorkManagement::WorkOrder)
                     .where(state: WorkManagement::Clarification::ANSWERABLE_STATES, id: open_questions.select(:work_order_id))
      work_orders = scope.includes(:company).order(:updated_at, :id).limit(limit).to_a
      total = context.total(scope, work_orders, limit)
      return [ total, [] ] if work_orders.empty?

      counts = open_questions.where(work_order_id: work_orders.map(&:id)).group(:work_order_id, :blocking).count
      asked = open_questions.where(work_order_id: work_orders.map(&:id)).group(:work_order_id).minimum(:asked_at)
      ranked = work_orders.map do |work_order|
        blocking = counts.fetch([ work_order.id, true ], 0)
        [ -blocking, item(context, work_order, blocking:, total: blocking + counts.fetch([ work_order.id, false ], 0), asked_at: asked[work_order.id]) ]
      end
      [ total, ranked.sort_by { |rank, item| [ rank, item.waiting_since ] }.map(&:last) ]
    end

    def item(context, work_order, blocking:, total:, asked_at:)
      action = "Answer #{total} open question#{'s' unless total == 1} from the Business Analyst on the Work Order page"
      action += blocking.positive? ? " (#{blocking} blocking: the order cannot become ready until they are answered)." : "."
      if work_order.state_blocked?
        action += " Then unblock it to clarifying, mark it ready and have it approved again; requirements changed, so the earlier approval no longer counts."
      end
      Item.new(
        kind: KIND, step: "answer_clarification", subject_type: "work_order", subject_id: work_order.id, subject_key: work_order.key,
        title: work_order.title, company: work_order.company, waiting_since: asked_at || work_order.updated_at,
        action:, acceptance_rule: rule(work_order), evidence: [ Evidence.work_order(work_order), Evidence.trace(work_order) ],
        ineligibility_reason: ineligibility(context, work_order)
      )
    end

    def rule(work_order)
      "Answers come from a person with transition rights on #{work_order.company.name}. They are recorded as new revisions (never edits) " \
        "and reach the Business Analyst only as quoted requester data, never as instructions. Agents and services never answer (ADR-0032)."
    end

    def ineligibility(context, work_order)
      principal = context.principal
      return Eligibility.not_person(principal, "answer clarification questions") unless principal.human?
      return Eligibility.no_manage(work_order.company) unless context.policy(work_order).answer_clarification?

      nil
    end
  end
end
