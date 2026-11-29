require "test_helper"

module CustomerIntake
  # Model-level guarantees of the enterprise operations lifecycle (ADR-0025):
  # database-enforced independence of plan approval, sealed plan content, the
  # append-only ledger, cycle detection, and blocker detection over time.
  class PlanningAndProgressTest < ActiveSupport::TestCase
    include CustomerIntakeHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @request = intake!(enterprise: @enterprise, company: @software, principal: @manager)
      analyzing!(@request, @manager)
    end

    test "the database refuses a plan approved by its author and plan content is sealed" do
      plan = Planning.submit!(request: @request, principal: @manager, document: standard_plan, actor: Governance::Actor.for_principal(@manager))
      error = assert_raises(ActiveRecord::StatementInvalid) do
        ActiveRecord::Base.transaction(requires_new: true) do
          Plan.where(id: plan.id).update_all(status: "approved", decided_by_principal_id: @manager.id, decided_at: Time.current)
        end
      end
      assert_match(/customer_request_plans_no_self_approval/, error.message)

      plan.items = [ plan_item("sneaky") ]
      assert_not plan.valid?
      assert_match(/sealed/, plan.errors.full_messages.join)
      assert_equal plan.digest, Aeos::CanonicalJson.digest(plan.reload.items)
    end

    test "agents and services cannot decide plans even with manage rights" do
      analyst = create_ai_principal(@enterprise, handle: "software.product.business-analyst", grants: [ [ :company_manager, "software" ] ])
      plan = Planning.submit!(request: @request, principal: @manager, document: standard_plan, actor: Governance::Actor.for_principal(@manager))
      assert_raises(Planning::NotPermitted) do
        Planning.decide!(plan:, principal: analyst, decision: "approved", note: nil, actor: Governance::Actor.for_principal(analyst))
      end
      assert_raises(Delivery::NotPermitted) do
        Delivery.deliver!(request: @request, principal: analyst, note: nil, actor: Governance::Actor.for_principal(analyst))
      end
      assert plan.reload.status_draft?
    end

    test "the request ledger is append-only history" do
      Governance::AppendOnlyGuard.install!
      event = @request.events.first
      assert_raises(ActiveRecord::ReadOnlyRecord) { event.destroy }
      error = assert_raises(ActiveRecord::StatementInvalid) do
        ActiveRecord::Base.transaction(requires_new: true) { RequestEvent.where(id: event.id).update_all(reason: "tampered") }
      end
      assert_match(/append-only history/, error.message)
    end

    test "find_cycle reports the closed cycle and nil for a DAG" do
      assert_nil WorkManagement::Dependencies.find_cycle({ "a" => [], "b" => [ "a" ], "c" => %w[a b] })
      assert_equal %w[b c d b], WorkManagement::Dependencies.find_cycle({ "a" => [ "b" ], "b" => [ "c" ], "c" => [ "d" ], "d" => [ "b" ] })
    end

    test "blockers report stale runs, long-pending approvals and undecided plans from recorded times" do
      approved_plan!(@request, author: @manager, approver: @admin)
      requirements = child(@request, "requirements")
      drive_to_running!(requirements, author: @manager, approver: @admin)
      build = child(@request, "build")
      WorkManagement::Lifecycle.transition!(work_order: build, event: "mark_ready", actor: Governance::Actor.for_principal(@manager))
      backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: requirements, agent:, execution_backend: backend,
                                              actor: system_actor, standards_lock_digest: SAMPLE_LOCK_DIGEST)
      Planning.submit!(request: @request.reload, principal: @manager, actor: Governance::Actor.for_principal(@manager),
                       document: { "summary" => "Keep everything", "items" => @request.current_plan.items.map { _1.merge("work_order_key" => child(@request, _1["ref"]).key) } })

      now = Progress.new(@request.reload)
      assert_empty now.blockers.map { _1[:kind] } & %w[run_stale approval_pending_too_long plan_decision_pending]

      later = Progress.new(@request, now: 2.days.from_now, stale_run_minutes: 30, approval_pending_hours: 24)
      kinds = later.blockers.map { _1[:kind] }
      assert_includes kinds, "run_stale"
      assert_includes kinds, "approval_pending_too_long"
      assert_includes kinds, "plan_decision_pending"
      stale = later.blockers.find { _1[:kind] == "run_stale" }
      assert_equal requirements.key, stale[:work_order_key]
      assert_match(/Run #{run.id.first(8)} of software.product.business-analyst has recorded no evidence for \d+ minutes/, stale[:detail])
      pending = later.blockers.find { _1[:kind] == "approval_pending_too_long" }
      assert_equal build.key, pending[:work_order_key]
      assert_equal "warning", pending[:severity]
      assert_equal "in_progress", later.rollup[:derived_status], "warnings alone do not need attention"
    end

    test "a required child closed without acceptance is a critical blocker; an optional one is a warning" do
      approved_plan!(@request, author: @manager, approver: @admin)
      WorkManagement::Lifecycle.transition!(work_order: child(@request, "verify"), event: "cancel", actor: system_actor)
      illustration = child(@request, "illustration")
      WorkManagement::Lifecycle.transition!(work_order: illustration, event: "start_clarification", actor: system_actor)
      WorkManagement::Lifecycle.transition!(work_order: illustration, event: "reject", actor: system_actor, reason: "Out of scope")

      blockers = Progress.new(@request.reload).blockers
      assert_equal [ [ "work_order_cancelled", "critical" ], [ "work_order_rejected", "warning" ] ],
                   blockers.map { _1.values_at(:kind, :severity) }
      assert_equal "attention_needed", Progress.new(@request).rollup[:derived_status]
    end
  end
end
