require "test_helper"

module WorkManagement
  class LifecycleTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @author_actor = Governance::Actor.for_principal(@author)
      @reviewer_actor = Governance::Actor.for_principal(@reviewer)
    end

    test "enforces full lifecycle, approval gate, independent review, and append-only transitions" do
      wo, created = Lifecycle.create!(
        enterprise: @enterprise,
        company: @software,
        requester_principal: @author,
        attributes: { title: "Implement query bounds", budget: { "max_retries" => 1, "max_rework_cycles" => 1, "max_delegation_depth" => 1 } },
        actor: @author_actor
      )
      assert created
      assert_equal "WO-0001", wo.key
      assert_equal "draft", wo.state
      assert Governance::OutboxEvent.exists?(event_type: "work_order.created", aggregate_id: wo.id)

      # Disallowed transition
      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.transition!(work_order: wo, event: "deliver", actor: @author_actor)
      end

      # draft -> clarifying -> ready (auto-creates pending before_execution approval)
      Lifecycle.transition!(work_order: wo, event: "start_clarification", actor: @author_actor)
      Lifecycle.transition!(work_order: wo, event: "mark_ready", actor: @author_actor)
      assert_equal "ready", wo.reload.state
      approval = wo.approvals.sole
      assert approval.status_pending?

      # Cannot approve before approval record is approved
      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.transition!(work_order: wo, event: "approve", actor: @reviewer_actor)
      end

      # Resolve approval by independent reviewer
      Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: @reviewer, resolution_note: "Looks good")
      Lifecycle.transition!(work_order: wo, event: "approve", actor: @reviewer_actor, approval_id: approval.id)
      Lifecycle.transition!(work_order: wo, event: "enqueue", actor: @author_actor)
      Lifecycle.transition!(work_order: wo, event: "start", actor: @author_actor)
      Lifecycle.transition!(work_order: wo, event: "submit_for_review", actor: @author_actor)

      # Author who submitted for review cannot accept their own work
      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.transition!(work_order: wo, event: "accept", actor: @author_actor, reviewer_principal: @author)
      end

      # Independent reviewer can accept, then deliver
      _, transition = Lifecycle.transition!(work_order: wo, event: "accept", actor: @reviewer_actor, reviewer_principal: @reviewer)
      Lifecycle.transition!(work_order: wo, event: "deliver", actor: @reviewer_actor)
      assert_equal "delivered", wo.reload.state

      # Terminal state allows no further transitions
      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.transition!(work_order: wo, event: "cancel", actor: @reviewer_actor)
      end

      # Transitions are append-only
      assert_raises(ActiveRecord::ReadOnlyRecord) { transition.update!(reason: "tampered") }
      assert_raises(ActiveRecord::ReadOnlyRecord) { transition.destroy }
    end

    test "enforces runaway limits for retries, rework cycles, and delegation depth" do
      wo, = Lifecycle.create!(
        enterprise: @enterprise,
        company: @software,
        requester_principal: @author,
        attributes: { title: "Bounded retries", budget: { "max_retries" => 1, "max_rework_cycles" => 1, "max_delegation_depth" => 1 } },
        actor: @author_actor
      )

      # Delegation depth cap
      child, = Lifecycle.create!(
        enterprise: @enterprise,
        company: @software,
        requester_principal: @author,
        attributes: { title: "Child WO", parent_work_order_id: wo.id, budget: { "max_delegation_depth" => 1, "max_rework_cycles" => 1 } },
        actor: @author_actor
      )
      assert_equal 1, child.delegation_depth

      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.create!(
          enterprise: @enterprise,
          company: @software,
          requester_principal: @author,
          attributes: { title: "Grandchild WO exceeds cap", parent_work_order_id: child.id },
          actor: @author_actor
        )
      end

      # Move parent to running
      Lifecycle.transition!(work_order: wo, event: "mark_ready", actor: @author_actor)
      Governance::ApprovalResolver.resolve!(approval: wo.approvals.sole, status: "approved", principal: @reviewer)
      Lifecycle.transition!(work_order: wo, event: "approve", actor: @reviewer_actor)
      Lifecycle.transition!(work_order: wo, event: "enqueue", actor: @author_actor)
      Lifecycle.transition!(work_order: wo, event: "start", actor: @author_actor)

      # Retry cap (max_retries = 1)
      Lifecycle.transition!(work_order: wo, event: "fail", actor: @author_actor, reason: "First failure")
      Lifecycle.transition!(work_order: wo, event: "retry", actor: @author_actor)
      assert_equal 1, wo.reload.retries_used
      Lifecycle.transition!(work_order: wo, event: "start", actor: @author_actor)
      Lifecycle.transition!(work_order: wo, event: "fail", actor: @author_actor, reason: "Second failure")
      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.transition!(work_order: wo, event: "retry", actor: @author_actor)
      end

      # Rework cycle cap (max_rework_cycles = 1) on child
      Lifecycle.transition!(work_order: child, event: "mark_ready", actor: @author_actor)
      Governance::ApprovalResolver.resolve!(approval: child.approvals.sole, status: "approved", principal: @reviewer)
      Lifecycle.transition!(work_order: child, event: "approve", actor: @reviewer_actor)
      Lifecycle.transition!(work_order: child, event: "enqueue", actor: @author_actor)
      Lifecycle.transition!(work_order: child, event: "start", actor: @author_actor)
      Lifecycle.transition!(work_order: child, event: "submit_for_review", actor: @author_actor)
      Lifecycle.transition!(work_order: child, event: "request_rework", actor: @reviewer_actor, reason: "Fix edge case")
      Lifecycle.transition!(work_order: child, event: "enqueue", actor: @author_actor)
      assert_equal 1, child.reload.rework_cycles_used
      Lifecycle.transition!(work_order: child, event: "start", actor: @author_actor)
      Lifecycle.transition!(work_order: child, event: "submit_for_review", actor: @author_actor)
      Lifecycle.transition!(work_order: child, event: "request_rework", actor: @reviewer_actor, reason: "Still failing")
      assert_raises(Lifecycle::TransitionError) do
        Lifecycle.transition!(work_order: child, event: "enqueue", actor: @author_actor)
      end
    end

    test "advance_after_approval! moves a ready Work Order to approved as the approving person, and only then" do
      ready = lambda do |title|
        wo, = Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @author,
                                attributes: { title: }, actor: @author_actor)
        Lifecycle.transition!(work_order: wo, event: "mark_ready", actor: @author_actor)
        wo.reload
      end

      wo = ready.call("Approved by a person")
      approval = wo.approvals.sole
      assert_nil Lifecycle.advance_after_approval!(approval:, actor: @reviewer_actor), "a pending approval never advances"

      Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: @reviewer)
      _, transition = Lifecycle.advance_after_approval!(approval: approval.reload, actor: @reviewer_actor)
      assert_equal "approved", wo.reload.state
      assert_equal [ "ready", "approve", @reviewer.id ], [ transition.from_state, transition.event, transition.actor_principal_id ]
      assert_nil Lifecycle.advance_after_approval!(approval:, actor: @reviewer_actor), "an approved Work Order is left alone"

      rejected = ready.call("Rejected by a person")
      rejected_approval = rejected.approvals.sole
      Governance::ApprovalResolver.resolve!(approval: rejected_approval, status: "rejected", principal: @reviewer)
      assert_nil Lifecycle.advance_after_approval!(approval: rejected_approval.reload, actor: @reviewer_actor)
      assert_equal "ready", rejected.reload.state
    end
  end
end
