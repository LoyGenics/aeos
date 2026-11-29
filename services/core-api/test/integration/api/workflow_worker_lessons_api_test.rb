require "test_helper"

module Api
  # The workflow worker's requests against the real lesson endpoints (ADR-0019
  # integration amendment, ADR-0020). The bodies come from
  # packages/contracts/test-vectors/workflow-worker-lesson-requests.json, which
  # services/workflow-worker/test/coreApiVectors.test.ts generates from the
  # worker's own builders; every request and response here is validated
  # against the OpenAPI contract, and the lesson gates run on recorded facts.
  class WorkflowWorkerLessonsApiTest < ActionDispatch::IntegrationTest
    include LessonEvidenceHelpers

    VECTORS = JSON.parse(Rails.configuration.x.aeos.contracts_path.join("test-vectors/workflow-worker-lesson-requests.json").read(encoding: "UTF-8"))

    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @evaluator = create_human(@enterprise, email: "evaluator@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      @headers = %i[evaluator reviewer worker].to_h do |name|
        [ name, bearer(Identity::ApiToken.issue!(principal: instance_variable_get("@#{name}"), name: name.to_s).last) ]
      end

      import_registry_snapshot(@enterprise)
      @source = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker)
      @held_out = Array.new(2) do
        record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, author_handle: "software.product.product-manager")
      end
    end

    # The worker's body for the first candidate of a vector episode, sourced from a recorded episode.
    def worker_body(episode_kind, source)
      placeholder = VECTORS.dig("placeholders", "source_episode_record_id")
      body = VECTORS.dig("candidate_lessons", episode_kind).first.deep_dup
      body["source_episode_ids"] = body["source_episode_ids"].map { _1 == placeholder ? source.episode.id : _1 }
      body
    end

    def worker_outcome_body(recorded)
      ids = { VECTORS.dig("placeholders", "agent_run_id") => recorded.author_run.id, VECTORS.dig("placeholders", "source_episode_record_id") => recorded.episode.id }
      VECTORS["lesson_outcome"].transform_values { ids.fetch(_1) }
    end

    # harness.experience_refs entry the worker writes for a served lesson.
    def worker_pin(served)
      ref = VECTORS["experience_ref"]
      { "kind" => ref["kind"], "disclosure_level" => ref["disclosure_level"] }.merge(served.slice(*ref["served_fields"]))
    end

    # What the worker pinned before the amendment: a digest it computed itself.
    def legacy_client_pin(served)
      worker_pin(served).merge("digest" => Aeos::CanonicalJson.digest(served.slice(*VECTORS.dig("legacy_client_digest", "fields"))))
    end

    def served_lesson(id)
      get "/api/v1/experience/lessons", headers: @headers[:worker]
      assert_response :ok
      json["data"].find { _1["id"] == id }
    end

    test "the worker's candidate bodies are accepted as LessonCreateRequest and served with a verifiable digest" do
      body = worker_body("accepted_episode", @source)
      assert_equal [ 1, "L1", "production" ], body.values_at("version", "distillation_level", "data_origin")
      assert_not body.key?("evaluation_evidence")

      post "/api/v1/experience/lessons", params: body, headers: @headers[:worker], as: :json
      assert_response :created
      lesson = json["data"]
      assert_equal [ "candidate", 1, "production", @source.episode.id ], lesson.values_at("status", "version", "data_origin", "source_episode_id")
      assert_equal body["recommendation"], lesson["recommendation"], "the hypothesis-level recommendation is kept as data"
      assert_match Aeos::LessonGates::DIGEST_FORMAT, lesson["digest"]
      assert_nil lesson["evaluation"]

      # The served digest is the canonical digest of the version document the worker supplies to models.
      get "/api/v1/experience/lessons/#{lesson['id']}", headers: @headers[:worker]
      assert_response :ok
      document = json.dig("data", "versions", 0, "document")
      assert_equal lesson["digest"], Aeos::CanonicalJson.digest(document)
      assert_equal [ lesson["id"], 1 ], document.values_at("lesson_id", "version")

      # Idempotency is by key: a retried create is refused, so the worker reuses the served lesson.
      post "/api/v1/experience/lessons", params: body, headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_match(/already exists/, json["detail"])

      # Unsuccessful runs: the abandoned episode's candidate (no recommendation) is accepted too.
      abandoned = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, outcome_status: "abandoned")
      failure_body = worker_body("abandoned_episode", abandoned)
      assert_not failure_body.key?("recommendation")
      post "/api/v1/experience/lessons", params: failure_body, headers: @headers[:worker], as: :json
      assert_response :created
      assert_equal [ "candidate", nil, abandoned.episode.id ], json["data"].values_at("status", "recommendation", "source_episode_id")
      assert_equal "abandoned", json.dig("data", "applicability", "source", "outcome")

      # What the worker must never send.
      other = worker_body("accepted_episode", @source).merge("key" => "worker-research-origin", "data_origin" => "research")
      post "/api/v1/experience/lessons", params: other, headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_match(/data_origin must match the source episodes/, json["detail"])
      claimed = worker_body("accepted_episode", @source).merge("key" => "worker-claimed-evidence", "evaluation_evidence" => { "held_out_cases" => 3 })
      post "/api/v1/experience/lessons", params: claimed, headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
    end

    test "a run that pinned the served version and digest records an outcome; a client-side digest is refused with outcome.pin_mismatch" do
      post "/api/v1/experience/lessons", params: worker_body("accepted_episode", @source), headers: @headers[:worker], as: :json
      assert_response :created
      lesson_id = json.dig("data", "id")

      # People evaluate and verify (the worker never does); the worker's recommendation makes verification possible without a revision.
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "evaluated", held_out_episode_ids: @held_out.map { _1.episode.id } },
                                                                 headers: @headers[:evaluator], as: :json
      assert_response :ok
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "verified" }, headers: @headers[:worker], as: :json
      assert_response :unprocessable_content, "a service never verifies a lesson"
      post "/api/v1/experience/lessons/#{lesson_id}/transition", params: { to_status: "verified" }, headers: @headers[:reviewer], as: :json
      assert_response :ok

      served = served_lesson(lesson_id)
      assert_equal "verified", served["status"]
      applied = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, pins: [ worker_pin(served) ])

      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: worker_outcome_body(applied), headers: @headers[:worker], as: :json
      assert_response :created
      assert_equal [ served["version"], applied.author_run.id, applied.episode.id, false, "none" ],
                   json.dig("data", "outcome").values_at("pinned_version", "agent_run_id", "episode_id", "regressed", "action")
      assert_equal false, json.dig("data", "decision", "flagged")
      # Monitored and still not carried by the registry: the worker keeps supplying it as experience.
      assert_equal [ "monitored", nil ], json.dig("data", "lesson").values_at("status", "registry_ref")

      # An activity retry posts the same outcome again: refused as a duplicate, nothing recorded twice.
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: worker_outcome_body(applied), headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_equal [ "outcome.duplicate" ], json.dig("errors", "problems")
      assert_equal 1, Experience::LessonOutcome.where(lesson_id:).count

      # The pre-amendment worker's client-side digest names content the lesson never had.
      legacy = legacy_client_pin(served)
      assert_not_equal served["digest"], legacy["digest"]
      stale = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @worker, pins: [ legacy ])
      post "/api/v1/experience/lessons/#{lesson_id}/outcomes", params: worker_outcome_body(stale), headers: @headers[:worker], as: :json
      assert_response :unprocessable_content
      assert_equal [ "outcome.pin_mismatch" ], json.dig("errors", "problems")
      assert_equal 1, Experience::LessonOutcome.where(lesson_id:).count
    end
  end
end
