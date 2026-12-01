require "test_helper"

module Api
  # Cross-technology capability transfer (ADR-0034): the compatibility dry run,
  # refusal of incompatible recipients, the withheld context and stricter
  # acceptance of cross-technology transfers, and negative-transfer monitoring
  # after recognition.
  class CapabilityCompatibilityApiTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

    PYTHON = [ { "name" => "python", "version" => "3.12.1" } ].freeze
    RUBY = [ { "name" => "ruby", "version" => "3.4.13" } ].freeze

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
      @media_manager = create_human(@enterprise, email: "media-mgr@example.test", grants: [ [ :company_manager, "media" ] ])
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ], [ :viewer, "media" ] ])
      ai = create_ai_principal(@enterprise, handle: "media.company-ceo", grants: [ [ :company_manager, "media" ], [ :company_manager, "software" ] ])
      @headers = { admin: token_for(@admin), assessor: token_for(@assessor), media: token_for(@media_manager), viewer: token_for(viewer),
                   ai: token_for(ai), anon: { "X-CSRF-Token" => csrf_token } }
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @illustrator = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator")
      @media_ceo = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.company-ceo")
    end

    def problems = json.dig("errors", "problems")

    # A verified practice skill of the learner in software (ruby runs), with the
    # given lessons recorded as knowledge evidence.
    def verified_skill!(lessons: [])
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      skill = Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
      lessons.each { Capabilities::SkillManager.record_evidence!(skill:, principal: @manager, kind: "lesson_version", lesson_id: _1.id) }
      case_order = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      Capabilities::SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ case_order.key ])
      skill.reload
    end

    # An enterprise-wide verified lesson (applies in every company).
    def verified_lesson!(key, technologies: [])
      lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company: nil, principal: @admin,
        attributes: { "key" => key, "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Lesson #{key}",
                      "mechanism" => "Rounding each line item drifted totals by a cent.",
                      "applicability" => { "technologies" => technologies.map { { "name" => _1, "range" => nil } }, "conditions" => [],
                                           "not_applicable_when" => [] }, "limitations" => [] }
      )
      # TEST FIXTURE: stands in for the held-out evaluation and independent verification (ADR-0020).
      lesson.update_columns(status: "verified", review_by: 30.days.from_now)
      lesson
    end

    def export!(skill)
      post "/api/v1/capability_packages", params: { skill_id: skill.id, scope: "enterprise" }, headers: @headers[:assessor], as: :json
      assert_response :created
      json["data"]
    end

    # Production work authored by `agent` in media. The QA run is by an agent that
    # receives nothing here, so each recipient's runs are its own authored work.
    def media_work!(agent, runtimes: RUBY, tools: nil, outcome: :accepted)
      held_out_work!(agent:, company: @media, manager: @media_manager, reviewer: @admin, qa_handle: "software.qa.qa-engineer", runtimes:, tools:, outcome:)
    end

    def dry_run!(body, headers: @headers[:admin])
      post "/api/v1/capability_packages/compatibility", params: body, headers:, as: :json
    end

    def import!(body, headers: @headers[:admin])
      post "/api/v1/capability_packages/import", params: body, headers:, as: :json
    end

    def assess!(handle, skill_id, keys, headers: @headers[:media])
      post "/api/v1/agents/#{handle}/skills/#{skill_id}/assessments", params: { held_out_work_order_keys: keys }, headers:, as: :json
    end

    def written_counts
      [ Capabilities::Transfer.count, Capabilities::AgentSkill.count, Capabilities::Package.count, Governance::OutboxEvent.count,
        Capabilities::SkillEvent.count ]
    end

    test "the dry run shows each recipient's compatibility before import and records nothing" do
      package = export!(verified_skill!)
      media_work!(@illustrator)                    # ruby, like the package: same technology
      media_work!(@media_ceo, runtimes: PYTHON)    # python only: cross technology
      before = written_counts

      dry_run!({ package_record_id: package["id"], recipient: { company_key: "media" } })
      assert_response :ok
      assert_equal before, written_counts, "a dry run writes nothing"
      data = json["data"]
      assert_equal [ package["digest"], "same_enterprise", "media" ], [ data.dig("package", "digest"), data.dig("package", "source_kind"), data.dig("recipient_company", "key") ]
      by_handle = data["evaluations"].index_by { _1.dig("recipient_agent", "handle") }
      assert_equal %w[same_technology import_as_candidate], by_handle[@illustrator.handle].then { [ _1.dig("compatibility", "class"), _1["outcome"] ] }
      ceo = by_handle[@media_ceo.handle]
      assert_equal %w[cross_technology import_as_cross_technology_candidate], [ ceo.dig("compatibility", "class"), ceo["outcome"] ]
      assert_equal [ [ "ruby" ], [ "python" ] ], ceo["compatibility"].values_at("package_technologies", "recipient_technologies")
      assert_includes ceo.dig("compatibility", "reasons").map { _1["code"] }, "technology.not_used_by_recipient"
      assert_includes ceo.dig("compatibility", "withheld").map { _1["pointer"] }, "/dependencies/runtimes/0"

      import!({ package_record_id: package["id"], recipient: { company_key: "media" } })
      assert_response :created
      classes = json.dig("data", "transfers").to_h { [ _1.dig("recipient_agent", "handle"), _1["compatibility_class"] ] }
      assert_equal({ @media_ceo.handle => "cross_technology", @illustrator.handle => "same_technology" }, classes)
      assert_equal %w[cross_technology same_technology],
                   Governance::OutboxEvent.where(event_type: "capability_transfer.state_changed").map { _1.envelope.dig("data", "compatibility_class") }.sort
    end

    test "the dry run needs the import's authority; another enterprise's or an invisible package is not found" do
      package = export!(verified_skill!)
      body = { package_record_id: package["id"], recipient: { agent_handle: @illustrator.handle } }
      dry_run!(body, headers: @headers[:anon])
      assert_response :unauthorized
      dry_run!(body, headers: @headers[:viewer])
      assert_response :forbidden, "a principal without mutate rights cannot preview an import"
      dry_run!(body, headers: @headers[:ai])
      assert_response :forbidden, "an AI principal never imports, so it never previews one"
      dry_run!(body, headers: @headers[:media])
      assert_response :not_found, "a package from a company the caller cannot see is not found"
      dual = token_for(create_human(@enterprise, email: "dual@example.test", grants: [ [ :viewer, "software" ], [ :company_manager, "media" ] ]))
      dry_run!(body, headers: dual)
      assert_response :forbidden, "across companies the source company's authority is needed too"
      dry_run!(body.merge(package_record_id: SecureRandom.uuid_v7))
      assert_response :not_found
      dry_run!({ package: { "schema" => "aeos.capability-package/v1" }, recipient: { agent_handle: @illustrator.handle } })
      assert_response :unprocessable_content
      assert_equal [ "package.schema_invalid" ], problems

      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      outsider = create_human(other, email: "outsider@example.test", grants: [ [ :enterprise_admin, nil ] ])
      dry_run!(body, headers: token_for(outsider))
      assert_response :not_found, "a package of another enterprise is not found"
    end

    test "an incompatible recipient is refused with nothing recorded; in a company import it is skipped" do
      package = export!(verified_skill!)
      media_work!(@illustrator, tools: [ "web_search" ]) # none of the package's tools
      media_work!(@media_ceo)
      before = written_counts

      import!({ package_record_id: package["id"], recipient: { agent_handle: @illustrator.handle } })
      assert_response :unprocessable_content
      assert_equal [ "compatibility.incompatible" ], problems
      assert_equal [ "tools.none_available" ], json.dig("errors", "compatibility_reasons")
      assert_equal before, written_counts

      dry_run!({ package_record_id: package["id"], recipient: { agent_handle: @illustrator.handle } })
      assert_response :ok
      assert_equal %w[incompatible refused incompatible],
                   json.dig("data", "evaluations", 0).then { [ _1.dig("compatibility", "class"), _1["outcome"], _1["skip_reason"] ] }

      import!({ package_record_id: package["id"], recipient: { company_key: "media" } })
      assert_response :created
      assert_equal [ @media_ceo.handle ], json.dig("data", "transfers").map { _1.dig("recipient_agent", "handle") }
      assert_equal [ { "agent_handle" => @illustrator.handle, "reason" => "incompatible", "compatibility_reasons" => [ "tools.none_available" ] } ],
                   json.dig("data", "skipped")
    end

    test "a cross-technology candidate receives no source-technology content and needs 5 cases on its own technology at 9/10" do
      general = verified_lesson!("round-at-the-end")
      rails_only = verified_lesson!("rails-callbacks", technologies: [ "rails" ])
      package = export!(verified_skill!(lessons: [ general, rails_only ]))
      media_work!(@illustrator, runtimes: PYTHON)
      media_work!(@media_ceo, runtimes: PYTHON)
      import!({ package_record_id: package["id"], recipient: { company_key: "media" } })
      assert_response :created
      transfers = json.dig("data", "transfers").index_by { _1.dig("recipient_agent", "handle") }
      assert_equal %w[cross_technology cross_technology], transfers.values.map { _1["compatibility_class"] }

      get "/api/v1/capability_transfers/#{transfers[@illustrator.handle]['id']}", headers: @headers[:media]
      assert_response :ok
      detail = json["data"]
      assert_equal [ "round-at-the-end" ], detail["lessons"].pluck("lesson_key"), "the rails-only lesson is withheld; the general principle is kept"
      context = detail["recipient_context"]
      assert_equal [ "/required_standards/standards_lock_digests", "/dependencies/runtimes/0", "/lessons/1" ], context["withheld"].pluck("pointer")
      assert_empty context.dig("required_standards", "standards_lock_digests")
      assert_empty context.dig("dependencies", "runtimes")
      assert_equal 2, package.dig("document", "lessons").size, "the stored package itself is unchanged"
      skill_event = Capabilities::SkillEvent.find_by!(agent_skill_id: detail["recipient_skill_id"], event_type: "transfer_imported")
      assert_equal "cross_technology", skill_event.data["compatibility_class"]

      skill_id = transfers[@illustrator.handle]["recipient_skill_id"]
      python_cases = Array.new(4) { media_work!(@illustrator, runtimes: PYTHON).key }
      assess!(@illustrator.handle, skill_id, python_cases.first(1))
      assert_response :unprocessable_content
      assert_equal [ "assessment.cross_technology_too_few_cases" ], problems

      # Bypass attempt: the fifth case is work in the package's own technology.
      ruby_case = media_work!(@illustrator, runtimes: RUBY).key
      assess!(@illustrator.handle, skill_id, python_cases + [ ruby_case ])
      assert_response :unprocessable_content
      assert_equal [ "assessment.case_technology_mismatch" ], problems
      assert_equal 0, Capabilities::Assessment.where(agent_skill_id: skill_id).count, "a refused request records nothing"

      # 4/5 would pass the standard acceptance; under the cross-technology one it is a negative transfer.
      rejected_case = media_work!(@illustrator, runtimes: PYTHON, outcome: :rejected).key
      assess!(@illustrator.handle, skill_id, python_cases + [ rejected_case ])
      assert_response :created
      assessment = json.dig("data", "assessments", 0)
      assert_equal [ false, "cross_technology", [ "assessment.pass_rate_below_threshold" ] ], assessment.values_at("passed", "acceptance_rule", "outcome_problems")
      assert_equal "revoked", json.dig("data", "status")
      get "/api/v1/capability_transfers/#{transfers[@illustrator.handle]['id']}", headers: @headers[:media]
      assert_equal [ "rejected", true ], json["data"].values_at("status", "negative_transfer")

      ceo_skill = transfers[@media_ceo.handle]["recipient_skill_id"]
      assess!(@media_ceo.handle, ceo_skill, Array.new(5) { media_work!(@media_ceo, runtimes: PYTHON).key })
      assert_response :created
      assert_equal [ "verified", "proficient" ], [ json.dig("data", "status"), json.dig("data", "proficiency", "level") ]
      assert_equal [ true, "cross_technology" ], json.dig("data", "assessments", 0).values_at("passed", "acceptance_rule")
      assert_equal "recognized", Capabilities::Transfer.find(transfers[@media_ceo.handle]["id"]).status
    end

    # ---------------------------------------------------- negative transfer

    # A same-technology transfer into the illustrator, recognized and in operation,
    # with a clean pre-transfer baseline of 3 authored episodes.
    def recognized_transfer!(lessons: [])
      package = export!(verified_skill!(lessons:))
      3.times { media_work!(@illustrator) }
      import!({ package_record_id: package["id"], recipient: { agent_handle: @illustrator.handle } })
      assert_response :created
      transfer = Capabilities::Transfer.find(json.dig("data", "transfers", 0, "id"))
      assert_equal "same_technology", transfer.compatibility_class
      skill = transfer.recipient_skill
      Capabilities::SkillManager.assess!(skill:, principal: @media_manager, held_out_work_order_keys: [ media_work!(@illustrator).key ])
      Capabilities::SkillManager.transition!(skill: skill.reload, to_status: "operational", principal: @media_manager)
      transfer.reload
    end

    def lesson_outcome!(lesson, regression:)
      run = record_lesson_evidence(enterprise: @enterprise, company: @media, principal: @media_manager, author_handle: @illustrator.handle,
                                   qa_handle: @media_ceo.handle, pins: [ lesson_pin(lesson) ], regression:)
      post "/api/v1/experience/lessons/#{lesson.id}/outcomes", params: { agent_run_id: run.author_run.id, episode_id: run.episode.id },
                                                               headers: @headers[:admin], as: :json
      assert_response :created
    end

    test "attributed lesson outcomes regressing beyond the recipient's baseline suspend the skill and recommend a quarantine to a person" do
      lesson = verified_lesson!("round-at-the-end")
      transfer = recognized_transfer!(lessons: [ lesson ])
      skill = transfer.recipient_skill

      lesson_outcome!(lesson, regression: true)
      lesson_outcome!(lesson, regression: false)
      assert_equal "operational", skill.reload.status, "one regression in two outcomes is not yet a pattern"
      assert_nil transfer.reload.negative_transfer_detected_at

      lesson_outcome!(lesson, regression: true)
      assert_equal "suspended", skill.reload.status
      assert_match(/negative transfer detected: 2\/3 attributed outcomes regressed/, skill.status_reason)
      transfer.reload
      finding = transfer.negative_transfer_finding
      assert_equal [ 3, 2, false ], finding.values_at("outcome_count", "regressed_count", "causal")
      assert_equal({ "episodes" => 3, "regressed" => 0, "known" => true, "regression_rate" => "0/3" }, finding["baseline"])
      assert transfer.quarantine_recommended?
      event = skill.events.where(event_type: "transfer_regression_detected").sole
      assert_equal [ "system", nil, "operational", "suspended" ], [ event.actor_type, event.actor_principal_id, event.from_status, event.to_status ]
      assert_equal [ "negative_transfer_detected" ],
                   Governance::OutboxEvent.where(event_type: "capability_transfer.state_changed").filter_map { _1.envelope.dig("data", "action") }
                                          .select { _1 == "negative_transfer_detected" }
      assert Governance::AuditEvent.exists?(action: "capabilities.negative_transfer_detected", subject_id: skill.id)

      get "/api/v1/capability_transfers/#{transfer.id}", headers: @headers[:media]
      assert_response :ok
      assert_equal [ true, "recognized", false ], json["data"].values_at("quarantine_recommended", "status", "quarantined")
      get "/api/v1/agents/#{@illustrator.handle}/capability_profile", headers: @headers[:media]
      summary = json.dig("data", "skills", 0, "transfer")
      assert_equal [ "same_technology", true ], summary.values_at("compatibility_class", "quarantine_recommended")

      lesson_outcome!(lesson, regression: true)
      assert_equal 1, skill.events.where(event_type: "transfer_regression_detected").count, "flagged once until a person re-verifies"

      # The system never verifies or quarantines: a person does.
      post "/api/v1/agents/#{@illustrator.handle}/skills/#{skill.id}/transitions", params: { to_status: "verified" }, headers: @headers[:media], as: :json
      assert_equal [ "transition.requires_assessment" ], problems
      post "/api/v1/capability_transfers/#{transfer.id}/quarantine", params: { reason: "Regressions after recognition" }, headers: @headers[:media], as: :json
      assert_response :ok
      assert_equal [ true, false ], json["data"].values_at("quarantined", "quarantine_recommended")
    end

    test "outcome evidence on the skill counts too; an already suspended skill keeps its status and gets the finding" do
      transfer = recognized_transfer!
      skill = transfer.recipient_skill
      evidence = lambda do |regression|
        run = record_lesson_evidence(enterprise: @enterprise, company: @media, principal: @media_manager, author_handle: @illustrator.handle,
                                     qa_handle: @media_ceo.handle, regression:)
        post "/api/v1/agents/#{@illustrator.handle}/skills/#{skill.id}/evidence",
             params: { kind: "outcome", agent_run_id: run.author_run.id, episode_id: run.episode.id }, headers: @headers[:media], as: :json
        assert_response :created
      end

      evidence.call(true)
      assert_equal "suspended", skill.reload.status, "a regression suspends an operational skill at once (ADR-0029)"
      assert_nil transfer.reload.negative_transfer_detected_at
      evidence.call(false)
      evidence.call(true)
      transfer.reload
      assert transfer.negative_transfer_detected_at
      assert_equal [ [ true, [ "capability_evidence" ] ], [ false, [ "capability_evidence" ] ], [ true, [ "capability_evidence" ] ] ],
                   transfer.negative_transfer_finding["outcomes"].map { _1.values_at("regressed", "sources") }
      event = skill.events.where(event_type: "transfer_regression_detected").sole
      assert_equal %w[suspended suspended], [ event.from_status, event.to_status ]
      assert transfer.quarantine_recommended?

      # A person re-verifies on new held-out work: the recommendation lapses and a new window starts.
      Capabilities::SkillManager.assess!(skill: skill.reload, principal: @media_manager, held_out_work_order_keys: [ media_work!(@illustrator).key ])
      assert_equal "verified", skill.reload.status
      refute transfer.reload.quarantine_recommended?
    end
  end
end
