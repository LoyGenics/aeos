require "test_helper"

module Execution
  class BackendRegistrarTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
    end

    test "registers a new descriptor and updates it in place with an audit trail" do
      descriptor = build_backend_descriptor(key: "claude-code-cli")
      descriptor["availability"] = descriptor["availability"].merge("status" => "unverified")
      descriptor["terms"] = descriptor["terms"].merge("unattended_use" => "unverified")

      backend = BackendRegistrar.register!(enterprise: @enterprise, descriptor:, actor: system_actor)
      assert backend.availability_unverified?
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "execution_backend.registered", subject_id: backend.id)

      verified = descriptor.deep_dup
      verified["availability"] = verified["availability"].merge("status" => "available")
      updated = BackendRegistrar.register!(enterprise: @enterprise, descriptor: verified, actor: system_actor)

      assert_equal backend.id, updated.id
      assert updated.availability_available?
      assert updated.unattended_unverified?
      event = Governance::AuditEvent.find_by!(enterprise: @enterprise, action: "execution_backend.updated", subject_id: backend.id)
      assert_equal "unverified", event.data.dig("previous", "availability_status")
    end

    test "re-registering an identical descriptor records nothing new" do
      descriptor = build_backend_descriptor(key: "claude-code-cli")
      BackendRegistrar.register!(enterprise: @enterprise, descriptor:, actor: system_actor)
      assert_no_difference -> { Governance::AuditEvent.count } do
        BackendRegistrar.register!(enterprise: @enterprise, descriptor:, actor: system_actor)
      end
    end

    test "rejects descriptors that violate the contract" do
      invalid = build_backend_descriptor(key: "claude-code-cli").merge("contract" => "telepathy")
      assert_raises(ActiveRecord::RecordInvalid) { BackendRegistrar.register!(enterprise: @enterprise, descriptor: invalid, actor: system_actor) }
      assert_not Backend.exists?(enterprise: @enterprise, key: "claude-code-cli")
    end
  end
end
