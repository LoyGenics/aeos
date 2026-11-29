require "test_helper"

module Api
  class RegistryTest < ActionDispatch::IntegrationTest
    SNAPSHOT = Rails.configuration.x.aeos.organization_path.parent.join("governance/registry.snapshot.json")

    setup do
      @enterprise = build_small_enterprise
      Standards::RegistryImporter.call(path: SNAPSHOT, enterprise: @enterprise, actor: system_actor)
      create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      sign_in("viewer@example.test")
    end

    test "summary reports the imported digest and counts" do
      get "/api/v1/registry"
      assert_response :ok
      data = json["data"]
      assert_equal JSON.parse(SNAPSHOT.read)["digest"], data["digest"]
      assert_equal data["counts"]["policies"] + data["counts"]["rules"], data["counts"]["standards"]
      assert_equal 3, data["counts"]["skills"]
      assert_equal 1, data["counts"]["golden_paths"]
    end

    test "standards are listed policies first and can be filtered" do
      get "/api/v1/registry/standards"
      assert_response :ok
      kinds = json["data"].map { _1["kind"] }
      assert_equal kinds.sort_by { _1 == "policy" ? 0 : 1 }, kinds
      gen = json["data"].find { _1["key"] == "STD-GEN-001" }
      assert_equal 1, gen["versions"].size
      assert gen["sources"].first["reviewed"]

      get "/api/v1/registry/standards", params: { kind: "rule", status: "enforced" }
      assert json["data"].all? { _1["kind"] == "rule" && _1["status"] == "enforced" }

      get "/api/v1/registry/standards", params: { q: "csrf" }
      assert_equal [ "STD-SEC-003" ], json["data"].map { _1["key"] }
    end

    test "skills expose evaluation coverage without claiming verification" do
      get "/api/v1/registry/skills"
      assert_response :ok
      skill = json["data"].find { _1["key"] == "requirements-analysis" }
      assert_equal "candidate", skill["status"]
      assert_equal({ "method" => "deterministic", "evaluator" => "requirements-analysis/v1", "case_count" => 5, "evidence_count" => 0 }, skill["evaluation"])
      assert_includes skill["files"], "SKILL.md"
    end

    test "golden paths list pinned technologies and verification commands" do
      get "/api/v1/registry/golden_paths"
      assert_response :ok
      path = json["data"].sole
      assert_equal "rails-api-postgresql", path["key"]
      assert_includes path["verification"].map { _1["command"] }, [ "bin/rails", "test" ]
      assert_equal({ "RAILS_ENV" => "test" }, path["verification"].find { _1["command"] == [ "bin/rails", "test" ] }["env"])
      assert_includes path["technologies"], { "name" => "rails", "version" => "8.1.4.1" }
    end

    test "principals without grants cannot read the registry" do
      delete "/api/v1/session", headers: { "X-CSRF-Token" => csrf_token }
      create_human(@enterprise, email: "nobody@example.test")
      sign_in("nobody@example.test")
      %w[/api/v1/registry /api/v1/registry/standards /api/v1/registry/skills /api/v1/registry/golden_paths].each do |path|
        get path
        assert_response :forbidden, path
      end
    end

    test "endpoints require authentication" do
      delete "/api/v1/session", headers: { "X-CSRF-Token" => csrf_token }
      %w[/api/v1/registry /api/v1/registry/standards /api/v1/registry/skills /api/v1/registry/golden_paths].each do |path|
        get path
        assert_response :unauthorized, path
      end
    end
  end
end
