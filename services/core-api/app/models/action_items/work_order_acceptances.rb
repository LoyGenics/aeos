module ActionItems
  # Work Orders in `review` (ADR-0012, ADR-0018): only a person accepts work,
  # and under independent review (always from medium risk) never one of its
  # authors, as WorkManagement::Lifecycle enforces with the same author set.
  module WorkOrderAcceptances
    KIND = "work_order_acceptance".freeze

    module_function

    def collect(context, limit:)
      scope = context.scope(WorkManagement::WorkOrder).state_review
      work_orders = scope.includes(:company).order(:updated_at, :id).limit(limit).to_a
      total = context.total(scope, work_orders, limit)
      return [ total, [] ] if work_orders.empty?

      ids = work_orders.map(&:id)
      authors = WorkManagement::Lifecycle.author_principal_ids_by_work_order(work_orders)
      practice = Academy::PracticeAssignment.where(enterprise_id: context.enterprise_id, work_order_id: ids).includes(:learner).index_by(&:work_order_id)
      submitted = WorkManagement::WorkOrderTransition.where(work_order_id: ids, to_state: "review").group(:work_order_id).maximum(:occurred_at)
      episodes = Experience::Episode.where(enterprise_id: context.enterprise_id, work_order_id: ids).order(:recorded_at, :id)
                                    .pluck(:work_order_id, :id, :outcome_status).group_by(&:first).transform_values(&:last)
      items = work_orders.map do |work_order|
        item(context, work_order, authors: authors.fetch(work_order.id), assignment: practice[work_order.id],
                                  submitted_at: submitted[work_order.id], episode: episodes[work_order.id])
      end
      [ total, items ]
    end

    def item(context, work_order, authors:, assignment:, submitted_at:, episode:)
      independent = work_order.independent_review_required?
      action = "Read the evidence, then accept the work, request rework or reject it (Approvals page, review queue)."
      if assignment
        action += " This is Academy practice for #{assignment.learner.display_name}; once it is accepted, a person may open a candidate skill from it."
      end
      evidence = [ Evidence.work_order(work_order), Evidence.trace(work_order), Evidence.agent_runs(work_order) ]
      evidence << Evidence.episode(episode[1], "Latest episode (QA outcome: #{episode[2].tr('_', ' ')})") if episode
      Item.new(
        kind: KIND, step: "accept_work", subject_type: "work_order", subject_id: work_order.id, subject_key: work_order.key, title: work_order.title,
        company: work_order.company, agent: assignment&.learner, waiting_since: submitted_at || work_order.updated_at,
        action:, acceptance_rule: rule(work_order, independent), evidence:,
        ineligibility_reason: ineligibility(context, work_order, independent, authors)
      )
    end

    def rule(work_order, independent)
      company = work_order.company.name
      unless independent
        return "Acceptance needs a person with manage rights on #{company}; independent review was waived for this low-risk Work Order. " \
               "Agents and services never accept work (ADR-0012)."
      end

      "Acceptance needs a person with manage rights on #{company} who is not an author of the work: not whoever submitted it for " \
        "review, not the principal of an agent that ran it, and not the requester when no other author is recorded (independent " \
        "review, #{work_order.risk_classification} risk). Requesting rework or rejecting needs manage rights only. Agents and services " \
        "never accept work (ADR-0012)."
    end

    def ineligibility(context, work_order, independent, authors)
      principal = context.principal
      return Eligibility.not_person(principal, "accept work") unless principal.human?
      return Eligibility.no_manage(work_order.company) unless context.policy(work_order).transition?
      return unless independent && authors.include?(principal.id)

      "independent review required: you are an author of this work (submitter, requester or principal of an agent that ran it); " \
        "you may still request rework or reject it"
    end
  end
end
