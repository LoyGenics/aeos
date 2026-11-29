require "test_helper"

# QA1 adversarial review: human-only governance (ADR-0012 "agents never approve",
# ADR-0018 "Let the worker or an agent approve low-risk work: violates ADR-0012",
# ADR-0020 §3, ADR-0024 §2). Each test asserts the expected behaviour and fails
# on the code under review.
module Api
  class Qa1HumanOnlyGovernanceTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :company_manager, "software" ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @bystander = create_human(@enterprise, email: "bystander@example.test", grants: [ [ :viewer, "software" ] ])
      @worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                        token_name: "workflow-worker", actor: system_actor)
      @other_service = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Radar worker", company_keys: [ "software" ],
                                                               token_name: "radar-worker", actor: system_actor)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")
      @ai = Identity::Principal.create!(enterprise: @enterprise, kind: "ai", agent:, display_name: "QA agent")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @ai, role: "company_manager", company: @software)

      @worker_headers = bearer(@worker.plaintext)
      @other_service_headers = bearer(@other_service.plaintext)
      @ai_headers = bearer(Identity::ApiToken.issue!(principal: @ai, name: "ai").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
    end

    def ready_work_order(title)
      actor = actor_for(@admin)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @admin,
                                              attributes: { title:, risk: { "classification" => "low", "domains" => [] } }, actor:)
      WorkManagement::Lifecycle.transition!(work_order: wo, event: "mark_ready", actor:)
      wo.reload
    end

    def work_order_in_review(title)
      wo = ready_work_order(title)
      approval = wo.approvals.status_pending.first
      Governance::ApprovalResolver.resolve!(approval:, status: "approved", principal: @reviewer)
      WorkManagement::Lifecycle.transition!(work_order: wo, event: "approve", actor: actor_for(@reviewer), approval_id: approval.id)
      worker_actor = actor_for(@worker.principal)
      %w[enqueue start submit_for_review].each { WorkManagement::Lifecycle.transition!(work_order: wo.reload, event: _1, actor: worker_actor) }
      wo.reload
    end

    test "qa1 services and AI principals cannot resolve a Work Order's before_execution approval" do
      { "workflow worker service" => @worker_headers, "AI principal" => @ai_headers }.each do |who, headers|
        wo = ready_work_order("Approve me (#{who})")
        approval = wo.approvals.status_pending.first

        post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved", resolution_note: "lgtm" }, headers:, as: :json

        assert_includes [ 403, 422 ], response.status, "#{who} must not approve Work Orders (got #{response.status})"
        assert approval.reload.status_pending?, "#{who} resolved approval #{approval.id}"
        assert_equal "ready", wo.reload.state, "#{who} moved the Work Order to #{wo.state}"
      end
    end

    test "qa1 services and AI principals cannot resolve an organization change approval" do
      proposal = submit_proposal(enterprise: @enterprise, proposer: @manager, company: @software, proposal_type: "temporary_specialist",
                                 human_authorization_required: false, interventions: [
                                   { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.temp-reviewer", "title" => "Temporary reviewer",
                                     "org_unit_key" => "software.qa", "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-ceo",
                                     "heads_unit" => false, "expires_at" => in_days(30) }
                                 ])
      Evolution::ProposalManager.transition!(proposal:, to_state: "review", actor: actor_for(@manager))
      approval = proposal.reload.approval

      post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved" }, headers: @worker_headers, as: :json

      assert_includes [ 403, 422 ], response.status, "a service must not authorize organizational change (got #{response.status})"
      assert approval.reload.status_pending?
    end

    test "qa1 services and AI principals cannot accept work in review" do
      { "second service" => @other_service_headers, "AI principal" => @ai_headers }.each do |who, headers|
        wo = work_order_in_review("Accept me (#{who})")

        post "/api/v1/work_orders/#{wo.key}/transitions", params: { event: "accept", reason: "ship it" }, headers:, as: :json

        assert_includes [ 403, 422 ], response.status, "#{who} must not accept work (got #{response.status})"
        assert_equal "review", wo.reload.state, "#{who} accepted #{wo.key}"
      end
    end

    test "qa1 independent reviews of an organization change cannot be fabricated by the proposer" do
      proposal = submit_proposal(enterprise: @enterprise, proposer: @manager, company: @software, proposal_type: "permanent_role", interventions: [
        { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.lead", "title" => "QA Lead", "org_unit_key" => "software.qa",
          "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-cto", "heads_unit" => true, "expires_at" => nil }
      ])
      path = "/api/v1/evolution/proposals/#{proposal.id}"
      post "#{path}/transition", params: { to_state: "review" }, headers: @manager_headers, as: :json
      assert_response :ok
      Governance::ApprovalResolver.resolve!(approval: proposal.reload.approval, status: "approved", principal: @admin)

      # The proposer writes two "independent" approving reviews in other people's
      # names (a viewer and a service that never reviewed anything).
      forged = [ review_entry("enterprise_architecture", @bystander), review_entry("risk_and_security", @worker.principal) ]
      post "#{path}/transition", params: { to_state: "pilot", reviews: forged }, headers: @manager_headers, as: :json
      assert_response :ok, -> { response.body }

      post "#{path}/apply", headers: @manager_headers, as: :json

      assert_response :unprocessable_content, "reviews attributed to principals who never submitted them must not satisfy the review gate"
      assert_not Workforce::Position.exists?(enterprise: @enterprise, key: "software.qa.lead"), "high-impact change applied on forged reviews"
    end
  end
end
