require "test_helper"

module Governance
  # Integrity guarantees that must hold regardless of application code paths.
  class IntegrityTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
    end

    test "audit events are append-only" do
      event = AuditEvent.record!(enterprise: @enterprise, action: "test.action", actor: system_actor)

      assert_raises(ActiveRecord::ReadOnlyRecord) { event.update!(action: "tampered") }
      assert_raises(ActiveRecord::ReadOnlyRecord) { event.destroy }
    end

    test "organization change events are immutable" do
      change = Organizations::ChangeEvent.first
      assert_raises(ActiveRecord::ReadOnlyRecord) { change.update!(change_type: "tampered") }
    end

    test "events without a contract schema cannot be published" do
      assert_raises(ArgumentError) do
        Events.publish!(event_type: "organization.unknown_event", enterprise: @enterprise, subject: @enterprise.holding,
                        data: {}, actor: system_actor)
      end
    end

    test "events with an invalid payload are rejected" do
      error = assert_raises(Aeos::Contracts::ValidationError) do
        Events.publish!(event_type: "organization.blueprint_imported", enterprise: @enterprise, subject: @enterprise.holding,
                        data: { blueprint_key: "x" }, actor: system_actor)
      end
      assert_match(/blueprint_import_id/, error.message)
    end

    test "composite foreign keys block cross-enterprise references" do
      other = Organizations::Enterprise.create!(key: "other-ent", name: "Other")
      software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")

      assert_raises(ActiveRecord::InvalidForeignKey) do
        Organizations::OrgUnit.insert_all!([ { enterprise_id: other.id, company_id: software.id, parent_id: software.root_unit.id,
                                               kind: "department", key: "rogue", name: "Rogue", lifecycle_state: "active" } ])
      end
    end

    test "a position has at most one current occupant (database constraint)" do
      position = Workforce::Position.find_by!(key: "software.product.business-analyst")
      agent = Workforce::Agent.create!(enterprise: @enterprise, handle: "extra-agent", display_name: "Extra", origin: "manual")

      assert_raises(ActiveRecord::RecordNotUnique) do
        Workforce::PositionAssignment.create!(enterprise: @enterprise, position:, agent:, primary: false, started_at: Time.current)
      end
    end

    test "ai principals must reference an agent (database constraint)" do
      assert_raises(ActiveRecord::StatementInvalid) do
        Identity::Principal.insert_all!([ { enterprise_id: @enterprise.id, kind: "ai", display_name: "ghost", status: "active" } ])
      end
    end

    test "human principals require strong-enough passwords and unique emails" do
      short = Identity::Principal.new(enterprise: @enterprise, kind: "human", email: "a@example.test", display_name: "A", password: "short")
      assert_not short.valid?
      assert short.errors.of_kind?(:password, :too_short)

      create_human(@enterprise, email: "dup@example.test")
      dup = Identity::Principal.new(enterprise: @enterprise, kind: "human", email: " DUP@example.test ", display_name: "B", password: TEST_PASSWORD)
      assert_not dup.valid?
      assert dup.errors.of_kind?(:email, :taken)
    end
  end
end
