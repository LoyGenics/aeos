require "test_helper"

module Api
  class OrganizationTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      sign_in("admin@example.test")
    end

    test "enterprise overview reports blueprint and structural counts" do
      get "/api/v1/enterprise"
      assert_response :ok

      data = json["data"]
      assert_equal "test-ent", data["key"]
      assert_equal({ "key" => "test-holding", "version" => "1.0.0", "status" => "provisional" },
                   data["blueprint"].slice("key", "version", "status"))
      counts = data["counts"]
      assert_equal 3, counts["companies"]
      assert_equal 2, counts["subsidiaries"]
      assert_equal 2, counts["executive_domains"]
      assert_equal 2, counts["offices"]
      assert_equal 3, counts["departments"]
      assert_equal 11, counts["positions"]
      assert_equal 11, counts["agents"]
      assert_equal 0, counts["vacant_positions"]
      assert_equal 5, counts["capabilities"]
      assert counts["critical_role_gaps"].positive?
    end

    test "companies are listed holding first with CEO and counts" do
      get "/api/v1/companies"
      assert_response :ok

      keys = json["data"].map { _1["key"] }
      assert_equal %w[holding software media], keys
      software = json["data"].second
      assert_equal "Software CEO", software.dig("ceo", "title")
      assert_equal "holding.group-ceo", software.dig("ceo", "reports_to", "key")
      assert_equal "software.company-ceo", software.dig("ceo", "occupant", "handle")
      assert_equal({ "units" => 2, "departments" => 2, "positions" => 5, "agents" => 5 }, software["counts"])
    end

    test "company detail returns the full unit tree" do
      get "/api/v1/companies/holding"
      assert_response :ok

      root = json.dig("data", "root_unit")
      assert_equal "holding.council", root["key"]
      assert_equal [ "holding.group-ceo" ], root["positions"].map { _1["key"] }
      assert root["positions"].first["is_head"]
      assert_equal %w[holding.ex holding.te], root["children"].map { _1["key"] }
      technology = root["children"].second
      assert_equal "holding.te.group-cto", technology["positions"].first["key"]
      assert technology["positions"].first["is_head"]
      assert_equal "holding.te.architecture", technology.dig("children", 0, "key")
    end

    test "unknown companies return 404" do
      get "/api/v1/companies/nope"
      assert_response :not_found
    end

    test "org unit detail exposes ancestors, head, positions and capabilities" do
      get "/api/v1/org_units/holding.ex.office"
      assert_response :ok

      data = json["data"]
      assert_equal %w[holding.council holding.ex], data["ancestors"].map { _1["key"] }
      assert_equal "holding.group-ceo", data.dig("head", "key"), "office led by a referenced ancestor position"
      assert_equal [ "holding.ex.office.chief-of-staff" ], data["positions"].map { _1["key"] }
      assert_equal "holding.group-ceo", data.dig("positions", 0, "reports_to", "key")
      assert_equal [ "holding.ex.office" ], data["capabilities"].map { _1["key"] }
      assert_equal "holding", data.dig("company", "key")
    end

    test "agents can be searched, filtered and paginated" do
      get "/api/v1/agents", params: { per_page: 4 }
      assert_response :ok
      assert_equal 4, json["data"].size
      assert_equal({ "page" => 1, "per_page" => 4, "total" => 11 }, json["meta"])

      get "/api/v1/agents", params: { company: "software" }
      assert_equal 5, json["meta"]["total"]

      get "/api/v1/agents", params: { q: "analyst" }
      assert_equal [ "software.product.business-analyst" ], json["data"].map { _1["handle"] }

      get "/api/v1/agents", params: { role: "company-ceo" }
      assert_equal %w[media.company-ceo software.company-ceo], json["data"].map { _1["handle"] }

      get "/api/v1/agents", params: { org_unit: "software.product" }
      assert_equal 2, json["meta"]["total"]
    end

    test "agent detail includes positions, reporting chain and honest activity state" do
      get "/api/v1/agents/software.product.business-analyst"
      assert_response :ok

      data = json["data"]
      assert_equal "Business Analyst", data["display_name"]
      assert_equal "no_activity_recorded", data.dig("activity", "state")
      assert_nil data.dig("activity", "execution_backend")
      assert_equal %w[software.company-ceo holding.group-ceo], data["reporting_chain"].map { _1["position_key"] }
      assert_equal "software.product", data.dig("positions", 0, "org_unit", "key")
      assert data.dig("positions", 0, "primary")
      assert_equal [ "software.product" ], data["capabilities"].map { _1["key"] }
    end

    test "roles report coverage and critical filtering" do
      get "/api/v1/roles", params: { critical: true }
      assert_response :ok

      roles = json["data"].index_by { _1["key"] }
      assert roles.values.all? { _1["critical"] }
      assert_equal [ 1, 1 ], roles["business-analyst"].values_at("position_count", "staffed_count")
      assert_equal [ 0, 0 ], roles["technical-lead"].values_at("position_count", "staffed_count")

      get "/api/v1/roles", params: { q: "illustrator" }
      assert_equal [ "illustrator" ], json["data"].map { _1["key"] }
    end

    test "capabilities list owners and can be filtered by company" do
      get "/api/v1/capabilities"
      assert_response :ok
      assert_equal 5, json["data"].size
      assert json["data"].all? { _1["taxonomy_status"] == "provisional" }

      get "/api/v1/capabilities", params: { company: "media" }
      assert_equal [ "media.visual" ], json["data"].map { _1["key"] }
      assert_equal "media", json.dig("data", 0, "owners", 0, "company", "key")
    end

    test "search ranks prefix matches and requires two characters" do
      get "/api/v1/search", params: { q: "q" }
      assert_response :unprocessable_content

      get "/api/v1/search", params: { q: "quality" }
      assert_response :ok
      assert_equal({ "type" => "org_unit", "key" => "software.qa" }, json["data"].first.slice("type", "key"))

      get "/api/v1/search", params: { q: "soft", limit: 3 }
      assert_equal "company", json.dig("data", 0, "type")
      assert_operator json["data"].size, :<=, 3
    end

    test "blueprint imports and audit events are available to admins" do
      get "/api/v1/blueprint_imports"
      assert_response :ok
      assert_equal "applied", json.dig("data", 0, "outcome")
      assert_equal "system:test", json.dig("data", 0, "imported_by"), "system imports are attributed via the audit record"

      get "/api/v1/audit_events", params: { limit: 5 }
      assert_response :ok
      actions = json["data"].map { _1["action"] }
      assert_includes actions, "identity.session_started"

      get "/api/v1/audit_events", params: { before: "not-a-time" }
      assert_response :unprocessable_content
    end
  end
end
