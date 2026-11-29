require "test_helper"

# QA1 adversarial review: idempotent create replays are looked up by
# (enterprise, idempotency_key) only, before the company or the caller's
# visibility is considered, so a company-scoped manager who reuses another
# company's key receives that company's record (same class of defect as the
# radar scan replay). Detail endpoints answer 404 for the same record.
module Api
  class Qa1IdempotencyReplayTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @media_manager = create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ])
      software_manager = create_human(@enterprise, email: "sw-mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @software_headers = bearer(Identity::ApiToken.issue!(principal: software_manager, name: "sw").last)
    end

    test "qa1 a Work Order idempotency replay never returns another company's Work Order" do
      media_wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @media, requester_principal: @media_manager,
                                                    attributes: { title: "Confidential campaign brief", idempotency_key: "intake-42" },
                                                    actor: actor_for(@media_manager))
      get "/api/v1/work_orders/#{media_wo.key}", headers: @software_headers
      assert_response :not_found, "precondition: the software manager cannot see the media Work Order"

      post "/api/v1/work_orders", params: { company_key: "software", title: "Anything", idempotency_key: "intake-42" },
                                  headers: @software_headers, as: :json

      assert_not_equal media_wo.key, json.dig("data", "key"), "the replay disclosed #{media_wo.key}: #{json['data']&.slice('title', 'company')}"
      assert_includes [ 201, 409, 422 ], response.status
    end

    test "qa1 a customer request idempotency replay never returns another company's request" do
      media_request, = CustomerIntake::Lifecycle.create!(
        enterprise: @enterprise, company: @media, principal: @media_manager, actor: actor_for(@media_manager),
        attributes: { title: "Rebrand for ACME", requester_name: "Dana", requester_contact: "dana@acme.example",
                      problem_statement: "Brand refresh before the merger is announced.", desired_outcome: "New logo",
                      idempotency_key: "mail-1001" }
      )
      get "/api/v1/customer_requests/#{media_request.key}", headers: @software_headers
      assert_response :not_found, "precondition: the software manager cannot see the media request"

      post "/api/v1/customer_requests", params: { company_key: "software", title: "Anything", requester_name: "X",
                                                  problem_statement: "Something broke here.", desired_outcome: "Fixed",
                                                  idempotency_key: "mail-1001" }, headers: @software_headers, as: :json

      assert_not_equal media_request.key, json.dig("data", "key"), "the replay disclosed #{media_request.key}: #{json['data']&.slice('title')}"
      assert_includes [ 201, 409, 422 ], response.status
    end
  end
end
