require "test_helper"

module Api
  # Organization membership never grants access: only explicit grants do, and
  # company-scoped grants must not leak other companies (master prompt §10.1).
  class AuthorizationTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
    end

    test "a company-scoped viewer sees the holding and its company only" do
      create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      sign_in("viewer@example.test")

      get "/api/v1/companies"
      assert_equal %w[holding software], json["data"].map { _1["key"] }

      get "/api/v1/companies/media"
      assert_response :not_found
      get "/api/v1/org_units/media.visual"
      assert_response :not_found
      get "/api/v1/agents/media.visual.illustrator"
      assert_response :not_found

      get "/api/v1/agents", params: { per_page: 200 }
      assert json["data"].none? { _1.dig("company", "key") == "media" }

      get "/api/v1/search", params: { q: "visual" }
      assert json["data"].none? { _1["company_key"] == "media" }

      get "/api/v1/capabilities"
      assert_not_includes json["data"].map { _1["key"] }, "media.visual"

      get "/api/v1/enterprise"
      assert_equal 2, json.dig("data", "counts", "companies")
    end

    test "company-scoped principals cannot read enterprise-wide governance records" do
      create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      sign_in("viewer@example.test")

      get "/api/v1/audit_events"
      assert_response :forbidden
      get "/api/v1/blueprint_imports"
      assert_response :forbidden
    end

    test "auditors can read the audit log" do
      create_human(@enterprise, email: "auditor@example.test", grants: [ [ :auditor, nil ] ])
      sign_in("auditor@example.test")

      get "/api/v1/audit_events"
      assert_response :ok
    end

    test "principals without grants are denied" do
      create_human(@enterprise, email: "nobody@example.test")
      sign_in("nobody@example.test")

      get "/api/v1/enterprise"
      assert_response :forbidden
      get "/api/v1/companies"
      assert_response :forbidden
    end

    test "principals never see another enterprise" do
      other = Organizations::Enterprise.create!(key: "other-ent", name: "Other Enterprise")
      create_human(other, email: "outsider@example.test", grants: [ [ :enterprise_admin, nil ] ])
      sign_in("outsider@example.test")

      get "/api/v1/companies"
      assert_equal [], json["data"]
      get "/api/v1/companies/software"
      assert_response :not_found
      get "/api/v1/agents/software.product.business-analyst"
      assert_response :not_found
    end
  end
end
