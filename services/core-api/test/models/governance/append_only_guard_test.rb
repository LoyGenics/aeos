require "test_helper"

module Governance
  class AppendOnlyGuardTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      AppendOnlyGuard.install!
    end

    test "history rows cannot be updated, deleted or truncated by any role" do
      assert AppendOnlyGuard.installed?
      event = AuditEvent.where(enterprise: @enterprise).first
      assert event, "seed import records audit events"

      [ -> { AuditEvent.where(id: event.id).update_all(action: "tampered") },
        -> { AuditEvent.where(id: event.id).delete_all },
        -> { Organizations::ChangeEvent.where(enterprise: @enterprise).limit(1).delete_all },
        -> { ActiveRecord::Base.connection.execute("TRUNCATE impact_predictions") } ].each do |mutation|
        error = assert_raises(ActiveRecord::StatementInvalid) do
          ActiveRecord::Base.transaction(requires_new: true) { mutation.call }
        end
        assert_match(/append-only history/, error.message)
      end
      assert_equal event.action, AuditEvent.find(event.id).action
    end

    test "installing twice is idempotent and inserts still work" do
      AppendOnlyGuard.install!
      assert AppendOnlyGuard.installed?
      assert_difference -> { AuditEvent.count }, 1 do
        AuditEvent.record!(enterprise: @enterprise, action: "test.append", actor: system_actor)
      end
    end

    test "revoke! validates the role name" do
      assert_raises(ArgumentError) { AppendOnlyGuard.revoke!("app; DROP TABLE audit_events") }
    end
  end
end
