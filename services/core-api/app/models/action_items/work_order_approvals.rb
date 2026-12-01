module ActionItems
  # Pending approvals of Work Orders (ADR-0018): Governance::ApprovalResolver
  # accepts a decision only from a person with manage rights on the company,
  # never from the author when independent review is required.
  module WorkOrderApprovals
    KIND = "work_order_approval".freeze

    module_function

    def collect(context, limit:)
      scope = context.scope(Governance::Approval).status_pending.where.not(work_order_id: nil)
      approvals = scope.includes(:author, work_order: :company).order(:requested_at, :id).limit(limit).to_a
      [ context.total(scope, approvals, limit), approvals.map { item(context, _1) } ]
    end

    def item(context, approval)
      work_order = approval.work_order
      independent = approval.independent_review_required? || work_order.independent_review_required?
      Item.new(
        kind: KIND, step: "decide_approval", subject_type: "approval", subject_id: approval.id, subject_key: work_order.key, title: work_order.title,
        company: work_order.company, waiting_since: approval.requested_at,
        action: "Approve or reject the #{approval.kind.tr('_', ' ')} approval of #{work_order.key} on the Approvals page. " \
                "Approving a ready Work Order moves it to approved; a run is still requested separately.",
        acceptance_rule: rule(approval, work_order, independent),
        evidence: [ Evidence.work_order(work_order), Evidence.approvals(work_order) ],
        ineligibility_reason: ineligibility(context, approval, independent)
      )
    end

    def rule(approval, work_order, independent)
      decider = "A person with manage rights on #{work_order.company.name} decides; agents and services never approve (ADR-0018)."
      if independent
        "#{decider} Independent review is required (#{work_order.risk_classification} risk): " \
          "#{approval.author&.display_name || 'the requester'} requested it and cannot decide."
      else
        "#{decider} Independent review was waived for this low-risk Work Order, so its requester may decide."
      end
    end

    def ineligibility(context, approval, independent)
      principal = context.principal
      return Eligibility.not_person(principal, "approve or reject") unless principal.human?
      return Eligibility.no_manage(approval.work_order.company) unless context.policy(approval).resolve?
      return unless independent && approval.author_principal_id.present? && approval.author_principal_id == principal.id

      "independent review required: you requested this Work Order, so another person must decide"
    end
  end
end
