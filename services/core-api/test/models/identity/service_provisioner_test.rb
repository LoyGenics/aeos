require "test_helper"

module Identity
  class ServiceProvisionerTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
    end

    def provision(companies = [ "software" ])
      ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "AEOS Workflow Worker", company_keys: companies,
                                    token_name: "workflow-worker", actor: system_actor)
    end

    test "creates a service principal with a company-scoped grant and a working token" do
      result = provision

      assert result.principal.service?
      assert_nil result.principal.password_digest
      assert_equal [ [ "company_manager", @software.id ] ], result.principal.access_grants.active.pluck(:role, :company_id)
      assert_equal result.principal, ApiToken.authenticate(result.plaintext)&.principal
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "identity.api_token_issued", subject_id: result.token.id)
    end

    test "re-provisioning rotates the token and keeps a single principal" do
      first = provision
      second = provision

      assert_equal first.principal, second.principal
      assert_nil ApiToken.authenticate(first.plaintext), "the rotated token must stop working"
      assert_equal second.principal, ApiToken.authenticate(second.plaintext)&.principal
      assert first.token.reload.revoked_at.present?
      assert_equal 1, Principal.where(enterprise: @enterprise, kind: "service").count
    end

    test "narrows grants to the listed companies by revoking, never deleting" do
      other = Organizations::Company.where(enterprise: @enterprise).where.not(id: @software.id).first
      principal = provision([ "software", other.key ]).principal
      assert_equal 2, principal.access_grants.active.count

      provision([ other.key ])

      assert_equal [ other.id ], principal.access_grants.active.pluck(:company_id)
      assert_equal 2, principal.access_grants.count
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "identity.access_revoked")
    end

    test "rejects unknown companies and empty company lists" do
      assert_raises(ActiveRecord::RecordNotFound) { provision([ "no-such-company" ]) }
      assert_raises(ArgumentError) { provision([]) }
      assert_equal 0, Principal.where(enterprise: @enterprise, kind: "service").count
    end
  end
end
