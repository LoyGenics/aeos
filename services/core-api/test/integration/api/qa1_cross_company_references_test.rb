require "test_helper"

# QA1 adversarial review: cross-company references through ids/keys in request
# bodies. A company-scoped manager must not be able to pull records of a company
# they cannot see into their own company's records. Each test asserts the
# expected behaviour and fails on the code under review.
module Api
  class Qa1CrossCompanyReferencesTest < ActionDispatch::IntegrationTest
    include CustomerIntakeHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @media_manager = create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ])
      @software_manager = create_human(@enterprise, email: "sw-mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @software_headers = bearer(Identity::ApiToken.issue!(principal: @software_manager, name: "sw").last)
    end

    test "qa1 assigning a Work Order to an agent of a company the manager cannot see is refused" do
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @software_manager,
                                              attributes: { title: "Export fix" }, actor: actor_for(@software_manager))
      get "/api/v1/agents/media.visual.illustrator", headers: @software_headers
      assert_response :not_found, "precondition: the media agent is invisible to the software manager"

      post "/api/v1/work_orders/#{wo.key}/assignment", params: { responsible_agent_handle: "media.visual.illustrator" },
                                                       headers: @software_headers, as: :json

      assert_includes [ 404, 422 ], response.status, "ADR-0025 §8: assignment stays within the Work Order's own company"
      assert_nil wo.reload.responsible_agent_id
    end

    test "qa1 approving a plan that assigns another company's agent needs manage rights on that company" do
      request = intake!(enterprise: @enterprise, company: @software, principal: @admin)
      analyzing!(request, @admin)
      document = { "summary" => "Build it", "items" => [
        plan_item("build", title: "Build the export fix", responsible_agent_handle: "media.visual.illustrator")
      ] }
      CustomerIntake::Planning.submit!(request:, principal: @admin, document:, actor: actor_for(@admin))

      post "/api/v1/customer_requests/#{request.key}/plans/1/decision", params: { decision: "approved" }, headers: @software_headers, as: :json

      assert_includes [ 403, 422 ], response.status, "the plan routes work to a media agent; a software-only manager approved it"
      assert_not request.reload.plans.first.status_approved?
    end

    test "qa1 a Work Order cannot be created under a parent Work Order of a company the manager cannot see" do
      media_parent, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @media, requester_principal: @media_manager,
                                                        attributes: { title: "Media campaign" }, actor: actor_for(@media_manager))

      post "/api/v1/work_orders", params: { company_key: "software", title: "Child", parent_work_order_id: media_parent.id },
                                  headers: @software_headers, as: :json

      assert_includes [ 404, 422 ], response.status, "a software manager attached work to an invisible media parent"
      assert_not WorkManagement::WorkOrder.exists?(parent_work_order_id: media_parent.id)
    end
  end
end
