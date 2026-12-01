require "test_helper"

module Api
  # HTTP surface of the evidence-gated lesson lifecycle (ADR-0020): every
  # endpoint's success and error paths, validated against the OpenAPI contract.
  class ExperienceLessonsApiTest < ActionDispatch::IntegrationTest
    include LessonEvidenceHelpers

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @author = create_human(@enterprise, email: "author@example.test", grants: [ [ :company_manager, "software" ] ])
      @evaluator = create_human(@enterprise, email: "evaluator@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @media = create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)

      @headers = %i[author evaluator reviewer viewer media nobody worker].to_h do |name|
        [ name, bearer(Identity::ApiToken.issue!(principal: instance_variable_get("@#{name}"), name: name.to_s).last) ]
      end
      @anon = { "X-CSRF-Token" => csrf_token }

      import_registry_snapshot(@enterprise)
      @source = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker)
      @held_out = Array.new(2) do
        record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager")
      end
    end

    def lesson_body(key: "shared-scope-parity", recommendation: { action: "require", subject: "parity tests before editing shared scopes" })
      {
        company_key: "software", source_episode_ids: [ @source.episode.id ], key:, distillation_level: "L1", evidence_level: "supported",
        title: "Parity tests before shared scope edits", mechanism: "A shared date scope feeds the dashboard and the export.",
        applicability: { technologies: [ { name: "rails" } ], conditions: [], not_applicable_when: [], repository_refs: [ "github.com/aeos/example-repo" ] },
        recommendation:
      }
    end

    def create_verified_lesson(key: "shared-scope-parity", recommendation: nil)
      body = recommendation ? lesson_body(key:, recommendation:) : lesson_body(key:)
      post "/api/v1/experience/lessons", params: body, headers: @headers[:author], as: :json
      assert_response :created
      id = json.dig("data", "id")
      post "/api/v1/experience/lessons/#{id}/transition", params: { to_status: "evaluated", held_out_episode_ids: @held_out.map { _1.episode.id } },
                                                          headers: @headers[:evaluator], as: :json
      assert_response :ok
      post "/api/v1/experience/lessons/#{id}/transition", params: { to_status: "verified" }, headers: @headers[:reviewer], as: :json
      assert_response :ok
      id
    end

    test "a lesson goes from recorded evidence to verified, promoted, rolled back, monitored and revised over HTTP" do
      post "/api/v1/experience/lessons", params: lesson_body.merge(evaluation_evidence: { held_out_cases: 3 }), headers: @headers[:author], as: :json
      assert_response :unprocessable_content
      post "/api/v1/experience/lessons", params: lesson_body.merge(source_episode_ids: [ SecureRandom.uuid_v7 ]), headers: @headers[:author], as: :json
      assert_response :unprocessable_content

      post "/api/v1/experience/lessons", params: lesson_body, headers: @headers[:author], as: :json
      assert_response :created
      lesson_id = json.dig("data", "id")
      first_digest = json.dig("data", "digest")
      assert_equal [ 1, "candidate", "production", 0 ], json["data"].values_at("version", "status", "data_origin", "open_contradiction_count")
      assert_equal [ { "name" => "rails", "range" => nil } ], json.dig("data", "applicability", "technologies")

      # Detail endpoint
      get "/api/v1/experience/lessons/#{lesson_id}"
      assert_response :unauthorized
      get "/api/v1/experience/lessons/#{lesson_id}", headers: @headers[:nobody]
      assert_response :not_found
      get "/api/v1/experience/lessons/#{lesson_id}", headers: @headers[:media]
      assert_response :not_found
      get "/api/v1/experience/lessons/#{lesson_id}", headers: @headers[:viewer]
      assert_response :ok
      assert_equal first_digest, json.dig("data", "versions", 0, "digest")
      assert_equal [ @source.episode.id ], json.dig("data", "source_episode_ids")

      # Fabricated held-out ids are refused with their problem codes
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated", held_out_episode_ids: [ SecureRandom.uuid_v7 ] },
                                                                 headers: @headers[:evaluator], as: :json
      assert_response :unprocessable_content
      assert_equal [ "evaluation.case_not_found" ], json.dig("errors", "problems")

      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated", held_out_episode_ids: @held_out.map { _1.episode.id } },
                                                                 headers: @headers[:evaluator], as: :json
      assert_response :ok
      assert_equal [ true, 2, 2 ], json.dig("data", "evaluation").values_at("passed", "case_count", "passed_case_count")

      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "verified" }, headers: @headers[:author], as: :json
      assert_response :unprocessable_content
      assert_equal [ "verifier.is_author" ], json.dig("errors", "problems")
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "verified", review_after_days: 400 }, headers: @headers[:reviewer], as: :json
      assert_response :unprocessable_content
      assert_equal [ "verification.review_period_invalid" ], json.dig("errors", "problems")
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "verified", review_after_days: 60 }, headers: @headers[:reviewer], as: :json
      assert_response :ok
      assert_equal @reviewer.id, json.dig("data", "verified_by_principal_id")
      # ADR-0031: a bounded review date; past it the lesson is served as stale (evaluation at read).
      review_by = Time.iso8601(json.dig("data", "review_by"))
      assert_in_delta (Time.iso8601(json.dig("data", "verified_at")) + 60.days).to_i, review_by.to_i, 1
      assert_equal false, json.dig("data", "stale")
      travel_to(review_by + 1.second) do
        get "/api/v1/experience/lessons/#{lesson_id}", headers: @headers[:reviewer]
        assert_equal [ "verified", true ], json["data"].values_at("status", "stale")
      end

      # Promotion needs a released registry version
      skill = registry_version_for(@enterprise, item_type: "skill", key: "impact-analysis")
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "promoted", promoted_registry_item_key: "STD-ENG-004" },
                                                                 headers: @headers[:reviewer], as: :json
      assert_response :unprocessable_content
      post "/api/v1/experience/lessons/#{lesson_id}/transition",
           params: { to_status: "promoted", registry_ref: { item_type: "skill", key: "impact-analysis", version: skill.version, digest: SAMPLE_LOCK_DIGEST } },
           headers: @headers[:reviewer], as: :json
      assert_response :unprocessable_content
      assert_equal [ "promotion.registry_digest_mismatch" ], json.dig("errors", "problems")
      post "/api/v1/experience/lessons/#{lesson_id}/transition",
           params: { to_status: "promoted", registry_ref: { item_type: "skill", key: "impact-analysis", version: skill.version, digest: skill.digest } },
           headers: @headers[:reviewer], as: :json
      assert_response :ok
      assert_equal [ 2, "L2", "promoted" ], json["data"].values_at("version", "distillation_level", "status")
      assert_equal skill.digest, json.dig("data", "registry_ref", "digest")

      # Rollback (people only)
      post "/api/v1/experience/lessons/#{lesson_id}/rollback", params: { to_version: 1, reason: "revert" }, headers: @anon, as: :json
      assert_response :unauthorized
      post "/api/v1/experience/lessons/#{lesson_id}/rollback", params: { to_version: 1, reason: "revert" }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post "/api/v1/experience/lessons/#{lesson_id}/rollback", params: { to_version: 1, reason: "revert" }, headers: @headers[:media], as: :json
      assert_response :not_found
      post "/api/v1/experience/lessons/#{lesson_id}/rollback", params: { to_version: 1, reason: "revert" }, headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_equal [ "rollback.not_human" ], json.dig("errors", "problems")
      post "/api/v1/experience/lessons/#{lesson_id}/rollback", params: { to_version: 1, reason: "Skill change reverted in the registry" },
                                                               headers: @headers[:reviewer], as: :json
      assert_response :ok
      assert_equal [ 3, "L1", "verified", nil ], json["data"].values_at("version", "distillation_level", "status", "registry_ref")
      pin = { kind: "lesson", id: lesson_id, version: 3, digest: json.dig("data", "digest"), disclosure_level: "insight" }

      # Monitoring outcomes from runs that pinned the lesson
      applied = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker,
                                       author_handle: "software.product.product-manager", pins: [ pin.stringify_keys ])
      outcome_body = { agent_run_id: applied.author_run.id, episode_id: applied.episode.id }
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: outcome_body, headers: @anon, as: :json
      assert_response :unauthorized
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: outcome_body, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: outcome_body, headers: @headers[:media], as: :json
      assert_response :not_found
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: outcome_body.merge(agent_run_id: @source.author_run.id), headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_includes json.dig("errors", "problems"), "outcome.lesson_not_applied"
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: outcome_body, headers: @headers[:worker], as: :json
      assert_response :created
      assert_equal [ false, "none", 3 ], json.dig("data", "outcome").values_at("regressed", "action", "pinned_version")
      assert_equal "monitored", json.dig("data", "lesson", "status")

      # Revision appends an L1 version and restarts at candidate
      post "/api/v1/experience/lessons/#{lesson_id}/revise", params: { mechanism: "Narrowed." }, headers: @anon, as: :json
      assert_response :unauthorized
      post "/api/v1/experience/lessons/#{lesson_id}/revise", params: { mechanism: "Narrowed." }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post "/api/v1/experience/lessons/#{lesson_id}/revise", params: { mechanism: "Narrowed." }, headers: @headers[:media], as: :json
      assert_response :not_found
      post "/api/v1/experience/lessons/#{lesson_id}/revise", params: { reason: "nothing" }, headers: @headers[:author], as: :json
      assert_response :unprocessable_content
      post "/api/v1/experience/lessons/#{lesson_id}/revise", params: { mechanism: "Narrowed to monthly exports.", reason: "narrow scope" },
                                                             headers: @headers[:author], as: :json
      assert_response :ok
      assert_equal [ 4, "candidate" ], json["data"].values_at("version", "status")

      get "/api/v1/experience/lessons/#{lesson_id}", headers: @headers[:reviewer]
      assert_response :ok
      assert_equal %w[created promoted rolled_back revised], json.dig("data", "versions").map { _1["change_kind"] }
      assert_equal 1, json.dig("data", "outcomes").size
      assert_equal 1, json.dig("data", "evaluations", 0, "lesson_version")
      assert_includes json.dig("data", "events").map { _1["event_type"] }, "outcome_recorded"

      get "/api/v1/experience/lessons", headers: @headers[:viewer]
      assert_response :ok
      listed = json["data"].find { _1["id"] == lesson_id }
      assert_equal [ 4, "candidate" ], listed.values_at("version", "status")
      assert_match(/\Asha256:[0-9a-f]{64}\z/, listed["digest"])
    end

    test "contradiction resolution is a person's decision with a note" do
      create_verified_lesson(key: "active-lesson")
      post "/api/v1/experience/lessons", params: lesson_body(key: "contrary-lesson", recommendation: { action: "avoid", subject: "Parity tests before editing shared scopes" }),
                                         headers: @headers[:author], as: :json
      assert_response :created
      contrary_id = json.dig("data", "id")
      assert_equal 1, json.dig("data", "open_contradiction_count")
      contradiction_id = ::Experience::LessonContradiction.find_by!(lesson_id: contrary_id).id
      path = "/api/v1/experience/lessons/#{contrary_id}/contradictions/#{contradiction_id}/resolve"

      post path, params: { note: "Read replicas only." }, headers: @anon, as: :json
      assert_response :unauthorized
      post path, params: { note: "Read replicas only." }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post path, params: { note: "Read replicas only." }, headers: @headers[:media], as: :json
      assert_response :not_found
      post "/api/v1/experience/lessons/#{contrary_id}/contradictions/#{SecureRandom.uuid_v7}/resolve", params: { note: "x" }, headers: @headers[:reviewer], as: :json
      assert_response :not_found
      post path, params: { note: "Read replicas only." }, headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_equal [ "contradiction.not_human" ], json.dig("errors", "problems")
      post path, params: { note: "The contrary lesson covers read replicas only." }, headers: @headers[:reviewer], as: :json
      assert_response :ok
      assert_equal [ "resolved", "not_conflicting", @reviewer.id ], json["data"].values_at("status", "resolution", "resolved_by_principal_id")

      get "/api/v1/experience/lessons/#{contrary_id}", headers: @headers[:reviewer]
      assert_equal 0, json.dig("data", "open_contradiction_count")
      assert_equal "resolved", json.dig("data", "contradictions", 0, "status")
    end
  end
end
