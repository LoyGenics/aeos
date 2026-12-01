require "test_helper"
require "rake"

module Api
  # Data rights of experience (ADR-0040): lesson retrieval honours the requesting
  # Work Order's classification and the source episodes' retention; expired episodes
  # never feed briefs or exports; production episodes need a person's reuse consent
  # before they feed an export; the retention sweep records expiry idempotently.
  class EpisodeDataRightsApiTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

    LESSON_ATTRIBUTES = {
      "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Round once at the end",
      "mechanism" => "Rounding each line item drifted totals by a cent.",
      "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [] }, "limitations" => []
    }.freeze

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
      @media_manager = create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ])
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @worker = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow-worker")
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @worker, role: "company_manager", company: @software)
      other = Organizations::Enterprise.create!(key: "other-ent", name: "Other Enterprise")
      outsider = create_human(other, email: "outsider@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @headers = { manager: token_for(@manager), admin: token_for(@admin), assessor: token_for(@assessor), media: token_for(@media_manager),
                   viewer: token_for(viewer), worker: token_for(@worker), outsider: token_for(outsider), anon: { "X-CSRF-Token" => csrf_token } }
    end

    def episode!(classification: "internal", retain_until: "2029-11-22", work_order: nil)
      record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, work_order:,
                             episode_changes: { "access" => { "classification" => classification, "visibility" => "company", "shareable_across_companies" => false },
                                                "retention" => { "policy" => "experience-default-3y", "retain_until" => retain_until, "legal_hold" => false } }).episode
    end

    # TEST FIXTURE: stands in for the held-out evaluation and independent verification (ADR-0020).
    def verified_lesson!(key, episodes)
      lesson = Experience::LessonManager.create!(enterprise: @enterprise, company: @software, principal: @manager,
                                                 attributes: LESSON_ATTRIBUTES.merge("key" => key, "source_episode_ids" => episodes.map(&:id)))
      lesson.update_columns(status: "verified", review_by: 60.days.from_now)
      lesson
    end

    def work_order!(classification)
      WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                        attributes: { title: "Needs lessons", data_classification: classification }, actor: actor_for(@manager)).first
    end

    def lesson_keys(for_work_order: nil, headers: @headers[:worker])
      get("/api/v1/experience/lessons", params: for_work_order ? { for_work_order: } : {}, headers:)
      json["data"]&.pluck("key")&.sort
    end

    test "lesson retrieval for a Work Order leaves out lessons classified above it or relying only on expired evidence" do
      internal = verified_lesson!("internal-lesson", [ episode! ])
      confidential = verified_lesson!("confidential-lesson", [ episode!, episode!(classification: "confidential") ])
      expired = travel_to(Time.utc(2026, 11, 25)) { verified_lesson!("expired-lesson", [ episode!(retain_until: "2026-11-30") ]) }
      partly = travel_to(Time.utc(2026, 11, 25)) { verified_lesson!("partly-expired-lesson", [ episode!(retain_until: "2026-11-30"), episode! ]) }

      travel_to(Time.utc(2026, 12, 2)) do
        assert_equal %w[confidential-lesson expired-lesson internal-lesson partly-expired-lesson], lesson_keys
        served = json["data"].index_by { _1["key"] }
        assert_equal [ "confidential", "2029-11-22", false ], served[confidential.key].values_at("source_classification", "evidence_retain_until", "evidence_expired")
        assert_equal [ "internal", "2026-11-30", true ], served[expired.key].values_at("source_classification", "evidence_retain_until", "evidence_expired")
        assert_equal false, served[partly.key]["evidence_expired"], "a lesson with any unexpired source keeps its evidence"

        assert_equal %w[internal-lesson partly-expired-lesson], lesson_keys(for_work_order: work_order!("internal").key)
        assert_equal %w[confidential-lesson internal-lesson partly-expired-lesson], lesson_keys(for_work_order: work_order!("confidential").key)
        assert_equal %w[confidential-lesson internal-lesson partly-expired-lesson], lesson_keys(for_work_order: work_order!("restricted").key)

        lesson_keys(for_work_order: "WO-9999")
        assert_response :not_found
        media_order, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @media, requester_principal: @media_manager,
                                                         attributes: { title: "Media work" }, actor: actor_for(@media_manager))
        lesson_keys(for_work_order: media_order.key)
        assert_response :not_found, "a Work Order the worker cannot see is not found"
        lesson_keys(for_work_order: internal.key, headers: @headers[:outsider])
        assert_response :not_found

        get "/api/v1/experience/lessons/#{expired.id}", headers: @headers[:manager]
        assert_response :ok
        assert_equal true, json.dig("data", "evidence_expired"), "expired lessons stay visible to people (history is kept)"
      end
    end

    test "an episode takes at least its Work Order's classification, and expired episodes are never distilled" do
      confidential_order = work_order!("confidential")
      error = assert_raises(Experience::EpisodeRecorder::Error) { episode!(work_order: confidential_order) }
      assert_match(/below its Work Order's data classification "confidential"/, error.message)
      assert_equal "confidential", episode!(classification: "confidential", work_order: work_order!("confidential")).classification

      old = travel_to(Time.utc(2026, 11, 25)) { episode!(retain_until: "2026-11-30") }
      travel_to(Time.utc(2026, 12, 2)) do
        post "/api/v1/experience/lessons", params: { company_key: "software", source_episode_ids: [ old.id ], key: "from-old-evidence",
                                                     distillation_level: "L1", evidence_level: "hypothesis", title: "Old", mechanism: "Old evidence." },
                                           headers: @headers[:manager], as: :json
        assert_response :unprocessable_content
        assert_match(/past their retention date/, json["detail"])
      end
    end

    test "a person records reuse consent for an episode; agents and services never do" do
      episode = episode!
      path = "/api/v1/experience/episodes/#{episode.id}/reuse_consent"
      basis = "Customer contract 2026-17 grants reuse of delivery records for internal capability packages."

      post path, params: { granted: true, basis: }, headers: @headers[:anon], as: :json
      assert_response :unauthorized
      post path, params: { granted: true, basis: }, headers: @headers[:worker], as: :json
      assert_response :forbidden
      post path, params: { granted: true, basis: }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post path, params: { granted: true, basis: }, headers: @headers[:media], as: :json
      assert_response :not_found
      post path, params: { granted: true, basis: }, headers: @headers[:outsider], as: :json
      assert_response :not_found
      post path, params: { granted: true, basis: "too short" }, headers: @headers[:manager], as: :json
      assert_response :unprocessable_content
      post path, params: { granted: "yes", basis: }, headers: @headers[:manager], as: :json
      assert_response :unprocessable_content

      post path, params: { granted: true, basis: }, headers: @headers[:manager], as: :json
      assert_response :ok
      rights = json.dig("data", "data_rights")
      assert_equal [ true, true, basis, @manager.id, false ], rights.values_at("reuse_consent", "reuse_consent_required", "consent_basis", "consent_decided_by_principal_id", "retention_expired")

      post path, params: { granted: false, basis: "Customer withdrew consent on 2026-12-01." }, headers: @headers[:admin], as: :json
      assert_response :ok
      assert_equal false, json.dig("data", "data_rights", "reuse_consent")
      audits = Governance::AuditEvent.where(action: "experience.episode_reuse_consent_recorded", subject_id: episode.id).order(:occurred_at, :created_at)
      assert_equal [ [ true, false ], [ false, true ] ], audits.map { _1.data.values_at("granted", "previous") }

      get "/api/v1/experience/episodes", headers: @headers[:manager]
      assert_equal false, json["data"].find { _1["id"] == episode.id }.dig("data_rights", "reuse_consent")
    end

    test "a capability package carries a lesson only with reuse consent for its production episodes and before their retention date" do
      practice = accepted_practice!(learner: learner, company: @software, manager: @manager, reviewer: @admin)
      skill = Capabilities::SkillManager.open_from_practice!(agent: learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
      case_order = held_out_work!(agent: learner, company: @software, manager: @manager, reviewer: @admin)
      Capabilities::SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ case_order.key ])
      source = episode!(retain_until: "2026-12-20")
      lesson = verified_lesson!("round-at-the-end", [ source ])
      Capabilities::SkillManager.record_evidence!(skill: skill.reload, principal: @manager, kind: "lesson_version", lesson_id: lesson.id)

      export = lambda do
        post "/api/v1/capability_packages", params: { skill_id: skill.id, scope: "enterprise" }, headers: @headers[:assessor], as: :json
        assert_response :created
        json.dig("data", "document", "lessons").pluck("lesson_key")
      end
      last_withheld = -> { Governance::AuditEvent.where(action: "capabilities.package_exported").order(:created_at).last.data["withheld_lessons"] }

      assert_empty export.call, "no reuse consent: the lesson stays home"
      assert_equal [ { "lesson_key" => "round-at-the-end", "version" => 1, "reason" => "source_reuse_consent_missing" } ], last_withheld.call

      Experience::EpisodeRightsRecorder.decide_consent!(episode: source, granted: true, principal: @manager, actor: actor_for(@manager),
                                                        basis: "Internal sandbox repository owned by the enterprise.")
      assert_equal [ "round-at-the-end" ], export.call
      assert_empty last_withheld.call

      travel_to(Time.utc(2026, 12, 21)) do
        assert_empty export.call, "consent never extends reuse past the retention date"
        assert_equal "evidence_retention_expired", last_withheld.call.sole["reason"]
      end
    end

    test "the retention sweep records expiry once, retires lesson briefs and keeps every record" do
      fresh = verified_lesson!("fresh-lesson", [ episode! ])
      expiring = episode!(retain_until: "2026-12-10")
      lesson = verified_lesson!("expiring-lesson", [ expiring ])
      result = Academy::BriefBuilder.build!(company: @software, principal: @manager, actor: actor_for(@manager))
      assert_equal 2, result.topics.count { _1[:topic_key].start_with?("lesson:") }

      travel_to(Time.utc(2026, 12, 12)) do
        # Evaluation at read: excluded before the sweep ran.
        rebuilt = Academy::BriefBuilder.build!(company: @software, principal: @manager, actor: actor_for(@manager))
        assert_equal "retired", rebuilt.topics.find { _1[:topic_key] == "lesson:#{lesson.key}" }[:outcome]
        Academy::Brief.where(topic_key: "lesson:#{lesson.key}").update_all(retired_at: nil, retired_reason: nil) # TEST FIXTURE: a brief built before expiry

        first = Experience::RetentionSweeper.call(enterprise: @enterprise, actor: system_actor)
        assert_equal [ 1, 1 ], [ first.episodes_marked_expired, first.lesson_briefs_retired ]
        assert_equal "source_retired", Academy::Brief.find_by!(topic_key: "lesson:#{lesson.key}").retired_reason
        assert Academy::Brief.current.exists?(topic_key: "lesson:#{fresh.key}")
        second = Experience::RetentionSweeper.call(enterprise: @enterprise, actor: system_actor)
        assert_equal [ 0, 0 ], [ second.episodes_marked_expired, second.lesson_briefs_retired ], "the sweep is idempotent"
        assert_equal 1, Governance::AuditEvent.where(action: "experience.episode_retention_expired", subject_id: expiring.id).count

        get "/api/v1/experience/episodes", headers: @headers[:manager]
        rights = json["data"].find { _1["id"] == expiring.id }["data_rights"]
        assert_equal [ "2026-12-10", true ], rights.values_at("retain_until", "retention_expired")
        assert rights["retention_expiry_recorded_at"].present?
        assert Experience::Episode.exists?(expiring.id), "expired episodes are kept"
        assert_equal "verified", lesson.reload.status

        Rails.application.load_tasks if Rake::Task.tasks.none? { _1.name == "aeos:experience:mark_expired_episodes" }
        ENV["AEOS_ENTERPRISE"] = @enterprise.key
        assert_output(/Episodes marked expired: 0; lesson briefs retired: 0/) { Rake::Task["aeos:experience:mark_expired_episodes"].execute }
      ensure
        ENV.delete("AEOS_ENTERPRISE")
      end
    end

    def learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
  end
end
