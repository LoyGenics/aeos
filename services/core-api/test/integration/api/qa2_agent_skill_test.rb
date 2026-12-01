require "test_helper"

module Api
  # QA2 (independent AI review of ADR-0029, commit 133dc5f): adversarial tests
  # for held-out assessments and capability profiles. QA2-S1…S4 assert the
  # behaviour the ADR (or the gate's own error text) promises; they failed on
  # 133dc5f (the comment above each describes the defect as found) and pass
  # since the ADR-0029 QA2 amendment. The remaining tests pin attacks that are
  # correctly refused.
  class Qa2AgentSkillTest < ActionDispatch::IntegrationTest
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
      @headers = { admin: token_for(@admin), assessor: token_for(@assessor), media: token_for(@media_manager) }
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @illustrator = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator")
    end

    def held_out(**options)
      held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin, **options)
    end

    def assess(skill_id, keys, agent: @learner, headers: @headers[:assessor])
      post "/api/v1/agents/#{agent.handle}/skills/#{skill_id}/assessments", params: { held_out_work_order_keys: keys }, headers:, as: :json
    end

    def problems = json.dig("errors", "problems")

    def open_skill!(practice)
      Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
    end

    # An accepted Academy practice Work Order whose learner run is the
    # execution of a sealed, authored episode (so it is admissible as a case).
    def practice_with_episode!
      assignment = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin, accept: false)
      work_order = assignment.work_order
      record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: @learner.handle,
                             qa_handle: "software.qa.qa-engineer", work_order:)
      WorkManagement::Lifecycle.transition!(work_order:, event: "submit_for_review", actor: actor_for(@manager))
      WorkManagement::Lifecycle.transition!(work_order:, event: "accept", actor: actor_for(@admin), reviewer_principal: @admin)
      assignment.reload
    end

    # ------------------------------------------------- defects found by QA2, fixed

    # ADR-0029 §7: "a suspended skill returns to verified only through a new
    # passing held-out assessment". check_assessment only excludes Work Orders
    # that are practice/evidence of the skill, never cases already used by an
    # earlier assessment, so the very case that verified the skill before the
    # regression re-verifies it right after the regression suspended it.
    test "QA2-S1 a regression-suspended skill is not re-verified by replaying the held-out case that verified it before" do
      skill = open_skill!(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))
      used = held_out
      assess(skill.id, [ used.key ])
      assert_response :created
      assert_equal "verified", json.dig("data", "status")

      regressed = record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: @learner.handle,
                                         qa_handle: "software.qa.qa-engineer", regression: true)
      Capabilities::SkillManager.record_evidence!(skill: skill.reload, principal: @manager, kind: "outcome",
                                                  agent_run_id: regressed.author_run.id, episode_id: regressed.episode.id)
      assert_equal "suspended", skill.reload.status, "precondition: the regression suspended the skill"

      assess(skill.id, [ used.key ])
      assert_equal "suspended", skill.reload.status, "the regressed skill was re-verified from the pre-regression case #{used.key}"
      assert_response :unprocessable_content
    end

    # Held-out work "must be distinct from practice" (assessment.case_is_practice_evidence).
    # The check only looks at the practice and evidence of the skill row being
    # assessed, so after revoking and re-opening the same skill key the agent's
    # earlier Academy practice for that very key is accepted as held-out work.
    test "QA2-S2 the agent's own earlier practice for the same skill key is not a held-out case after revoke and re-open" do
      first_practice = practice_with_episode!
      first = open_skill!(first_practice)
      Capabilities::SkillManager.transition!(skill: first, to_status: "revoked", principal: @admin, reason: "re-open from new practice")
      second = open_skill!(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))

      assess(second.id, [ first_practice.work_order.key ])
      assert_equal "candidate", second.reload.status, "verified from the practice Work Order #{first_practice.work_order.key} of the same skill key"
      assert_response :unprocessable_content
      assert_equal [ "assessment.case_is_practice_evidence" ], problems
    end

    # ADR-0029: "a transfer can only move procedural knowledge …, so the
    # recipient has to prove it again"; SkillManager.assess! itself demands
    # "Work Orders the agent did after its practice". Nothing compares case
    # dates with the import (or the practice), so work the recipient finished
    # before the package existed in its company recognizes the transfer.
    test "QA2-S3 a transfer is not recognized from recipient work decided before the import" do
      source = open_skill!(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))
      Capabilities::SkillManager.assess!(skill: source, principal: @assessor, held_out_work_order_keys: [ held_out.key ])
      before_import = held_out_work!(agent: @illustrator, company: @media, manager: @media_manager, reviewer: @admin, qa_handle: "media.company-ceo")

      travel 1.hour do
        package = Capabilities::PackageBuilder.export!(skill: source.reload, principal: @assessor, scope: "enterprise")
        source_ref = Capabilities::Transfers.resolve_source!(enterprise: @enterprise, package:)
        _, (transfer, *) = Capabilities::Transfers.import!(source: source_ref, recipients: [ @illustrator ], recipient_company: @media, principal: @admin)

        assess(transfer.recipient_skill_id, [ before_import.key ], agent: @illustrator, headers: @headers[:media])
        assert_equal "pending_assessment", transfer.reload.status,
                     "recognized from #{before_import.key}, decided before the package was imported"
        assert_response :unprocessable_content
      end
    end

    # ADR-0029 §8: "a snapshot naming a company the caller cannot see is
    # withheld". The serializer withholds the snapshot but returns the version
    # `reason`, which is "<skill key>: <from> → <to>" of the invisible
    # company's skill.
    test "QA2-S4 a withheld profile version does not reveal the invisible company's skill key and status change" do
      media_unit = Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "media.visual")
      position = Workforce::Position.create!(enterprise: @enterprise, org_unit: media_unit, role: Workforce::Role.where(enterprise: @enterprise).first,
                                             key: "media.visual.qa2-secondment", title: "Secondment")
      Workforce::PositionAssignment.create!(enterprise: @enterprise, position:, agent: @learner, primary: false, started_at: 1.day.ago)
      practice = accepted_practice!(learner: @learner, company: @media, manager: @media_manager, reviewer: @admin)
      Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)

      software_viewer = token_for(create_human(@enterprise, email: "sw-viewer@example.test", grants: [ [ :viewer, "software" ] ]))
      get "/api/v1/agents/#{@learner.handle}/capability_profile", headers: software_viewer
      assert_response :ok
      assert_empty json.dig("data", "skills"), "precondition: the media skill itself is not visible"
      version = json.dig("data", "versions", 0)
      assert version["snapshot_withheld"], "precondition: the snapshot names media and is withheld"
      assert_no_match(/impact-analysis/, version["reason"].to_s, "the withheld media skill leaks through reason: #{version['reason'].inspect}")
    end

    # ----------------------------------------------------- correctly refused

    test "QA2-S5 refused: duplicate, other-company, reviewer-only and unknown held-out cases; a second assessment of a verified skill" do
      skill = open_skill!(accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin))
      good = held_out
      media_case = held_out_work!(agent: @illustrator, company: @media, manager: @media_manager, reviewer: @admin, qa_handle: "media.company-ceo")
      product_manager = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.product-manager")
      reviewed_only = held_out_work!(agent: product_manager, company: @software, manager: @manager, reviewer: @admin, qa_handle: @learner.handle)

      { [ good.key, good.key ] => "assessment.case_duplicate", [ media_case.key ] => "assessment.case_not_found",
        [ reviewed_only.key ] => "assessment.case_not_authored", [ "WO-#{SecureRandom.hex(3)}" ] => "assessment.case_not_found" }.each do |keys, code|
        assert_no_difference -> { Capabilities::Assessment.count } do
          assess(skill.id, keys)
        end
        assert_response :unprocessable_content
        assert_includes problems, code
      end

      assess(skill.id, [ good.key ])
      assert_response :created
      assess(skill.id, [ held_out.key ])
      assert_response :unprocessable_content
      assert_equal [ "assessment.skill_not_assessable" ], problems
    end
  end
end
