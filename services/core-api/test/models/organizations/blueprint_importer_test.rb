require "test_helper"

module Organizations
  class BlueprintImporterTest < ActiveSupport::TestCase
    test "imports the structure, heads and derived reporting lines" do
      result = import_blueprint
      enterprise = result.blueprint_import.enterprise

      assert_equal "applied", result.blueprint_import.outcome
      assert_equal 3, enterprise.companies.count
      assert_equal 10, OrgUnit.where(enterprise:).count
      assert_equal 11, Workforce::Position.where(enterprise:).count
      assert_equal 5, Capabilities::Capability.where(enterprise:).count

      holding = enterprise.holding
      assert_equal "holding.group-ceo", holding.ceo_position.key
      assert_equal "software.company-ceo", Company.find_by!(enterprise:, key: "software").ceo_position.key

      # EX domain and its office are led by the Group CEO (blueprint `ref` heads).
      assert_equal "holding.group-ceo", OrgUnit.find_by!(key: "holding.ex").head_position.key
      assert_equal "holding.group-ceo", OrgUnit.find_by!(key: "holding.ex.office").head_position.key

      assert_manager "software.product.business-analyst", "software.company-ceo", basis: "derived"
      assert_manager "software.company-cto", "software.company-ceo", basis: "derived"
      assert_manager "software.company-ceo", "holding.group-ceo", basis: "blueprint"
      assert_manager "holding.te.group-cto", "holding.group-ceo", basis: "derived"
      assert_manager "holding.te.architecture.enterprise-architect", "holding.te.group-cto", basis: "derived"
      assert_manager "holding.ex.office.chief-of-staff", "holding.group-ceo", basis: "derived"
      assert_nil Workforce::Position.find_by!(key: "holding.group-ceo").current_reporting_line,
                 "the Group CEO is accountable to the human administrator, not to a position"
    end

    test "re-importing the same blueprint is a no-op" do
      import_blueprint
      counts = -> { [ OrgUnit.count, Workforce::Position.count, Workforce::ReportingLine.count, ChangeEvent.count ] }
      before = counts.call

      result = import_blueprint

      assert_equal "unchanged", result.blueprint_import.outcome
      assert_equal 0, result.stats["change_events"]
      assert_equal before, counts.call
      assert_equal 2, BlueprintImport.count
    end

    test "records an audit event and a contract-valid outbox event" do
      result = import_blueprint

      audit = Governance::AuditEvent.find_by!(action: "organization.blueprint_imported")
      assert_equal "system", audit.actor_type
      assert_equal "test-holding@1.0.0", audit.subject_key

      outbox = Governance::OutboxEvent.find_by!(event_type: "organization.blueprint_imported")
      assert_equal result.blueprint_import.id, outbox.envelope.dig("data", "blueprint_import_id")
      assert_nothing_raised { Aeos::Contracts.validate_event!(outbox.envelope) }
    end

    test "retires removed units and positions without deleting history" do
      enterprise = build_small_enterprise
      qa_position = Workforce::Position.find_by!(key: "software.qa.qa-engineer")
      qa_agent = qa_position.occupant

      path = modified_blueprint do |doc|
        software = doc["companies"].find { _1["key"] == "software" }
        software["departments"].reject! { _1["key"] == "software.qa" }
        software["departments"].first["name"] = "Product, Requirements & Analysis"
      end
      result = import_blueprint(path)

      assert_equal "applied", result.blueprint_import.outcome
      assert_equal 1, result.stats["org_units_retired"]
      assert_equal 1, result.stats["positions_retired"]
      assert_equal 1, result.stats["org_units_updated"]

      qa_unit = OrgUnit.find_by!(key: "software.qa")
      assert qa_unit.lifecycle_retired?
      assert qa_position.reload.lifecycle_retired?
      assert_nil qa_position.current_assignment, "assignment to a retired position must end"
      assert qa_agent.reload.status_active?, "the agent identity survives the retirement of its position"
      assert_nil qa_position.current_reporting_line
      assert_equal 1, qa_position.reporting_lines.count, "closed reporting lines are kept"
      assert Capabilities::Ownership.where(org_unit: qa_unit, valid_to: nil).none?

      renamed = ChangeEvent.find_by!(change_type: "org_unit.updated", subject_key: "software.product")
      assert_equal "Product & Requirements", renamed.before["name"]
      assert_equal "Product, Requirements & Analysis", renamed.after["name"]
      assert ChangeEvent.exists?(change_type: "org_unit.retired", subject_key: "software.qa")
      assert_equal 3, enterprise.companies.count
    end

    test "reactivates a unit that returns in a later blueprint" do
      import_blueprint
      import_blueprint(modified_blueprint { |doc| doc["companies"].first["departments"].pop })
      assert OrgUnit.find_by!(key: "software.qa").lifecycle_retired?

      result = import_blueprint

      assert_equal 1, result.stats["org_units_reactivated"]
      assert OrgUnit.find_by!(key: "software.qa").lifecycle_active?
      assert_equal "software.company-ceo", Workforce::Position.find_by!(key: "software.qa.qa-engineer").manager_position.key
    end

    test "never retires units that the blueprint does not manage" do
      result = import_blueprint
      enterprise = result.blueprint_import.enterprise
      software = Company.find_by!(enterprise:, key: "software")
      pilot_team = OrgUnit.create!(enterprise:, company: software, parent: software.root_unit, kind: "temporary_team",
                                   key: "software.pilot-team", name: "Pilot Team", blueprint_key: nil, expires_at: 30.days.from_now)

      import_blueprint(modified_blueprint { |doc| doc["version"] = "1.1.0" })

      assert pilot_team.reload.lifecycle_active?
    end

    test "rejects a blueprint that violates the JSON schema without writing anything" do
      path = modified_blueprint { |doc| doc["companies"].first.delete("ceo") }

      error = assert_raises(BlueprintImporter::InvalidBlueprint) { import_blueprint(path) }
      assert_match(/ceo/, error.message)
      assert_equal 0, Enterprise.count
    end

    test "rejects head references to unknown positions" do
      path = modified_blueprint { |doc| doc["holding"]["executive_domains"].first["head"] = { "ref" => "holding.nobody" } }

      error = assert_raises(BlueprintImporter::InvalidBlueprint) { import_blueprint(path) }
      assert_includes error.errors, "head of holding.ex references unknown position holding.nobody"
    end

    test "rejects duplicate keys" do
      path = modified_blueprint do |doc|
        dept = doc["companies"].first["departments"].first
        dept["positions"] << dept["positions"].first.dup
      end

      error = assert_raises(BlueprintImporter::InvalidBlueprint) { import_blueprint(path) }
      assert_includes error.errors, "duplicate position key software.product.business-analyst"
    end

    test "imports the v0.3 blueprint with the full structure" do
      result = import_blueprint(REAL_BLUEPRINT)
      enterprise = result.blueprint_import.enterprise
      units = OrgUnit.where(enterprise:)

      assert_equal "derived", result.blueprint_import.status
      assert_equal 12, enterprise.companies.subsidiary.count
      assert_equal 7, units.executive_domain.count
      assert_equal 23, units.office.count
      assert_equal 109, units.department.count
      assert_equal 347, Workforce::Position.where(enterprise:).count
      assert_equal 346, Workforce::ReportingLine.current.count, "every position except the Group CEO has a manager"
      assert enterprise.companies.subsidiary.all? { _1.ceo_position&.role&.key == "company-ceo" }
    end

    private

    def assert_manager(position_key, manager_key, basis:)
      line = Workforce::Position.find_by!(key: position_key).current_reporting_line
      assert line, "#{position_key} should have a current reporting line"
      assert_equal manager_key, line.manager_position.key
      assert_equal basis, line.basis
    end
  end
end
