require "test_helper"

module Api
  # Agent skills and capability profiles through the API (ADR-0029): practice →
  # candidate → independent held-out assessment → verified → operational, and
  # the refusals around it (self-verification, AI/service assessors, reused
  # practice, synthetic data, tenant isolation).
  class AgentCapabilitiesApiTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      ai = create_ai_principal(@enterprise, handle: "software.qa.qa-engineer", grants: [ [ :company_manager, "software" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @headers = { admin: token_for(@admin), manager: token_for(@manager), assessor: token_for(@assessor), viewer: token_for(viewer),
                   ai: token_for(ai), worker: bearer(worker.plaintext), anon: { "X-CSRF-Token" => csrf_token } }
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
    end

    def skills_path(agent = @learner) = "/api/v1/agents/#{agent.handle}/skills"
    def skill_path(id, agent = @learner) = "#{skills_path(agent)}/#{id}"

    def held_out(**options)
      held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin, **options)
    end

    def open_skill!(headers: @headers[:admin], key: "impact-analysis", practice: @practice)
      post skills_path, params: { skill_key: key, practice_work_order_key: practice.work_order.key }, headers:, as: :json
    end

    def assess(skill_id, keys, headers: @headers[:assessor])
      post "#{skill_path(skill_id)}/assessments", params: { held_out_work_order_keys: keys }, headers:, as: :json
    end

    def problems = json.dig("errors", "problems")

    test "practice opens a candidate that only an independent held-out assessment verifies; people put it into operation" do
      open_skill!
      assert_response :created
      skill = json["data"]
      assert_equal [ "candidate", "practice", "unassessed" ], [ skill["status"], skill["origin"], skill.dig("proficiency", "level") ]
      assert_equal @practice.work_order.key, skill["practice_work_order_key"]
      assert_equal %w[agent_run practice_work_order], skill["evidence"].pluck("kind").sort
      assert(skill["evidence"].all? { _1["data_origin"] == "production" && _1["digest"].start_with?("sha256:") })
      assert_equal @learner.profile, @learner.reload.profile, "the staffing profile is untouched"

      get skills_path, headers: @headers[:viewer]
      assert_response :ok
      assert_equal [ skill["id"] ], json["data"].pluck("id")

      cases = [ held_out, held_out ]
      assess(skill["id"], cases.map(&:key))
      assert_response :created
      verified = json["data"]
      assert_equal "verified", verified["status"]
      assert_equal({ "level" => "demonstrated", "assessment_id" => verified.dig("assessments", 0, "id"), "held_out_cases" => 2,
                     "passed_cases" => 2, "pass_rate" => "1" }, verified["proficiency"])
      assert_equal [ "pass", "pass" ], verified.dig("assessments", 0, "cases").pluck("result")
      assert_equal "Web · Mobile · APIs", verified.dig("environment_fingerprints", 0, "domain")

      post "#{skill_path(skill['id'])}/transitions", params: { to_status: "operational" }, headers: @headers[:ai], as: :json
      assert_response :unprocessable_content
      assert_equal [ "transition.not_human" ], problems

      post "#{skill_path(skill['id'])}/transitions", params: { to_status: "operational" }, headers: @headers[:admin], as: :json
      assert_response :ok
      assert_equal "operational", json.dig("data", "status")

      get "/api/v1/agents/#{@learner.handle}/capability_profile", headers: @headers[:viewer]
      assert_response :ok
      profile = json["data"]
      assert_equal [ 3, 2, 1 ], profile["versions"].pluck("version")
      assert_equal 3, profile.dig("current_version", "version")
      assert_equal "operational", profile.dig("current_version", "snapshot", "skills", 0, "status")
      assert_equal Aeos::CanonicalJson.digest(profile.dig("current_version", "snapshot")), profile.dig("current_version", "digest")
      assert_equal [ "impact-analysis" ], profile["skills"].pluck("skill_key")

      get skill_path(skill["id"]), headers: @headers[:viewer]
      assert_response :ok
      assert_equal %w[opened assessed transitioned], json.dig("data", "events").pluck("event_type")
      assert_equal %w[capabilities.skill_opened capabilities.assessment_recorded capabilities.skill_transitioned],
                   Governance::AuditEvent.where(subject_id: skill["id"]).order(:occurred_at, :id).pluck(:action)
    end

    test "the practice requester, the opener, AI and service principals never verify; viewers cannot act" do
      open_skill!
      skill_id = json.dig("data", "id")
      keys = [ held_out.key ]

      assert_no_difference -> { Capabilities::Assessment.count } do
        { manager: "assessment.assessor_not_independent", admin: "assessment.assessor_not_independent",
          ai: "assessment.assessor_not_human", worker: "assessment.assessor_not_human" }.each do |who, code|
          assess(skill_id, keys, headers: @headers.fetch(who))
          assert_response :unprocessable_content, who
          assert_includes problems, code, who
        end
        assess(skill_id, keys, headers: @headers[:viewer])
        assert_response :forbidden
        assess(skill_id, keys, headers: @headers[:anon])
        assert_response :unauthorized
        assess(SecureRandom.uuid_v7, keys)
        assert_response :not_found
      end
      assert_equal "candidate", Capabilities::AgentSkill.find(skill_id).status
    end

    test "held-out cases must be distinct from practice, decided, in the skill's company and the agent's own production work" do
      open_skill!
      skill_id = json.dig("data", "id")
      other_agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.product-manager")
      cases = {
        @practice.work_order.key => "assessment.case_is_practice_evidence",
        "WO-9999" => "assessment.case_not_found",
        held_out_work!(agent: other_agent, company: @software, manager: @manager, reviewer: @admin).key => "assessment.case_not_agent_work",
        # The learner only reviewed another agent's work as QA: a completed run, but not the episode's author.
        held_out_work!(agent: other_agent, company: @software, manager: @manager, reviewer: @admin, qa_handle: @learner.handle).key =>
          "assessment.case_not_authored",
        held_out(outcome: :running).key => "assessment.case_not_decided",
        held_out(data_origin: "synthetic_fixture").key => "assessment.case_synthetic_fixture",
        held_out_work!(agent: @learner, company: @media, manager: create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ]),
                       reviewer: @admin).key => "assessment.case_not_found"
      }
      assert_no_difference -> { Capabilities::Assessment.count } do
        cases.each do |key, code|
          assess(skill_id, [ key ])
          assert_response :unprocessable_content, key
          assert_includes problems, code, key
        end
        assess(skill_id, [])
        assert_response :unprocessable_content
        assert_equal [ "assessment.no_cases" ], problems
      end

      assess(skill_id, [ held_out(outcome: :rejected).key, held_out(regression: true).key ])
      assert_response :created
      failed = json["data"]
      assert_equal [ "assessed", "unassessed" ], [ failed["status"], failed.dig("proficiency", "level") ]
      assessment = failed["assessments"].first
      assert_equal [ false, 2, 0, 1 ], assessment.values_at("passed", "case_count", "passed_case_count", "regression_count")
      assert_equal %w[assessment.pass_rate_below_threshold assessment.regressions_recorded], assessment["outcome_problems"]
      assert_equal [ [ "case.regression_recorded" ], [ "case.work_not_accepted" ] ], failed["known_weaknesses"].pluck("failure_codes").sort
    end

    test "only the learner's accepted practice opens a skill, never for an AI principal" do
      assert_no_difference -> { Capabilities::AgentSkill.count } do
        open_skill!(headers: @headers[:ai])
        assert_response :forbidden
        open_skill!(headers: @headers[:viewer])
        assert_response :forbidden
        open_skill!(headers: @headers[:anon])
        assert_response :unauthorized
        post skills_path(Workforce::Agent.new(handle: "no.such.agent")), params: { skill_key: "impact-analysis", practice_work_order_key: "WO-1" },
                                                                          headers: @headers[:admin], as: :json
        assert_response :not_found

        open_skill!(key: "not-a-skill")
        assert_equal [ "skill.unknown_key" ], problems
        unaccepted = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin, accept: false)
        open_skill!(practice: unaccepted)
        assert_equal [ "skill.practice_not_accepted" ], problems
        plain = held_out
        post skills_path, params: { skill_key: "impact-analysis", practice_work_order_key: plain.key }, headers: @headers[:admin], as: :json
        assert_equal [ "skill.not_practice_work" ], problems
        other = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.product-manager")
        post skills_path(other), params: { skill_key: "impact-analysis", practice_work_order_key: @practice.work_order.key }, headers: @headers[:admin], as: :json
        assert_equal [ "skill.not_learner" ], problems
        post skills_path, params: { skill_key: "impact-analysis", practice_work_order_key: "WO-9999" }, headers: @headers[:admin], as: :json
        assert_equal [ "skill.practice_not_found" ], problems
        assert_response :unprocessable_content
      end

      open_skill!(headers: @headers[:worker], key: "software.product")
      assert_response :created
      assert_equal [ "capability", "candidate" ], json["data"].values_at("skill_source", "status")
      open_skill!(key: "software.product")
      assert_response :unprocessable_content
      assert_equal [ "skill.already_held" ], problems
    end

    test "operational outcomes keep flowing; synthetic data is refused and a regression suspends the skill" do
      open_skill!
      skill_id = json.dig("data", "id")
      assess(skill_id, [ held_out.key ])
      assert_equal "verified", json.dig("data", "status")
      evidence_path = "#{skill_path(skill_id)}/evidence"

      clean = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: @learner.handle)
      post evidence_path, params: { kind: "outcome", agent_run_id: clean.author_run.id, episode_id: clean.episode.id }, headers: @headers[:worker], as: :json
      assert_response :created
      assert_equal [ "outcome", "operational", 0 ], json.dig("data", "evidence").values_at("kind", "purpose", "regression_count")
      assert_equal "verified", json.dig("data", "skill", "status")

      synthetic = completed_run!(held_out(outcome: :running), @learner, principal: @manager, data_origin: "synthetic_fixture")
      other = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.product-manager")
      foreign_run = completed_run!(held_out(outcome: :running), other, principal: @manager)
      { { kind: "outcome", agent_run_id: synthetic.id, episode_id: clean.episode.id } => "evidence.synthetic_fixture",
        { kind: "outcome", agent_run_id: foreign_run.id, episode_id: clean.episode.id } => "evidence.not_agent_run",
        { kind: "outcome", agent_run_id: clean.author_run.id, episode_id: clean.episode.id } => "evidence.already_recorded",
        { kind: "outcome", agent_run_id: SecureRandom.uuid_v7, episode_id: clean.episode.id } => "evidence.run_not_found" }.each do |body, code|
        post evidence_path, params: body, headers: @headers[:ai], as: :json
        assert_response :unprocessable_content, code
        assert_equal [ code ], problems
      end
      post evidence_path, params: { kind: "outcome" }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post evidence_path, params: { kind: "outcome" }, headers: @headers[:anon], as: :json
      assert_response :unauthorized
      post "#{skill_path(SecureRandom.uuid_v7)}/evidence", params: { kind: "outcome" }, headers: @headers[:worker], as: :json
      assert_response :not_found

      regressed = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: @learner.handle, regression: true)
      post evidence_path, params: { kind: "outcome", agent_run_id: regressed.author_run.id, episode_id: regressed.episode.id }, headers: @headers[:worker], as: :json
      assert_response :created
      assert_equal [ "regression", 1 ], json.dig("data", "evidence").values_at("kind", "regression_count")
      assert_equal "suspended", json.dig("data", "skill", "status")
      assert_equal "suspended", Capabilities::Profile.latest(@learner).snapshot.dig("skills", 0, "status")
    end

    test "verified lessons become skill knowledge; unverified lessons do not" do
      open_skill!
      skill_id = json.dig("data", "id")
      lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @manager,
        attributes: { "key" => "seal-before-change", "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Seal predictions first",
                      "mechanism" => "Sealed predictions named the invariants reviewers checked.",
                      "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [] }, "limitations" => [] }
      )
      post "#{skill_path(skill_id)}/evidence", params: { kind: "lesson_version", lesson_id: lesson.id }, headers: @headers[:manager], as: :json
      assert_response :unprocessable_content
      assert_equal [ "evidence.lesson_not_verified" ], problems

      # TEST FIXTURE: stands in for a held-out evaluation and an independent person's verification
      # (ADR-0020), whose gates have their own tests; only the resulting status and review date matter here.
      lesson.update_columns(status: "verified", review_by: 1.day.ago)
      post "#{skill_path(skill_id)}/evidence", params: { kind: "lesson_version", lesson_id: lesson.id }, headers: @headers[:manager], as: :json
      assert_response :unprocessable_content
      assert_equal [ "evidence.lesson_stale" ], problems, "a lesson past its review date is stale before the sweep records it (ADR-0031)"

      lesson.update_columns(review_by: 30.days.from_now)
      post "#{skill_path(skill_id)}/evidence", params: { kind: "lesson_version", lesson_id: lesson.id }, headers: @headers[:manager], as: :json
      assert_response :created
      assert_equal "lesson_version", json.dig("data", "evidence", "kind")
    end

    test "transitions follow the lifecycle and need a reason to suspend or revoke" do
      open_skill!
      skill_id = json.dig("data", "id")
      transitions = "#{skill_path(skill_id)}/transitions"
      { { to_status: "operational" } => "transition.not_allowed", { to_status: "verified" } => "transition.requires_assessment",
        { to_status: "revoked" } => "transition.reason_required" }.each do |body, code|
        post transitions, params: body, headers: @headers[:admin], as: :json
        assert_response :unprocessable_content
        assert_equal [ code ], problems
      end
      post transitions, params: { to_status: "revoked" }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post transitions, params: { to_status: "revoked" }, headers: @headers[:anon], as: :json
      assert_response :unauthorized
      post "#{skill_path(SecureRandom.uuid_v7)}/transitions", params: { to_status: "revoked" }, headers: @headers[:admin], as: :json
      assert_response :not_found

      post transitions, params: { to_status: "revoked", reason: "Practice reassigned" }, headers: @headers[:admin], as: :json
      assert_response :ok
      assert_equal "revoked", json.dig("data", "status")
      get skills_path, headers: @headers[:admin]
      assert_empty json["data"]
      get skills_path, params: { include_revoked: true }, headers: @headers[:admin]
      assert_equal [ "revoked" ], json["data"].pluck("status")
      get "/api/v1/agents/#{@learner.handle}/capability_profile", headers: @headers[:admin]
      assert_equal 0, json.dig("data", "current_version", "skill_count")
    end

    test "an assessment lists at most 50 held-out cases" do
      open_skill!
      skill_id = json.dig("data", "id")
      assert_no_difference -> { Capabilities::Assessment.count } do
        assess(skill_id, Array.new(51) { "WO-#{_1}" })
      end
      assert_response :unprocessable_content
      assert_equal [ "assessment.too_many_cases" ], problems
    end

    test "a concurrent open of the same skill key is a refusal with a problem code, not a database error" do
      # Simulates the race: both requests passed the live-skill check before either committed.
      original = Capabilities::SkillManager.method(:ensure_not_held!)
      Capabilities::SkillManager.singleton_class.send(:define_method, :ensure_not_held!) { |*| nil }
      begin
        open_skill!
        assert_response :created
        assert_no_difference -> { Capabilities::AgentSkill.count } do
          open_skill!
        end
      ensure
        Capabilities::SkillManager.singleton_class.send(:define_method, :ensure_not_held!, original.to_proc)
      end
      assert_response :unprocessable_content
      assert_equal "urn:aeos:problem:capability-rejected", json["type"]
      assert_equal [ "skill.already_held" ], problems
      assert_no_match(/index_agent_skills|duplicate key/, json["detail"], "no database detail is returned")
    end

    test "a profile version about a skill of a company the caller cannot see withholds its reason, also after the skill is revoked" do
      media_unit = Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "media.visual")
      position = Workforce::Position.create!(enterprise: @enterprise, org_unit: media_unit, role: Workforce::Role.where(enterprise: @enterprise).first,
                                             key: "media.visual.secondment", title: "Secondment")
      Workforce::PositionAssignment.create!(enterprise: @enterprise, position:, agent: @learner, primary: false, started_at: 1.day.ago)
      media_manager = create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ])
      practice = accepted_practice!(learner: @learner, company: @media, manager: media_manager, reviewer: @admin)
      media_skill = Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "requirements-analysis", work_order: practice.work_order, principal: @admin)
      Capabilities::SkillManager.transition!(skill: media_skill, to_status: "revoked", principal: @admin, reason: "Secondment ended")
      open_skill!
      assert_response :created

      get "/api/v1/agents/#{@learner.handle}/capability_profile", headers: @headers[:viewer]
      assert_response :ok
      versions = json.dig("data", "versions").index_by { _1["version"] }
      assert_equal [ true, nil ], versions[1].values_at("snapshot_withheld", "reason"), "opened in media"
      assert_equal [ false, nil, 0 ], versions[2].values_at("snapshot_withheld", "reason", "skill_count"),
                   "revoked: the snapshot no longer names media, the reason still would"
      assert_equal [ false, "impact-analysis: opened → candidate" ], versions[3].values_at("snapshot_withheld", "reason")
      assert_equal versions[3], json.dig("data", "current_version")

      get "/api/v1/agents/#{@learner.handle}/capability_profile", headers: @headers[:admin]
      assert(json.dig("data", "versions").all? { _1["reason"].present? }, "an enterprise admin sees every reason")
    end

    test "other tenants and invisible agents get 404; unauthenticated callers 401" do
      open_skill!
      skill_id = json.dig("data", "id")
      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      outsider = token_for(create_human(other, email: "other-admin@example.test", grants: [ [ :enterprise_admin, nil ] ]))
      media_only = token_for(create_human(@enterprise, email: "media@example.test", grants: [ [ :company_manager, "media" ] ]))

      [ outsider, media_only ].each do |headers|
        get(skill_path(skill_id), headers:)
        assert_response :not_found
        get(skills_path, headers:)
        assert_response :not_found
        get("/api/v1/agents/#{@learner.handle}/capability_profile", headers:)
        assert_response :not_found
      end
      get skill_path(skill_id)
      assert_response :unauthorized
      get skills_path
      assert_response :unauthorized
      get "/api/v1/agents/#{@learner.handle}/capability_profile"
      assert_response :unauthorized
    end
  end
end
