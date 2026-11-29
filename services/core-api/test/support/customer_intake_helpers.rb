# Builders for enterprise operations lifecycle tests (ADR-0025). Work Orders are
# driven through the real lifecycle, approvals and independent review.
module CustomerIntakeHelpers
  def criterion(statement = "Outcome verified", method: "manual_review", evidence: "Reviewer inspects the delivered artifact")
    [ { "id" => "AC-1", "statement" => statement, "verification" => { "method" => method, "evidence" => evidence } } ]
  end

  def plan_item(ref, title: "Item #{ref}", capabilities: [ "software.product" ], depends_on: [], **extra)
    { "ref" => ref, "title" => title, "required_capabilities" => capabilities, "acceptance_criteria" => criterion,
      "depends_on" => depends_on }.merge(extra.transform_keys(&:to_s))
  end

  # requirements → build → verify (software, required) and an optional media illustration.
  def standard_plan(summary: "Clarify, build and verify; illustrate in Media")
    {
      "summary" => summary,
      "items" => [
        plan_item("requirements", title: "Clarify requirements", responsible_org_unit_key: "software.product",
                                  responsible_agent_handle: "software.product.business-analyst"),
        plan_item("build", title: "Build the export fix", depends_on: [ "requirements" ]),
        plan_item("verify", title: "Verify the export", capabilities: [ "software.qa" ], depends_on: [ "build" ]),
        plan_item("illustration", title: "Illustrate the dialog", capabilities: [ "media.visual" ], company_key: "media", required: false)
      ]
    }
  end

  def intake!(enterprise:, company:, principal:, title: "Monthly export times out")
    request, = CustomerIntake::Lifecycle.create!(
      enterprise:, company:, principal:, actor: Governance::Actor.for_principal(principal),
      attributes: { title:, requester_name: "Dana Customer", problem_statement: "The monthly CSV export times out.",
                    desired_outcome: "Exports of 100k rows finish within 30 seconds." }
    )
    request
  end

  def analyzing!(request, principal)
    CustomerIntake::Lifecycle.transition!(request:, event: "start_analysis", actor: Governance::Actor.for_principal(principal))
  end

  def approved_plan!(request, author:, approver:, document: standard_plan)
    plan = CustomerIntake::Planning.submit!(request:, principal: author, document:, actor: Governance::Actor.for_principal(author))
    CustomerIntake::Planning.decide!(plan:, principal: approver, decision: "approved", note: nil, actor: Governance::Actor.for_principal(approver))
  end

  def child(request, ref)
    plan = request.reload.plans.find(&:status_approved?)
    WorkManagement::WorkOrder.find(plan.work_order_map.fetch(ref))
  end

  # Moves a draft Work Order to `running`: ready, approved by an independent person, queued, started.
  def drive_to_running!(work_order, author:, approver:)
    author_actor = Governance::Actor.for_principal(author)
    WorkManagement::Lifecycle.transition!(work_order:, event: "mark_ready", actor: author_actor)
    approval = work_order.approvals.find_by!(kind: "before_execution")
    if approval.status_pending?
      Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: approver)
      WorkManagement::Lifecycle.transition!(work_order:, event: "approve", approval_id: approval.id, actor: Governance::Actor.for_principal(approver))
    end
    WorkManagement::Lifecycle.transition!(work_order:, event: "enqueue", actor: author_actor)
    WorkManagement::Lifecycle.transition!(work_order:, event: "start", actor: author_actor)
    work_order.reload
  end

  def drive_to_accepted!(work_order, author:, approver:)
    drive_to_running!(work_order, author:, approver:)
    WorkManagement::Lifecycle.transition!(work_order:, event: "submit_for_review", actor: Governance::Actor.for_principal(author))
    WorkManagement::Lifecycle.transition!(work_order:, event: "accept", actor: Governance::Actor.for_principal(approver), reviewer_principal: approver)
    work_order.reload
  end

  def create_ai_principal(enterprise, handle:, grants: [])
    agent = Workforce::Agent.find_by!(enterprise:, handle:)
    principal = Identity::Principal.create!(enterprise:, kind: "ai", agent:, display_name: "#{agent.display_name} (agent)")
    grants.each do |role, company_key|
      Identity::AccessGrant.create!(enterprise:, principal:, role: role.to_s, company: company_key && Organizations::Company.find_by!(enterprise:, key: company_key))
    end
    principal
  end
end
