require "test_helper"

module Api
  # Follow-ups to the QA1 review (ADR-0018, ADR-0024, ADR-0025 amendments of
  # 2026-11-29): independence cannot be waived from medium risk up, reviews are
  # recorded only by the reviewers themselves, and nothing about a company the
  # caller cannot see leaks through error messages, references or progress.
  class GovernanceHardeningApiTest < ActionDispatch::IntegrationTest
    include CustomerIntakeHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :company_manager, "software" ] ])
      @media_manager = create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ])
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @reviewer_headers = bearer(Identity::ApiToken.issue!(principal: @reviewer, name: "reviewer").last)
      @media_headers = bearer(Identity::ApiToken.issue!(principal: @media_manager, name: "media").last)
    end

    def work_order(title, company: @software, requester: @manager, **attributes)
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company:, requester_principal: requester,
                                              attributes: { title: }.merge(attributes), actor: actor_for(requester))
      wo
    end

    test "independent review cannot be waived for medium risk and above" do
      %w[medium high critical].each do |classification|
        post "/api/v1/work_orders", params: { company_key: "software", title: "Waive review (#{classification})",
                                              risk: { classification:, domains: [] },
                                              approval_policy: { independent_review_required: false } },
                                    headers: @manager_headers, as: :json
        assert_response :unprocessable_content
        assert_match(/cannot waive independent review for #{classification}-risk work/, json["detail"])
      end

      post "/api/v1/work_orders", params: { company_key: "software", title: "Low-risk chore", risk: { classification: "low", domains: [] },
                                            approval_policy: { independent_review_required: false } },
                                  headers: @manager_headers, as: :json
      assert_response :created, "low-risk work may still waive independent review"
    end

    test "a medium-risk Work Order stored with a waived policy still needs an independent approver and acceptor" do
      wo = work_order("Legacy waiver", risk: { "classification" => "medium", "domains" => [] })
      wo.update_columns(approval_policy: wo.approval_policy.merge("independent_review_required" => false))
      assert wo.reload.independent_review_required?, "independence is forced from medium risk up"

      WorkManagement::Lifecycle.transition!(work_order: wo, event: "mark_ready", actor: actor_for(@manager))
      approval = wo.approvals.status_pending.sole
      assert approval.independent_review_required?
      post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/author cannot resolve their own approval/, json["detail"])

      post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved" }, headers: @reviewer_headers, as: :json
      assert_response :ok
      # The requester did the work and submitted it for review themself.
      %w[enqueue start submit_for_review].each do |event|
        WorkManagement::Lifecycle.transition!(work_order: wo.reload, event:, actor: actor_for(@manager))
      end

      post "/api/v1/work_orders/#{wo.key}/transitions", params: { event: "accept" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/author cannot accept their own work/, json["detail"])
      assert_equal "review", wo.reload.state
      post "/api/v1/work_orders/#{wo.key}/transitions", params: { event: "accept" }, headers: @reviewer_headers, as: :json
      assert_response :ok
      assert_equal "accepted", wo.reload.state
    end

    test "a dependency cycle error never names Work Orders the caller cannot see" do
      build = work_order("Build")
      design = work_order("Design")
      asset = work_order("Media asset", company: @media, requester: @media_manager)
      admin = actor_for(@admin)
      WorkManagement::Dependencies.add!(work_order: design, depends_on: asset, actor: admin, origin: "api")
      WorkManagement::Dependencies.add!(work_order: asset, depends_on: build, actor: admin, origin: "api")

      post "/api/v1/work_orders/#{build.key}/dependencies", params: { depends_on_key: design.key }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/dependency cycle/, json["detail"])
      assert_includes json["detail"], build.key
      assert_not_includes json["detail"], asset.key, "the media Work Order is invisible to a software manager"

      post "/api/v1/work_orders/#{build.key}/dependencies", params: { depends_on_key: design.key }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_includes json["detail"], asset.key, "an enterprise admin sees the whole chain"
    end

    test "customer request progress does not expose details of child Work Orders in companies the caller cannot see" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @admin)
      analyzing!(request, @admin)
      approved_plan!(request, author: @manager, approver: @admin)
      illustration = child(request, "illustration")
      illustration.update_columns(description: "Confidential media brief")
      Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator").then do |agent|
        WorkManagement::Assignments.assign!(work_order: illustration, org_unit: nil, agent:, actor: actor_for(@media_manager))
      end
      internal = work_order("Media internal prep", company: @media, requester: @media_manager)
      WorkManagement::Dependencies.add!(work_order: illustration, depends_on: internal, actor: actor_for(@media_manager), origin: "api")
      drive_to_running!(internal, author: @media_manager, approver: @admin)
      WorkManagement::Lifecycle.transition!(work_order: internal, event: "block", actor: actor_for(@media_manager), reason: "Waiting on the secret client")
      WorkManagement::Lifecycle.transition!(work_order: illustration, event: "mark_ready", actor: actor_for(@media_manager))

      get "/api/v1/customer_requests/#{request.key}", headers: @manager_headers
      assert_response :ok
      item = json.dig("data", "work_items").find { _1["ref"] == "illustration" }
      assert_equal false, item["work_order_visible"]
      assert_equal [ illustration.key, "ready" ], item["work_order"].values_at("key", "state"), "item state still rolls up"
      assert_nil item.dig("work_order", "description")
      assert_nil item.dig("work_order", "responsible_agent")
      assert_empty item["dependencies"], "edges to Work Orders the caller cannot see are left out"
      body = response.body
      assert_not_includes body, internal.key
      assert_not_includes body, "Confidential media brief"
      assert_not_includes body, "secret client"
      blocker = json.dig("data", "blockers").find { _1["kind"] == "dependency_not_delivered" && _1["work_order_key"] == illustration.key }
      assert blocker, "the waiting item is still reported"
      assert_match(/cannot see/, blocker["detail"])
      software_item = json.dig("data", "work_items").find { _1["ref"] == "requirements" }
      assert_equal true, software_item["work_order_visible"]
      assert_equal "software.product.business-analyst", software_item.dig("work_order", "responsible_agent", "handle")

      get "/api/v1/customer_requests/#{request.key}", headers: @admin_headers
      item = json.dig("data", "work_items").find { _1["ref"] == "illustration" }
      assert_equal [ true, "Confidential media brief" ], [ item["work_order_visible"], item.dig("work_order", "description") ]
      assert_equal [ internal.key ], item["dependencies"].map { _1["work_order_key"] }
    end

    test "Work Orders reference only agents the caller can see that are staffed in the Work Order's company" do
      post "/api/v1/work_orders", params: { company_key: "software", title: "Invisible agent", responsible_agent_handle: "media.visual.illustrator" },
                                  headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_equal "Unknown responsible_agent_handle", json["title"]

      post "/api/v1/work_orders", params: { company_key: "software", title: "Visible but elsewhere", responsible_agent_handle: "media.visual.illustrator" },
                                  headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/holds no position in software/, json["title"])

      wo = work_order("Export fix")
      post "/api/v1/work_orders/#{wo.key}/assignment", params: { responsible_agent_handle: "media.visual.illustrator" }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/holds no position in software; route the work there with a plan revision/, json["detail"])
    end

    test "independent reviews are recorded by the reviewers themselves and only those count" do
      proposal = submit_proposal(enterprise: @enterprise, proposer: @manager, company: @software, proposal_type: "permanent_role", interventions: [
        { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.lead", "title" => "QA Lead", "org_unit_key" => "software.qa",
          "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-cto", "heads_unit" => true, "expires_at" => nil }
      ])
      path = "/api/v1/evolution/proposals/#{proposal.id}"
      review = { reviewer_function: "enterprise_architecture", verdict: "approve", evidence_refs: [ SecureRandom.uuid_v7 ],
                 uncertainty: "Small sample of prior Work Orders in this company." }

      post "#{path}/reviews", params: review, headers: { "X-CSRF-Token" => csrf_token }, as: :json
      assert_response :unauthorized
      post "#{path}/reviews", params: review, headers: @media_headers, as: :json
      assert_response :not_found
      post "#{path}/reviews", params: review, headers: @manager_headers, as: :json
      assert_response :forbidden, "the proposer cannot review their own proposal"
      post "#{path}/reviews", params: review, headers: @reviewer_headers, as: :json
      assert_response :unprocessable_content, "reviews are recorded while the proposal is under review or later"
      assert_match(/it is proposed/, json["detail"])

      Evolution::ProposalManager.transition!(proposal:, to_state: "review", actor: actor_for(@manager))
      post "#{path}/reviews", params: review.merge(reviewer_id: @admin.id), headers: @reviewer_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/recorded by the reviewer themself/, json["detail"])

      post "#{path}/reviews", params: review.merge(reviewer_id: @reviewer.id), headers: @reviewer_headers, as: :json
      assert_response :created
      recorded = json.dig("data", "recorded_reviews").sole
      assert_equal [ @reviewer.id, "enterprise_architecture", "approve" ], recorded.values_at("reviewer_id", "reviewer_function", "verdict")
      assert Governance::AuditEvent.exists?(id: recorded["audit_event_id"], action: "organization.change_reviewed", actor_principal_id: @reviewer.id)

      Governance::ApprovalResolver.resolve!(approval: proposal.reload.approval, status: "approved", principal: @admin)
      claim = review.merge(reviewer_function: "risk_and_security", reviewer_id: @media_manager.id, recorded_at: "2026-11-26T04:00:00Z")
      post "#{path}/transition", params: { to_state: "pilot", reviews: [ claim ] }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal 1, json.dig("data", "recorded_reviews").size, "a review written in someone else's name is a claim, not a review"
      assert_equal 2, json.dig("data", "payload", "reviews").size

      post "#{path}/apply", headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/at least 2 independent reviewer/, json["detail"] + json.dig("errors", "governance").to_s)

      post "#{path}/reviews", params: review.merge(reviewer_function: "risk_and_security"), headers: @admin_headers, as: :json
      assert_response :created
      post "#{path}/apply", headers: @manager_headers, as: :json
      assert_response :ok
      assert Workforce::Position.exists?(enterprise: @enterprise, key: "software.qa.lead")
    end
  end
end
