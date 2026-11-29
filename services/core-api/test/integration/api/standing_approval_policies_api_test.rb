require "test_helper"

module Api
  class StandingApprovalPoliciesApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @reviewer_headers = bearer(Identity::ApiToken.issue!(principal: @reviewer, name: "reviewer").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @worker_headers = bearer(worker.plaintext)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    def ready_work_order(title, requester: @admin, risk: { classification: "low" })
      actor = Governance::Actor.for_principal(requester)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: requester,
                                              attributes: { title:, risk: }, actor:)
      wo, = WorkManagement::Lifecycle.transition!(work_order: wo, event: "mark_ready", actor:)
      wo.reload
    end

    def create_policy(headers: @reviewer_headers, body: { company_key: "software", expires_in_days: 30, note: "Sandbox work" })
      post "/api/v1/standing_approval_policies", params: body, headers:, as: :json
    end

    test "people with approval rights create, list and revoke bounded low-risk policies" do
      create_policy(headers: @anon_post_headers)
      assert_response :unauthorized
      create_policy(headers: @viewer_headers)
      assert_response :forbidden
      create_policy(headers: @worker_headers)
      assert_response :forbidden, "services cannot pre-authorize approvals"
      create_policy(body: { company_key: "nope", expires_in_days: 30 })
      assert_response :unprocessable_content
      create_policy(body: { company_key: "software", expires_in_days: 91 })
      assert_response :unprocessable_content
      assert_match(/between 1 and 90/, json["detail"])

      create_policy
      assert_response :created
      policy_id = json.dig("data", "id")
      assert_equal [ "low", "before_execution", true ], json["data"].values_at("max_risk", "approval_kind", "active")

      get "/api/v1/standing_approval_policies"
      assert_response :unauthorized
      get "/api/v1/standing_approval_policies", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/standing_approval_policies", headers: @viewer_headers
      assert_response :ok
      assert_equal [ policy_id ], json["data"].map { _1["id"] }

      post "/api/v1/standing_approval_policies/#{policy_id}/revoke", headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/standing_approval_policies/#{policy_id}/revoke", headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/standing_approval_policies/#{SecureRandom.uuid}/revoke", headers: @reviewer_headers, as: :json
      assert_response :not_found
      post "/api/v1/standing_approval_policies/#{policy_id}/revoke", headers: @admin_headers, as: :json
      assert_response :ok
      assert_equal false, json.dig("data", "active")
      post "/api/v1/standing_approval_policies/#{policy_id}/revoke", headers: @reviewer_headers, as: :json
      assert_response :unprocessable_content
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "standing_approval_policy.revoked")
    end

    test "an active policy approves and advances low-risk work requested by someone else" do
      create_policy
      policy_id = json.dig("data", "id")

      wo = ready_work_order("Low risk, requested by the admin")
      assert_equal "approved", wo.state
      approval = wo.approvals.find_by!(kind: "before_execution")
      assert_equal [ "approved", @reviewer.id, policy_id ], [ approval.status, approval.resolved_by_principal_id, approval.resolved_by_policy_id ]
      assert_match(/standing approval policy #{policy_id}/, approval.resolution_note)
      assert_equal %w[mark_ready approve], wo.transitions.order(:occurred_at).pluck(:event)
      assert_equal "system:standing-approval-policy:#{policy_id}", wo.transitions.find_by!(event: "approve").actor_display

      get "/api/v1/approvals", params: { work_order_key: wo.key }, headers: @viewer_headers
      assert_response :ok
      assert_equal policy_id, json.dig("data", 0, "resolved_by_policy_id")
    end

    test "policies never approve medium risk, high-impact domains, their author's own requests, or after revocation" do
      create_policy
      policy = Governance::StandingApprovalPolicy.find(json.dig("data", "id"))

      assert_equal "ready", ready_work_order("Medium", risk: { classification: "medium" }).state
      assert_equal "ready", ready_work_order("Payments", risk: { classification: "low", domains: [ "financial" ] }).state
      assert_equal "ready", ready_work_order("Requested by the policy author", requester: @reviewer).state

      Governance::StandingApprovalPolicies.revoke!(policy:, principal: @reviewer, actor: system_actor)
      assert_equal "ready", ready_work_order("After revocation").state
      assert_equal 0, Governance::Approval.where(enterprise: @enterprise).where.not(resolved_by_policy_id: nil).count
    end

    test "a policy stops applying when its author loses the right to approve for the company" do
      create_policy
      Identity::AccessGrant.where(principal: @reviewer).update_all(revoked_at: Time.current)
      assert_equal "ready", ready_work_order("Author lost access").state
    end
  end
end
