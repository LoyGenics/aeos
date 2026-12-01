require "test_helper"

module Capabilities
  # QA2 (independent AI review, commit 133dc5f): the two ADR-0029 history tables
  # the existing lifecycle test does not mutate — capability_packages and
  # capability_assessment_cases — refuse UPDATE, DELETE and TRUNCATE at the
  # database level once the append-only guard is installed.
  class Qa2AppendOnlyTest < ActiveSupport::TestCase
    include CapabilityHelpers

    setup do
      @enterprise = build_small_enterprise
      import_registry_snapshot(@enterprise)
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @assessor = create_human(@enterprise, email: "assessor@example.test", grants: [ [ :company_manager, "software" ] ])
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
    end

    test "QA2-A1 refused: packages and assessment cases cannot be updated, deleted or truncated" do
      Governance::AppendOnlyGuard.install!
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      skill = SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
      held_out = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      assessment = SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ held_out.key ])
      package = PackageBuilder.export!(skill: skill.reload, principal: @assessor, scope: "enterprise")

      [ -> { Package.where(id: package.id).update_all(scope: "portable") },
        -> { Package.where(id: package.id).update_all(document: package.document.merge("scope" => "portable")) },
        -> { Package.where(id: package.id).delete_all },
        -> { AssessmentCase.where(assessment_id: assessment.id).update_all(result: "pass", failure_codes: []) },
        -> { AssessmentCase.where(assessment_id: assessment.id).delete_all },
        -> { ActiveRecord::Base.connection.execute("TRUNCATE capability_packages CASCADE") },
        -> { ActiveRecord::Base.connection.execute("TRUNCATE capability_assessment_cases") } ].each do |mutation|
        error = assert_raises(ActiveRecord::StatementInvalid) { ActiveRecord::Base.transaction(requires_new: true) { mutation.call } }
        assert_match(/append-only history/, error.message)
      end
      assert_raises(ActiveRecord::ReadOnlyRecord) { package.update!(scope: "portable") }
      assert_raises(ActiveRecord::ReadOnlyRecord) { package.destroy }
      assert_equal "enterprise", package.reload.scope
    end
  end
end
