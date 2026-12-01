module ActionItems
  # Academy practice awaiting a person's decision (ADR-0028, ADR-0029): a
  # practice draft to mark ready (a separate person then approves it), or
  # accepted practice from which no skill has been opened yet. Practice in
  # review is listed as a Work Order acceptance.
  module PracticeDecisions
    KIND = "practice_decision".freeze
    STATES = %w[draft accepted delivered].freeze

    module_function

    def collect(context, limit:)
      work_orders = context.scope(WorkManagement::WorkOrder).where(state: STATES)
      opened = Capabilities::AgentSkill.where(enterprise_id: context.enterprise_id).where.not(practice_assignment_id: nil).select(:practice_assignment_id)
      scope = Academy::PracticeAssignment.where(enterprise_id: context.enterprise_id, work_order_id: work_orders.select(:id)).where.not(id: opened)
      assignments = scope.includes(:brief, :learner, work_order: %i[company requester_principal]).order(:created_at, :id).limit(limit).to_a
      total = context.total(scope, assignments, limit)
      return [ total, [] ] if assignments.empty?

      runs = production_runs(assignments.reject { _1.work_order.state_draft? })
      [ total, assignments.map { item(context, _1, runs) } ]
    end

    # { work_order_id => [agent ids with a completed production run] } (one query).
    def production_runs(assignments)
      return {} if assignments.empty?

      Execution::AgentRun.where(work_order_id: assignments.map(&:work_order_id), status: "completed")
                         .where("execution_metadata -> 'research' ->> 'data_origin' = 'production'")
                         .distinct.pluck(:work_order_id, :agent_id).group_by(&:first).transform_values { _1.map(&:last) }
    end

    def item(context, assignment, runs)
      work_order = assignment.work_order
      learner = assignment.learner
      requester = work_order.requester_principal.display_name
      draft = work_order.state_draft?
      evidence = [ Evidence.work_order(work_order), Evidence.brief(assignment.brief), Evidence.agent(learner) ]
      base = { kind: KIND, subject_type: "practice_assignment", subject_id: assignment.id, subject_key: work_order.key,
               title: work_order.title, company: work_order.company, agent: learner, evidence: }
      return draft_item(context, work_order, learner, requester, base) if draft

      blocker = unless runs.fetch(work_order.id, []).include?(learner.id)
        "#{learner.display_name} has no completed production run on this practice, so no skill can be opened from it"
      end
      Item.new(
        **base, step: "open_skill", waiting_since: work_order.updated_at, blocker:,
        action: "Decide whether to open a candidate skill for #{learner.display_name} from this accepted practice (a released registry " \
                "skill or an enterprise capability key) on the learner's page, Verified skills.",
        acceptance_rule: "Opening records a candidate skill only (proficiency unassessed) with this practice as evidence; it needs at " \
                         "least one completed production run of the learner on the practice. Whoever opens it, and #{requester} who " \
                         "assigned the practice, can never assess it: an independent person assesses it later on held-out work. AI " \
                         "agents never open their own skills (ADR-0029).",
        ineligibility_reason: open_ineligibility(context, assignment)
      )
    end

    def draft_item(context, work_order, learner, requester, base)
      Item.new(
        **base, step: "mark_practice_ready", waiting_since: work_order.created_at,
        action: "Review the practice draft: choose an isolated practice repository with approved verification commands and mark it " \
                "ready; a separate person then approves it before it runs supervised with #{learner.display_name} as Engineer.",
        acceptance_rule: "Marking ready needs manage rights on #{work_order.company.name}. Its before-execution approval is decided by a " \
                         "person other than the requester (#{requester}); agents and services never approve (ADR-0018).",
        ineligibility_reason: (Eligibility.no_manage(work_order.company) unless context.policy(work_order).transition?)
      )
    end

    def open_ineligibility(context, assignment)
      principal = context.principal
      return "AI agents never open skills; a person opens a candidate from accepted practice" if principal.ai?

      candidate = Capabilities::AgentSkill.new(enterprise_id: assignment.enterprise_id, agent: assignment.learner,
                                               company_id: assignment.work_order.company_id)
      Eligibility.no_manage(assignment.work_order.company) unless context.policy(candidate).create?
    end
  end
end
