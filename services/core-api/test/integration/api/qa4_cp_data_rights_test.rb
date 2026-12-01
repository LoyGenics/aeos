require "test_helper"

module Api
  # QA4-CP (independent AI code review, adversarial): data classification at
  # reuse (ADR-0040). Each test asserts the behaviour the ADR claims; a failure
  # documents a defect. No product code is changed here.
  class Qa4CpDataRightsTest < ActionDispatch::IntegrationTest
    include CapabilityHelpers

    SECRET_CRITERION = "Restricted: payroll export for ACME Holdings matches ledger 7731 to the cent.".freeze

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
    end

    def learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")

    # held_out_work! (test/support/capability_helpers.rb) with a restricted Work
    # Order and a restricted episode, as ADR-0040 §4 requires for its run.
    def restricted_held_out_work!
      attributes = { title: "Held-out restricted #{SecureRandom.hex(3)}", data_classification: "restricted",
                     acceptance_criteria: [ { "id" => "AC-1", "statement" => SECRET_CRITERION } ] }
      work_order, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager, attributes:,
                                                      actor: actor_for(@manager))
      drive_to_running!(work_order, author: @manager, approver: @admin)
      record_lesson_evidence(enterprise: @enterprise, company: @software, principal: @manager, author_handle: learner.handle, work_order:,
                             episode_changes: { "access" => { "classification" => "restricted", "visibility" => "company",
                                                              "shareable_across_companies" => false } })
      WorkManagement::Lifecycle.transition!(work_order:, event: "submit_for_review", actor: actor_for(@manager))
      WorkManagement::Lifecycle.transition!(work_order:, event: "accept", actor: actor_for(@admin), reviewer_principal: @admin)
      work_order.reload
    end

    # ADR-0040 classifies Work Orders so restricted data reaches only approved
    # destinations, and withholds lesson content from packages on data-rights
    # grounds. The package builder nevertheless copies every held-out case's
    # acceptance criteria verbatim into evaluation_suite.cases, whatever the
    # case Work Order's classification, and a "portable" package leaves the
    # enterprise. Restricted requirement text should be withheld (or the export
    # refused), as lesson content is.
    test "QA4-CP-3 a portable capability package never carries a restricted Work Order's acceptance criteria" do
      practice = accepted_practice!(learner:, company: @software, manager: @manager, reviewer: @admin)
      skill = Capabilities::SkillManager.open_from_practice!(agent: learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
      case_order = restricted_held_out_work!
      assert_equal "restricted", case_order.data_classification
      Capabilities::SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ case_order.key ])
      assert skill.reload.assessments.any?(&:passed), "precondition: the held-out assessment on the restricted Work Order passed"

      post "/api/v1/capability_packages", params: { skill_id: skill.id, scope: "portable" }, headers: token_for(@assessor), as: :json
      if response.status == 201
        refute json.dig("data", "document").to_json.include?(SECRET_CRITERION),
               "the portable package carries the restricted Work Order #{case_order.key}'s acceptance criteria verbatim"
      else
        assert_response :unprocessable_content
      end
    end
  end
end
