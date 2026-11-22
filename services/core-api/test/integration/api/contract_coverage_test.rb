require "test_helper"

module Api
  # Exercises the declared error responses of every endpoint so the OpenAPI
  # coverage report reflects real behaviour, not just happy paths.
  class ContractCoverageTest < ActionDispatch::IntegrationTest
    PROTECTED_GETS = %w[
      /api/v1/enterprise /api/v1/companies /api/v1/companies/software /api/v1/org_units/software.product
      /api/v1/agents /api/v1/agents/software.product.business-analyst /api/v1/roles /api/v1/capabilities
      /api/v1/search?q=soft /api/v1/blueprint_imports /api/v1/audit_events
    ].freeze

    INDEX_GETS_REQUIRING_GRANTS = %w[
      /api/v1/enterprise /api/v1/companies /api/v1/agents /api/v1/roles /api/v1/capabilities
      /api/v1/search?q=soft /api/v1/blueprint_imports /api/v1/audit_events
    ].freeze

    setup do
      @enterprise = build_small_enterprise
    end

    test "liveness probe" do
      get "/up"
      assert_response :ok
    end

    test "every protected endpoint answers 401 problem+json without credentials" do
      PROTECTED_GETS.each do |path|
        get path
        assert_response :unauthorized, path
        assert_equal "application/problem+json", response.media_type, path
      end
    end

    test "index endpoints answer 403 to principals without grants; detail endpoints hide existence" do
      create_human(@enterprise, email: "nobody@example.test")
      sign_in("nobody@example.test")

      INDEX_GETS_REQUIRING_GRANTS.each do |path|
        get path
        assert_response :forbidden, path
      end
      get "/api/v1/companies/software"
      assert_response :not_found
    end
  end
end
