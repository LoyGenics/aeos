require "test_helper"

module Workforce
  class StaffingAndRolesTest < ActiveSupport::TestCase
    setup do
      @enterprise = import_blueprint.blueprint_import.enterprise
    end

    test "initial staffing creates one persistent identity per vacant position and is idempotent" do
      first = InitialStaffing.call(enterprise: @enterprise, actor: system_actor)
      second = InitialStaffing.call(enterprise: @enterprise, actor: system_actor)

      assert_equal 11, first.created
      assert_equal 0, second.created
      assert_equal 11, second.already_staffed
      assert_equal 11, Agent.where(enterprise: @enterprise).count
      ba = Agent.find_by!(handle: "software.product.business-analyst")
      assert_equal "Business Analyst", ba.display_name
      assert_equal "software.product.business-analyst", ba.primary_position.key
      assert ba.origin_initial_staffing?
    end

    test "an agent freed by a retired position is reassigned when the position returns" do
      InitialStaffing.call(enterprise: @enterprise, actor: system_actor)
      import_blueprint(modified_blueprint { |doc| doc["companies"].first["departments"].pop })
      import_blueprint

      result = InitialStaffing.call(enterprise: @enterprise, actor: system_actor)

      assert_equal 1, result.reassigned
      assert_equal 0, result.created
      assert_equal 2, Agent.find_by!(handle: "software.qa.qa-engineer").assignments.count
    end

    test "role catalog enriches roles and coverage exposes critical gaps" do
      result = RoleCatalogImporter.call(path: ROLE_CATALOG, enterprise: @enterprise, actor: system_actor)
      again = RoleCatalogImporter.call(path: ROLE_CATALOG, enterprise: @enterprise, actor: system_actor)

      assert result.created.positive?
      assert_equal 0, again.created + again.updated
      ba = Role.find_by!(enterprise: @enterprise, key: "business-analyst")
      assert ba.critical
      assert_includes ba.responsibilities.join(" "), "acceptance criteria"

      coverage = RoleCoverage.new(enterprise: @enterprise, company_ids: @enterprise.companies.pluck(:id))
      gaps = coverage.critical_gaps.map(&:key)
      assert_includes gaps, "technical-lead"
      assert_includes gaps, "site-reliability-engineer"
      assert_not_includes gaps, "business-analyst"
      assert_equal [ 2, 0 ], coverage.coverage(Role.find_by!(enterprise: @enterprise, key: "company-ceo"))
    end

    test "catalog aliases count as coverage" do
      RoleCatalogImporter.call(path: ROLE_CATALOG, enterprise: @enterprise, actor: system_actor)
      role = Role.find_by!(enterprise: @enterprise, key: "ai-ml-engineer")
      assert_equal %w[ai-ml-engineer ml-engineer], role.coverage_keys
    end

    test "the real blueprint has exactly two uncovered critical roles" do
      enterprise = import_blueprint(REAL_BLUEPRINT).blueprint_import.enterprise
      RoleCatalogImporter.call(path: ROLE_CATALOG, enterprise:, actor: system_actor)

      gaps = RoleCoverage.new(enterprise:, company_ids: enterprise.companies.pluck(:id)).critical_gaps.map(&:key).sort
      assert_equal %w[agent-learning-specialist technical-lead], gaps
    end
  end
end
