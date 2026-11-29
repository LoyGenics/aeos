require "test_helper"

module Api
  class EvolutionApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      headers = ->(principal) { bearer(Identity::ApiToken.issue!(principal:, name: principal.email).last) }
      @admin_headers = headers.call(@admin)
      @manager_headers = headers.call(@manager)
      @viewer_headers = headers.call(@viewer)
      @media_headers = headers.call(@media_viewer)
      @nobody_headers = headers.call(@nobody)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    def temporary_specialist_proposal
      submit_proposal(enterprise: @enterprise, proposer: @manager, company: @software, proposal_type: "temporary_specialist",
                      human_authorization_required: false, interventions: [
                        { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.temp-reviewer", "title" => "Temporary reviewer",
                          "org_unit_key" => "software.qa", "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-ceo",
                          "heads_unit" => false, "expires_at" => in_days(30) },
                        { "id" => "IV-2", "kind" => "create_agent", "handle" => "software.qa.temp-reviewer", "display_name" => "Temporary Reviewer",
                          "position_key" => "software.qa.temp-reviewer", "expires_at" => in_days(30) }
                      ])
    end

    test "apply and revert change the organization only for authorized principals with governance satisfied" do
      proposal = temporary_specialist_proposal
      path = "/api/v1/evolution/proposals/#{proposal.id}"

      post "#{path}/apply", headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "#{path}/apply", headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "#{path}/apply", headers: @media_headers, as: :json
      assert_response :not_found

      post "#{path}/apply", headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/must be in pilot or active/, json["detail"])

      authorize_proposal(proposal, approver: @admin, reviews: [ review_entry("workforce_governance", @reviewer) ], mover: @manager)

      get "/api/v1/evolution/proposals", headers: @viewer_headers
      assert_response :ok
      assert_equal({ "status" => "not_applied", "intervention_count" => 2, "impact" => "low" },
                   json["data"].first["application"].slice("status", "intervention_count", "impact"))

      post "#{path}/apply", headers: @manager_headers, as: :json
      assert_response :ok
      application = json.dig("data", "application")
      assert_equal "applied", application["status"]
      assert_equal 4, application["change_event_count"]
      assert_equal %w[create create create create], application["effects"].map { _1["op"] }
      assert Workforce::Position.current.exists?(enterprise: @enterprise, key: "software.qa.temp-reviewer")

      post "#{path}/revert", params: { reason: "no" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post "#{path}/revert", params: { reason: "Pilot cancelled" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "#{path}/revert", params: { reason: "Pilot cancelled" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "#{path}/revert", params: { reason: "Pilot cancelled" }, headers: @media_headers, as: :json
      assert_response :not_found

      post "#{path}/revert", params: { reason: "Pilot cancelled" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal [ "reverted", "Pilot cancelled" ], json.dig("data", "application").values_at("status", "revert_reason")
      assert Workforce::Position.find_by!(enterprise: @enterprise, key: "software.qa.temp-reviewer").lifecycle_retired?
    end

    test "high-impact proposals refuse application until two independent reviews exist" do
      proposal = submit_proposal(enterprise: @enterprise, proposer: @manager, company: @software, proposal_type: "permanent_role", interventions: [
        { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.lead", "title" => "QA Lead", "org_unit_key" => "software.qa",
          "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-cto", "heads_unit" => true, "expires_at" => nil }
      ])
      authorize_proposal(proposal, approver: @admin, reviews: [ review_entry("enterprise_architecture", @reviewer) ], mover: @manager)

      post "/api/v1/evolution/proposals/#{proposal.id}/apply", headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:organization-change-not-applied", json["type"]
      assert(json.dig("errors", "governance").any? { _1.include?("at least 2 independent reviewer") })
      assert_not Workforce::Position.exists?(enterprise: @enterprise, key: "software.qa.lead")
    end

    test "capability gaps and performance are authorized and scoped to visible companies" do
      create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Train a churn model", capabilities: [ "data.science" ])

      get "/api/v1/evolution/capability_gaps"
      assert_response :unauthorized
      get "/api/v1/evolution/capability_gaps", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/evolution/capability_gaps", headers: @viewer_headers
      assert_response :ok
      assert_equal [ "software:data.science" ], json["data"].map { _1["id"] }
      assert_equal "temporary_specialist", json.dig("data", 0, "recommendation", "proposal_type")
      get "/api/v1/evolution/capability_gaps", params: { company: "software" }, headers: @media_headers
      assert_response :ok
      assert_empty json["data"]

      wo = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Round discounts")
      drive_to_running(wo, author: @manager, reviewer: @admin)
      engineer = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      qa = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")
      recorded_attempt(work_order: wo, author: engineer, qa:, actor: actor_for(@admin))
      transition_work_order(wo, "submit_for_review", @manager)
      transition_work_order(wo, "accept", @admin, reviewer: true)

      get "/api/v1/evolution/performance"
      assert_response :unauthorized
      get "/api/v1/evolution/performance", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/evolution/performance", params: { company: "software" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ engineer.handle, qa.handle ], json["data"].map { _1.dig("agent", "handle") }
      assert_equal "none", json.dig("meta", "ranking")
      assert_equal 1, json.dig("data", 0, "performance", "accepted_work_orders", "count")

      get "/api/v1/agents/#{engineer.handle}/performance"
      assert_response :unauthorized
      get "/api/v1/agents/#{engineer.handle}/performance", headers: @media_headers
      assert_response :not_found
      get "/api/v1/agents/#{engineer.handle}/performance", headers: @viewer_headers
      assert_response :ok
      assert_equal [ engineer.handle, 1, 1 ], [ json.dig("data", "agent", "handle"), json.dig("data", "qa_verified_runs", "accepted"),
                                                 json.dig("data", "prediction_accuracy", "materialized") ]
      assert_equal [ "first_accepted_outcome" ], json.dig("data", "achievements").map { _1["key"] }
    end
  end
end
