require "test_helper"

module Governance
  class ApprovalsAndOutboxTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
    end

    test "approval enforces independent review in both service and database check constraint" do
      wo, = WorkManagement::Lifecycle.create!(
        enterprise: @enterprise,
        company: @software,
        requester_principal: @author,
        attributes: { title: "Approval gate test" },
        actor: Actor.for_principal(@author)
      )

      approval = ApprovalResolver.request!(
        enterprise: @enterprise,
        subject: wo,
        kind: "before_execution",
        actor: Actor.for_principal(@author),
        company: @software,
        work_order: wo,
        author_principal: @author,
        independent_review_required: true
      )

      assert_raises(ApprovalResolver::Error) do
        ApprovalResolver.resolve!(approval:, status: "approved", principal: @author)
      end

      # Verify PostgreSQL CHECK constraint independently blocks self-approval
      assert_raises(ActiveRecord::StatementInvalid) do
        ActiveRecord::Base.transaction(requires_new: true) do
          Approval.where(id: approval.id).update_all(status: "approved", resolved_by_principal_id: @author.id, resolved_at: Time.current)
        end
      end

      resolved = ApprovalResolver.resolve!(approval:, status: "approved", principal: @reviewer, resolution_note: "Verified")
      assert resolved.status_approved?
      assert_equal @reviewer.id, resolved.resolved_by_principal_id
      assert OutboxEvent.exists?(event_type: "approval.resolved", aggregate_id: approval.id)
    end

    test "outbox relay is idempotent and records failures with retry support" do
      first = OutboxRelay.relay_batch(enterprise: @enterprise)
      assert_operator first.published, :>, 0
      assert_equal 0, first.failed

      # Second run processes nothing (idempotent)
      second = OutboxRelay.relay_batch(enterprise: @enterprise)
      assert_equal 0, second.processed
      assert_equal 0, second.published

      # Publish a fresh event and simulate transient failure then recovery
      wo, = WorkManagement::Lifecycle.create!(
        enterprise: @enterprise,
        company: @software,
        requester_principal: @author,
        attributes: { title: "Relay retry test" },
        actor: Actor.for_principal(@author)
      )
      event = OutboxEvent.unpublished.find_by!(aggregate_id: wo.id)

      failed = OutboxRelay.relay_batch(enterprise: @enterprise) { raise "broker unavailable" }
      assert_equal 1, failed.failed
      event.reload
      assert_nil event.published_at
      assert_equal 1, event.attempts
      assert_match(/broker unavailable/, event.last_error)

      recovered = OutboxRelay.relay_batch(enterprise: @enterprise) { |_evt| :ok }
      assert_equal 1, recovered.published
      assert_equal 0, recovered.failed
      event.reload
      assert event.published_at.present?
      assert_equal 2, event.attempts
      assert_nil event.last_error
    end
  end
end
