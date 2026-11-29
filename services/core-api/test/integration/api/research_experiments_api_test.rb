require "test_helper"

module Api
  # Results of executed AEOS-CEB experiments: schema-validated, bound to the
  # manifest, counted from executed runs only, immutable once recorded.
  # Uses the contract examples (a test_fixture manifest and its result).
  class ResearchExperimentsApiTest < ActionDispatch::IntegrationTest
    EXAMPLES = Rails.configuration.x.aeos.contracts_path.join("examples")

    setup do
      @enterprise = build_small_enterprise
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @manifest = JSON.parse(EXAMPLES.join("experiment-manifest.v1/ceb-fixture-controlled.json").read)
      @results = JSON.parse(EXAMPLES.join("experiment-result.v1/ceb-fixture-controlled.json").read)
    end

    def create_experiment(manifest = @manifest)
      post "/api/v1/research/experiments", params: { manifest: }, headers: @admin_headers, as: :json
      assert_response :created
      json.dig("data", "id")
    end

    def resealed(results)
      seal_document(results)
    end

    test "records validated results once and exposes them in the observatory list" do
      id = create_experiment
      assert_equal "locked", json.dig("data", "status")
      assert_equal({}, json.dig("data", "results"))

      post "/api/v1/research/experiments/#{id}/results", params: { results: @results }, headers: { "X-CSRF-Token" => csrf_token }, as: :json
      assert_response :unauthorized
      post "/api/v1/research/experiments/#{id}/results", params: { results: @results }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/research/experiments/#{SecureRandom.uuid_v7}/results", params: { results: @results }, headers: @admin_headers, as: :json
      assert_response :not_found
      post "/api/v1/research/experiments/#{id}/results", params: { results: "not an object" }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      post "/api/v1/research/experiments/#{id}/results", params: { results: @results }, headers: @admin_headers, as: :json
      assert_response :ok
      assert_equal "completed", json.dig("data", "status")
      assert_equal "test_fixture", json.dig("data", "results", "evidence_class")
      assert_equal @results.dig("seal", "digest"), json.dig("data", "results", "seal", "digest")
      event = Governance::AuditEvent.find_by!(action: "research.results_recorded", subject_id: id)
      assert_equal "test_fixture", event.data["evidence_class"]
      assert_equal @results.dig("summary", "runs_executed"), event.data["runs_executed"]

      # Immutable once recorded.
      post "/api/v1/research/experiments/#{id}/results", params: { results: @results }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/immutable/, json["detail"])

      get "/api/v1/research/experiments", params: { status: "completed" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ id ], json["data"].map { _1["id"] }
      assert_equal "inconclusive", json.dig("data", 0, "results", "analysis", "status")
    end

    test "rejects results that are tampered, belong to another manifest, or misstate what ran" do
      id = create_experiment

      tampered = @results.deep_dup.tap { _1["runs"][0]["oracle"]["passed"] = !_1["runs"][0]["oracle"]["passed"] }
      post "/api/v1/research/experiments/#{id}/results", params: { results: tampered }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/seal mismatch/, json["detail"])

      other_manifest = resealed(@results.merge("manifest_digest" => "sha256:#{'0' * 64}"))
      post "/api/v1/research/experiments/#{id}/results", params: { results: other_manifest }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/manifest_digest/, json["detail"])

      live_claim = resealed(@results.merge("evidence_class" => "executed_live"))
      post "/api/v1/research/experiments/#{id}/results", params: { results: live_claim }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/evidence_class executed_live does not match the manifest executor deterministic_fixture/, json["detail"])

      inflated = resealed(@results.deep_dup.tap { _1["summary"]["runs_executed"] += 1 })
      post "/api/v1/research/experiments/#{id}/results", params: { results: inflated }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/runs_executed/, json["detail"])

      fabricated = resealed(@results.deep_dup.tap do |doc|
        doc["runs"][0]["status"] = "not_run"
        doc["summary"]["runs_executed"] -= 1
        doc["summary"]["runs_not_run"] += 1
      end)
      post "/api/v1/research/experiments/#{id}/results", params: { results: fabricated }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/cannot have an oracle evaluation/, json["detail"])

      undeclared = resealed(@results.deep_dup.tap { _1["runs"][0]["condition"] = "secret-arm" })
      post "/api/v1/research/experiments/#{id}/results", params: { results: undeclared }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/undeclared condition secret-arm/, json["detail"])

      not_a_result = { "schema" => "aeos.experiment-result/v1", "free" => "hash" }
      post "/api/v1/research/experiments/#{id}/results", params: { results: not_a_result }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      assert_equal "locked", Research::Experiment.find(id).status
    end

    test "refuses results for a manifest that no runner can execute and validates results sent at creation" do
      protocol_only = build_experiment_manifest
      post "/api/v1/research/experiments", params: { manifest: protocol_only, results: { "anything" => 1 } }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content

      id = create_experiment(protocol_only)
      bound = resealed(@results.merge("experiment_id" => protocol_only["experiment_id"], "manifest_digest" => protocol_only.dig("seal", "digest"),
                                      "track" => protocol_only["track"], "evaluation_mode" => protocol_only["evaluation_mode"]))
      post "/api/v1/research/experiments/#{id}/results", params: { results: bound }, headers: @admin_headers, as: :json
      assert_response :unprocessable_content
      assert_match(/no run_plan/, json["detail"])

      post "/api/v1/research/experiments", params: { manifest: @manifest, results: @results }, headers: @admin_headers, as: :json
      assert_response :created
      assert_equal "completed", json.dig("data", "status")
    end
  end
end
