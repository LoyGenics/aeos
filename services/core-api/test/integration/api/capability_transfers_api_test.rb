require "test_helper"
require "rake"

module Api
  # Capability packages and transfers (ADR-0029): export from a verified skill,
  # import as a candidate, recipient-side assessment, negative transfer,
  # regression → quarantine → rollback, and the refusals around them.
  class CapabilityTransfersApiTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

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
      ai = create_ai_principal(@enterprise, handle: "software.qa.qa-engineer", grants: [ [ :company_manager, "software" ] ])
      @headers = { admin: token_for(@admin), manager: token_for(@manager), assessor: token_for(@assessor), media: token_for(@media_manager),
                   viewer: token_for(viewer), ai: token_for(ai), anon: { "X-CSRF-Token" => csrf_token } }
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @recipient = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator")
    end

    # A verified practice skill of the learner (opened by the admin, assessed
    # by the independent assessor), with optional acceptance-criteria text on
    # its held-out case.
    def verified_skill!(criterion: "Totals are rounded to the nearest cent.")
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      skill = Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
      case_order = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      case_order.update_columns(acceptance_criteria: [ { "id" => "AC-1", "statement" => criterion } ])
      Capabilities::SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ case_order.key ])
      skill.reload
    end

    test "a package carries verified lessons only while they are within their review date (ADR-0031)" do
      skill = verified_skill!
      lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @manager,
        attributes: { "key" => "round-at-the-end", "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Round once at the end",
                      "mechanism" => "Rounding each line item drifted totals by a cent.",
                      "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [] }, "limitations" => [] }
      )
      # TEST FIXTURE: stands in for the held-out evaluation and independent verification (ADR-0020).
      lesson.update_columns(status: "verified", review_by: 30.days.from_now)
      Capabilities::SkillManager.record_evidence!(skill:, principal: @manager, kind: "lesson_version", lesson_id: lesson.id)

      export!(skill)
      assert_response :created
      assert_equal [ "round-at-the-end" ], json.dig("data", "document", "lessons").pluck("lesson_key")

      lesson.update_columns(review_by: 1.day.ago)
      export!(skill)
      assert_response :created
      assert_empty json.dig("data", "document", "lessons"), "an overdue lesson is stale before the sweep and is never exported"
    end

    def export!(skill, scope: "enterprise", headers: @headers[:assessor])
      post "/api/v1/capability_packages", params: { skill_id: skill.id, scope: }, headers:, as: :json
    end

    def import!(body, headers: @headers[:admin])
      post "/api/v1/capability_packages/import", params: body, headers:, as: :json
    end

    def recipient_held_out(outcome: :accepted)
      held_out_work!(agent: @recipient, company: @media, manager: @media_manager, reviewer: @admin, outcome:)
    end

    def recipient_skill_path(skill_id) = "/api/v1/agents/#{@recipient.handle}/skills/#{skill_id}"
    def problems = json.dig("errors", "problems")

    # Re-signs a modified document with a correct digest, as a forger would.
    def resigned(document)
      document = document.except("digest")
      document.merge("digest" => Capabilities::Package.digest_of(document))
    end

    # The source half of the end-to-end path through the API: accepted Academy
    # practice → candidate → independent held-out assessment → verified.
    def verified_skill_via_api!
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      post "/api/v1/agents/#{@learner.handle}/skills", params: { skill_key: "impact-analysis", practice_work_order_key: practice.work_order.key },
                                                        headers: @headers[:admin], as: :json
      assert_response :created
      assert_equal [ "candidate", "unassessed" ], [ json.dig("data", "status"), json.dig("data", "proficiency", "level") ]
      skill_id = json.dig("data", "id")
      case_order = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      post "/api/v1/agents/#{@learner.handle}/skills/#{skill_id}/assessments", params: { held_out_work_order_keys: [ case_order.key ] },
                                                                                headers: @headers[:assessor], as: :json
      assert_response :created
      assert_equal "verified", json.dig("data", "status")
      Capabilities::AgentSkill.find(skill_id)
    end

    test "verified practice → export → import into another company → recipient assessment → recognized" do
      skill = verified_skill_via_api!
      export!(skill)
      assert_response :created
      package = json["data"]
      document = package["document"]
      assert_equal [ "exported", "enterprise", "impact-analysis" ], package.values_at("origin", "scope", "skill_key")
      assert_equal package["digest"], Capabilities::Package.digest_of(document)
      assert_equal "data_only", document["authority"]
      assert_equal [ { "id" => "AC-1", "statement" => "Totals are rounded to the nearest cent." } ], document.dig("evaluation_suite", "cases", 0, "acceptance_criteria")
      assert_equal %w[acceptance_criteria case_id], document.dig("evaluation_suite", "cases", 0).keys.sort, "no oracle or transcript is exported"
      assert_equal "software.product", document.dig("provenance", "source_department_key")
      assert_equal 1, Governance::OutboxEvent.where(event_type: "capability_package.exported").count

      get "/api/v1/capability_packages/#{package['id']}", headers: @headers[:viewer]
      assert_response :ok

      recipient_held_out # earlier production work of the recipient: its environment is compared on import
      import!({ package_record_id: package["id"], recipient: { agent_handle: @recipient.handle } })
      assert_response :created
      transfer = json.dig("data", "transfers", 0)
      # Held-out work of a transferred skill is authored and decided after the import (ADR-0029 QA2 amendment).
      recipient_run_order = recipient_held_out
      assert_equal [ "pending_assessment", "candidate", "same_enterprise" ], transfer.values_at("status", "recipient_skill_status", "source_kind")
      assert_equal "media", transfer.dig("recipient_company", "key")
      assert_equal [ "domain" ], transfer.dig("compatibility", "differences").pluck("field"), "media's domain differs from software's"
      assert_equal "unknown", transfer.dig("cost", "recipient_assessment")

      get recipient_skill_path(transfer["recipient_skill_id"]), headers: @headers[:media]
      assert_response :ok
      recipient_skill = json["data"]
      assert_equal [ "candidate", "transfer", "unassessed", 0 ],
                   [ recipient_skill["status"], recipient_skill["origin"], recipient_skill.dig("proficiency", "level"), recipient_skill["assessment_count"] ]

      # The exporter, the importer and the source's assessor share no independence with the recipient's verification.
      post "#{recipient_skill_path(transfer['recipient_skill_id'])}/assessments", params: { held_out_work_order_keys: [ recipient_run_order.key ] },
                                                                                    headers: @headers[:admin], as: :json
      assert_response :unprocessable_content
      assert_equal [ "assessment.assessor_not_independent" ], problems

      # AI and service principals with manage rights on the recipient company may record evidence, never recognize a transfer.
      media_ai = token_for(create_ai_principal(@enterprise, handle: "media.company-ceo", grants: [ [ :company_manager, "media" ] ]))
      media_worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Media worker", company_keys: [ "media" ],
                                                             token_name: "media-worker", actor: system_actor)
      [ media_ai, bearer(media_worker.plaintext) ].each do |headers|
        post "#{recipient_skill_path(transfer['recipient_skill_id'])}/assessments", params: { held_out_work_order_keys: [ recipient_run_order.key ] },
                                                                                      headers:, as: :json
        assert_response :unprocessable_content
        assert_equal [ "assessment.assessor_not_human" ], problems
      end
      assert_equal "pending_assessment", Capabilities::Transfer.find(transfer["id"]).status

      fresh_case = recipient_held_out
      post "#{recipient_skill_path(transfer['recipient_skill_id'])}/assessments", params: { held_out_work_order_keys: [ recipient_run_order.key, fresh_case.key ] },
                                                                                    headers: @headers[:media], as: :json
      assert_response :created
      assert_equal [ "verified", "demonstrated" ], [ json.dig("data", "status"), json.dig("data", "proficiency", "level") ]

      get "/api/v1/capability_transfers/#{transfer['id']}", headers: @headers[:media]
      assert_response :ok
      detail = json["data"]
      assert_equal [ "recognized", false ], detail.values_at("status", "negative_transfer")
      assert_equal 1, detail["assessments"].size
      assert_kind_of Array, detail.dig("cost", "recipient_assessment")
      assert_equal %w[imported recognized], Governance::OutboxEvent.where(event_type: "capability_transfer.state_changed")
                                                                     .order(:occurred_at, :id).map { _1.envelope.dig("data", "action") }
    end

    test "the same path with a failing recipient: the transfer is rejected, a negative transfer recorded and the candidate revoked" do
      skill = verified_skill_via_api!
      export!(skill)
      recipient_held_out # earlier production work: the recipient's technology is known on import (ADR-0034)
      import!({ package_record_id: json.dig("data", "id"), recipient: { agent_handle: @recipient.handle } })
      transfer = json.dig("data", "transfers", 0)

      post "#{recipient_skill_path(transfer['recipient_skill_id'])}/assessments", params: { held_out_work_order_keys: [ recipient_held_out(outcome: :rejected).key ] },
                                                                                    headers: @headers[:media], as: :json
      assert_response :created
      assert_equal [ "revoked", "unassessed" ], [ json.dig("data", "status"), json.dig("data", "proficiency", "level") ]
      assert_equal false, json.dig("data", "assessments", 0, "passed")

      get "/api/v1/capability_transfers/#{transfer['id']}", headers: @headers[:media]
      assert_equal [ "rejected", true, "revoked" ], json["data"].values_at("status", "negative_transfer", "recipient_skill_status")
      profile = Capabilities::Profile.latest(@recipient)
      assert_equal [ 2, 0 ], [ profile.version, profile.snapshot["skills"].size ]
      assert_equal "verified", skill.reload.status, "the source skill is unaffected"
    end

    test "regression after recognition suspends the skill; a person quarantines the package and rolls the skill back" do
      skill = verified_skill!
      export!(skill)
      package_id = json.dig("data", "id")
      recipient_held_out # earlier production work: the recipient's technology is known on import (ADR-0034)
      import!({ package_record_id: package_id, recipient: { agent_handle: @recipient.handle } })
      transfer = json.dig("data", "transfers", 0)
      recipient_skill = Capabilities::AgentSkill.find(transfer["recipient_skill_id"])
      Capabilities::SkillManager.assess!(skill: recipient_skill, principal: @media_manager, held_out_work_order_keys: [ recipient_held_out.key ])
      Capabilities::SkillManager.transition!(skill: recipient_skill.reload, to_status: "operational", principal: @media_manager)

      regressed = record_lesson_evidence(enterprise: @enterprise, company: @media, principal: @media_manager, author_handle: @recipient.handle,
                                         qa_handle: "media.company-ceo", regression: true)
      post "#{recipient_skill_path(recipient_skill.id)}/evidence", params: { kind: "outcome", agent_run_id: regressed.author_run.id, episode_id: regressed.episode.id },
                                                                    headers: @headers[:media], as: :json
      assert_response :created
      assert_equal "suspended", json.dig("data", "skill", "status")

      quarantine = "/api/v1/capability_transfers/#{transfer['id']}/quarantine"
      post quarantine, params: { reason: "Regressed on media work" }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post quarantine, params: { reason: "Regressed on media work" }, headers: @headers[:anon], as: :json
      assert_response :unauthorized
      post quarantine, params: { reason: "" }, headers: @headers[:media], as: :json
      assert_response :unprocessable_content
      assert_equal [ "transfer.reason_required" ], problems
      post quarantine, params: { reason: "Regressed on media work" }, headers: @headers[:media], as: :json
      assert_response :ok
      assert_equal [ true, "recognized" ], json["data"].values_at("quarantined", "status")
      assert json.dig("data", "regressed_at")
      post quarantine, params: { reason: "again" }, headers: @headers[:media], as: :json
      assert_equal [ "transfer.already_quarantined" ], problems

      other = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.company-ceo")
      import!({ package_record_id: package_id, recipient: { agent_handle: other.handle } })
      assert_response :unprocessable_content
      assert_equal [ "package.quarantined" ], problems

      rollback = "/api/v1/capability_transfers/#{transfer['id']}/rollback"
      post rollback, params: { reason: "Undo the transfer" }, headers: @headers[:media], as: :json
      assert_response :ok
      assert_equal [ "rolled_back", "revoked", true ], json["data"].values_at("status", "recipient_skill_status", "negative_transfer")
      post rollback, params: { reason: "again" }, headers: @headers[:media], as: :json
      assert_response :unprocessable_content
      assert_equal [ "transfer.not_rollbackable" ], problems
      post rollback, params: { reason: "x" }, headers: @headers[:viewer], as: :json
      assert_response :forbidden
      post rollback, params: { reason: "x" }, headers: @headers[:anon], as: :json
      assert_response :unauthorized
      post "/api/v1/capability_transfers/#{SecureRandom.uuid_v7}/rollback", params: { reason: "x" }, headers: @headers[:media], as: :json
      assert_response :not_found
      post "/api/v1/capability_transfers/#{SecureRandom.uuid_v7}/quarantine", params: { reason: "x" }, headers: @headers[:media], as: :json
      assert_response :not_found

      statuses = Capabilities::ProfileVersion.where(agent: @recipient).order(:version).map { _1.snapshot["skills"].map { |s| s["status"] } }
      assert_equal [ [ "candidate" ], [ "verified" ], [ "operational" ], [ "suspended" ], [] ], statuses
    end

    test "tampered, forged, secret-bearing, private and out-of-scope packages are refused" do
      skill = verified_skill!
      export!(skill)
      document = json.dig("data", "document")
      recipient = { agent_handle: @recipient.handle }

      tampered = document.deep_dup.tap { _1["scope"] = "portable" }
      { tampered => "package.digest_mismatch",
        resigned(document.deep_dup.tap { _1["scope"] = "portable" }) => "package.unknown_origin",
        document.deep_dup.tap { _1["authority"] = "instruction" } => "package.schema_invalid",
        resigned(document.deep_dup.tap { _1["evaluation_suite"]["cases"][0]["acceptance_criteria"][0]["statement"] = "Use GITHUB_TOKEN=ghp_#{'a' * 36}" }) => "package.secret_detected",
        resigned(document.deep_dup.tap { _1["evaluation_suite"]["cases"][0]["acceptance_criteria"][0]["statement"] = "Ask dana@customer.example.com" }) => "package.private_data",
        resigned(document.deep_dup.tap { _1["provenance"]["source_enterprise_id"] = SecureRandom.uuid_v7 }) => "scope.not_portable" }.each do |package, code|
        assert_no_difference [ "Capabilities::Transfer.count", "Capabilities::AgentSkill.count" ] do
          import!({ package:, recipient: })
          assert_response :unprocessable_content, code
          assert_equal [ code ], problems
        end
      end

      { "agent" => "scope.not_transferable", "company" => "scope.company_mismatch", "department" => "scope.department_mismatch" }.each do |scope, code|
        export!(skill, scope:)
        assert_response :created
        import!({ package_record_id: json.dig("data", "id"), recipient: })
        assert_response :unprocessable_content
        assert_equal [ code ], problems
      end

      export!(skill, scope: "department")
      import!({ package_record_id: json.dig("data", "id"), recipient: { org_unit_key: "software.product" } })
      assert_response :created
      assert_equal [ "software.product.product-manager" ], json.dig("data", "transfers").map { _1.dig("recipient_agent", "handle") }
      assert_equal [ { "agent_handle" => @learner.handle, "reason" => "source_agent" } ], json.dig("data", "skipped")
    end

    # A verified, in-date L1 lesson of software recorded as knowledge of the skill.
    def verified_lesson!(key, skill: nil)
      lesson = Experience::LessonManager.create!(
        enterprise: @enterprise, company: @software, principal: @manager,
        attributes: { "key" => key, "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Round once at the end (#{key})",
                      "mechanism" => "Rounding each line item drifted totals by a cent.",
                      "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [] }, "limitations" => [] }
      )
      # TEST FIXTURE: stands in for the held-out evaluation and independent verification (ADR-0020).
      lesson.update_columns(status: "verified", review_by: 30.days.from_now)
      Capabilities::SkillManager.record_evidence!(skill:, principal: @manager, kind: "lesson_version", lesson_id: lesson.id) if skill
      lesson
    end

    test "a document re-labelled as foreign is refused when this enterprise holds its package_id, lesson content or provenance" do
      skill = verified_skill!
      verified_lesson!("round-at-the-end", skill:)
      export!(skill)
      document = json.dig("data", "document")
      foreign = lambda do |changes = {}|
        relabelled = document.deep_dup.merge("scope" => "portable").merge(changes)
        relabelled["provenance"] = relabelled["provenance"].merge("source_enterprise_id" => SecureRandom.uuid_v7)
        resigned(relabelled)
      end
      unrelated_provenance = document["provenance"].merge("source_skill_id" => SecureRandom.uuid_v7, "assessment_ids" => [ SecureRandom.uuid_v7 ],
                                                          "evidence_digests" => [])
      unrelated_suite = document["evaluation_suite"].merge("cases" => [ { "case_id" => "case-1", "acceptance_criteria" => [] } ])
      unexported = verified_lesson!("seal-before-change")
      content = Capabilities::PackageBuilder.lesson_content(unexported.versions.last)
      copied_lesson = document["lessons"][0].merge("lesson_key" => unexported.key, "source_digest" => "sha256:#{'2' * 64}", "content" => content,
                                                   "content_digest" => Aeos::CanonicalJson.digest(content))

      { "package" => foreign.call,
        "lesson content" => foreign.call("package_id" => SecureRandom.uuid_v7),
        "provenance records" => foreign.call("package_id" => SecureRandom.uuid_v7, "lessons" => []) }.each do |evidence, package|
        assert_no_difference [ "Capabilities::Transfer.count", "Capabilities::Package.count" ] do
          import!({ package:, recipient: { agent_handle: @recipient.handle } })
        end
        assert_response :unprocessable_content
        assert_equal [ "package.origin_mismatch" ], problems, evidence
        assert_includes json["detail"], "holds its #{evidence}"
      end

      recorded_only = foreign.call("package_id" => SecureRandom.uuid_v7, "lessons" => [ copied_lesson ], "provenance" => unrelated_provenance,
                                   "evaluation_suite" => unrelated_suite)
      recorded_only["provenance"]["source_enterprise_id"] = SecureRandom.uuid_v7
      import!({ package: resigned(recorded_only), recipient: { agent_handle: @recipient.handle } })
      assert_equal [ "package.origin_mismatch" ], problems, "the content of a lesson recorded here (not exported) under another source digest"

      unrelated = foreign.call("package_id" => SecureRandom.uuid_v7, "lessons" => [], "provenance" => unrelated_provenance, "evaluation_suite" => unrelated_suite)
      unrelated["provenance"]["source_enterprise_id"] = SecureRandom.uuid_v7
      import!({ package: resigned(unrelated), recipient: { agent_handle: @recipient.handle } })
      assert_response :created, "nothing of this enterprise remains: an unauthenticated foreign package, still a candidate only"
      assert_equal [ "external", "candidate" ], json.dig("data", "transfers", 0).values_at("source_kind", "recipient_skill_status")
    end

    test "quarantine follows the package identity: a package sharing lesson content is blocked from recognition and import" do
      skill = verified_skill!
      verified_lesson!("round-at-the-end", skill:)
      export!(skill)
      first = json.dig("data", "id")
      export!(skill)
      second = json.dig("data", "id")
      refute_equal first, second
      ceo = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.company-ceo")
      # Earlier production work of both recipients: their technology is known on import (ADR-0034).
      recipient_held_out
      held_out_work!(agent: ceo, company: @media, manager: @media_manager, reviewer: @admin, qa_handle: @recipient.handle)

      import!({ package_record_id: first, recipient: { agent_handle: @recipient.handle } })
      quarantined = json.dig("data", "transfers", 0, "id")
      import!({ package_record_id: second, recipient: { agent_handle: ceo.handle } })
      sibling = json.dig("data", "transfers", 0)
      post "/api/v1/capability_transfers/#{quarantined}/quarantine", params: { reason: "Regressed in media" }, headers: @headers[:media], as: :json
      assert_response :ok
      refute Capabilities::Transfer.quarantined_for?(enterprise_id: @enterprise.id, company_id: @media.id, package_digest: sibling.dig("package", "digest")),
             "precondition: the second package has its own digest"

      held_out = held_out_work!(agent: ceo, company: @media, manager: @media_manager, reviewer: @admin, qa_handle: @recipient.handle)
      post "/api/v1/agents/#{ceo.handle}/skills/#{sibling['recipient_skill_id']}/assessments", params: { held_out_work_order_keys: [ held_out.key ] },
                                                                                               headers: @headers[:media], as: :json
      assert_response :unprocessable_content
      assert_equal [ "assessment.transfer_quarantined" ], problems
      assert_equal "pending_assessment", Capabilities::Transfer.find(sibling["id"]).status

      post "/api/v1/capability_transfers/#{sibling['id']}/rollback", params: { reason: "Undo" }, headers: @headers[:media], as: :json
      assert_response :ok
      import!({ package_record_id: second, recipient: { agent_handle: ceo.handle } })
      assert_response :unprocessable_content
      assert_equal [ "package.quarantined" ], problems
    end

    test "a concurrent import into the same recipient is a refusal with a problem code, not a database error" do
      export!(verified_skill!)
      package_id = json.dig("data", "id")
      import!({ package_record_id: package_id, recipient: { agent_handle: @recipient.handle } })
      assert_response :created
      # Simulates the race: the second import passed the eligibility check before the first committed.
      original = Capabilities::Transfers.method(:skip_reason)
      Capabilities::Transfers.singleton_class.send(:define_method, :skip_reason) { |*| nil }
      begin
        assert_no_difference [ "Capabilities::Transfer.count", "Capabilities::AgentSkill.count" ] do
          import!({ package_record_id: package_id, recipient: { agent_handle: @recipient.handle } })
        end
      ensure
        Capabilities::Transfers.singleton_class.send(:define_method, :skip_reason, original.to_proc)
      end
      assert_response :unprocessable_content
      assert_equal [ "import.conflict" ], problems
      assert_no_match(/index_|duplicate key/, json["detail"])
    end

    test "export needs a person with manage rights on a verified skill and refuses credentials and personal data" do
      skill = verified_skill!(criterion: "Rotate the key ghp_#{'b' * 36} afterwards")
      export!(skill)
      assert_response :unprocessable_content
      assert_equal [ "export.secret_detected" ], problems
      assert_equal 0, Capabilities::Package.count

      export!(skill, headers: @headers[:ai])
      assert_equal [ "export.not_human" ], problems
      export!(skill, headers: @headers[:viewer])
      assert_response :forbidden
      export!(skill, headers: @headers[:anon])
      assert_response :unauthorized
      export!(skill, headers: @headers[:media])
      assert_response :not_found

      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      candidate = Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "requirements-analysis", work_order: practice.work_order, principal: @admin)
      export!(candidate)
      assert_response :unprocessable_content
      assert_equal %w[export.skill_not_verified export.no_passing_assessment], problems

      private_skill = Capabilities::AgentSkill.find(skill.id)
      private_skill.latest_passed_assessment.cases.first.work_order.update_columns(
        acceptance_criteria: [ { "id" => "AC-1", "statement" => "Mail the result to dana@customer.example.com" } ]
      )
      export!(private_skill)
      assert_equal [ "export.private_data" ], problems
    end

    test "cross-company import needs authority over both companies; invisible packages are not found" do
      skill = verified_skill!
      export!(skill)
      package = json["data"]
      recipient = { agent_handle: @recipient.handle }

      import!({ package_record_id: package["id"], recipient: }, headers: @headers[:media])
      assert_response :not_found, "the media manager cannot see the software package"
      import!({ package: package["document"], recipient: }, headers: @headers[:media])
      assert_response :not_found, "nor the software company it names"

      both_visible = token_for(create_human(@enterprise, email: "dual@example.test", grants: [ [ :viewer, "software" ], [ :company_manager, "media" ] ]))
      import!({ package_record_id: package["id"], recipient: }, headers: both_visible)
      assert_response :forbidden, "seeing the source company is not authority over it"
      import!({ package_record_id: package["id"], recipient: }, headers: @headers[:manager])
      assert_response :unprocessable_content
      assert_equal [ "import.recipient_not_found" ], problems
      import!({ package_record_id: package["id"], recipient: }, headers: @headers[:ai])
      assert_response :forbidden
      import!({ package_record_id: package["id"], recipient: }, headers: @headers[:anon])
      assert_response :unauthorized
      import!({ package_record_id: package["id"], recipient: { agent_handle: @recipient.handle, org_unit_key: "media.visual" } })
      assert_equal [ "import.recipient_invalid" ], problems
      assert_equal 0, Capabilities::Transfer.count

      get "/api/v1/capability_packages/#{package['id']}", headers: @headers[:media]
      assert_response :not_found
      get "/api/v1/capability_packages/#{package['id']}"
      assert_response :unauthorized

      import!({ package_record_id: package["id"], recipient: { company_key: "media" } })
      assert_response :created
      transfer_id = json.dig("data", "transfers", 0, "id")
      get "/api/v1/capability_transfers/#{transfer_id}", headers: @headers[:manager]
      assert_response :not_found, "a software manager cannot see the media transfer"
      get "/api/v1/capability_transfers/#{transfer_id}"
      assert_response :unauthorized

      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      outsider = token_for(create_human(other, email: "other-admin@example.test", grants: [ [ :enterprise_admin, nil ] ]))
      get("/api/v1/capability_transfers/#{transfer_id}", headers: outsider)
      assert_response :not_found
      get("/api/v1/capability_packages/#{package['id']}", headers: outsider)
      assert_response :not_found
      import!({ package_record_id: package["id"], recipient: { company_key: "media" } }, headers: outsider)
      assert_response :not_found
    end

    test "a portable package moves to another AEOS environment through files and stays a candidate there" do
      Rails.application.load_tasks if Rake::Task.tasks.none? { _1.name == "aeos:capabilities:export" }
      skill = verified_skill!
      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      Workforce::RoleCatalogImporter.call(path: AeosTestData::ROLE_CATALOG, enterprise: other, actor: system_actor)
      Workforce::InitialStaffing.call(enterprise: other, actor: system_actor)
      import_registry_snapshot(other)
      other_admin = create_human(other, email: "other-admin@example.test", grants: [ [ :enterprise_admin, nil ] ])

      Dir.mktmpdir do |dir|
        file = File.join(dir, "impact-analysis.capability.json")
        run_task("aeos:capabilities:export", "AEOS_ENTERPRISE" => @enterprise.key, "AS" => @assessor.email, "SKILL_ID" => skill.id, "OUT" => file, "SCOPE" => "portable")
        document = JSON.parse(File.read(file))
        assert_equal "portable", document["scope"]

        output = run_task("aeos:capabilities:import", "AEOS_ENTERPRISE" => other.key, "AS" => other_admin.email, "FILE" => file,
                                                      "AGENT" => "software.product.business-analyst")
        assert_match(/transfer .* pending_assessment/, output)
        transfer = Capabilities::Transfer.find_by!(enterprise: other)
        assert_equal [ "external", nil, "candidate" ], [ transfer.source_kind, transfer.source_company_id, transfer.recipient_skill.status ]
        assert_equal "imported", transfer.package.origin
        assert_equal "unassessed", transfer.recipient_skill.proficiency["level"]

        error = assert_raises(SystemExit) do
          run_task("aeos:capabilities:import", "AEOS_ENTERPRISE" => other.key, "AS" => other_admin.email, "FILE" => file, "AGENT" => "software.product.business-analyst")
        end
        assert_equal 1, error.status

        File.write(file, JSON.generate(document.merge("scope" => "enterprise")))
        assert_raises(SystemExit) do
          run_task("aeos:capabilities:import", "AEOS_ENTERPRISE" => other.key, "AS" => other_admin.email, "FILE" => file, "AGENT" => "software.qa.qa-engineer")
        end
        assert_equal 1, Capabilities::Transfer.where(enterprise: other).count
      end
    end

    private

    def run_task(name, env)
      previous = env.keys.index_with { ENV[_1] }
      env.each { |key, value| ENV[key] = value }
      task = Rake::Task[name]
      task.reenable
      out, err = capture_io { task.invoke }
      out + err
    ensure
      previous&.each { |key, value| ENV[key] = value }
    end
  end
end
