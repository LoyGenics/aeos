require "test_helper"

module Evolution
  class InterventionApplierTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @proposer = create_human(@enterprise, email: "proposer@example.test", grants: [ [ :company_manager, "software" ] ])
      @approver = create_human(@enterprise, email: "approver@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @architect = create_human(@enterprise, email: "architect@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @finance = create_human(@enterprise, email: "finance@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @two_reviews = [ review_entry("enterprise_architecture", @architect), review_entry("finance_finops", @finance) ]
    end

    def position(key) = Workforce::Position.find_by!(enterprise: @enterprise, key:)
    def unit(key) = Organizations::OrgUnit.find_by!(enterprise: @enterprise, key:)
    def agent(handle) = Workforce::Agent.find_by!(enterprise: @enterprise, handle:)

    def authorized(interventions, type:, reviews: @two_reviews, approver: @approver, company: @software, human: true)
      proposal = submit_proposal(enterprise: @enterprise, proposer: @proposer, company:, interventions:, proposal_type: type,
                                 human_authorization_required: human)
      authorize_proposal(proposal, approver:, reviews:, mover: @approver)
    end

    def vacant_position(key, unit_key:, manager:, role: "qa-engineer")
      position = Workforce::Position.create!(enterprise: @enterprise, org_unit: unit(unit_key), role: Workforce::Role.find_by!(enterprise: @enterprise, key: role),
                                             key:, title: key.split(".").last.titleize)
      Workforce::ReportingLine.create!(enterprise: @enterprise, position:, manager_position: position(manager), basis: "derived", valid_from: 1.day.ago)
      position
    end

    test "temporary specialist: creates a temporary position and agent, records history, and reverts without deleting it" do
      expires = in_days(30)
      proposal = authorized([
        { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.temp-pg-specialist", "title" => "Temporary PostgreSQL specialist",
          "org_unit_key" => "software.qa", "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-ceo",
          "heads_unit" => false, "expires_at" => expires },
        { "id" => "IV-2", "kind" => "create_agent", "handle" => "software.qa.temp-pg-specialist", "display_name" => "PostgreSQL Specialist",
          "position_key" => "software.qa.temp-pg-specialist", "expires_at" => expires }
      ], type: "temporary_specialist", reviews: [ review_entry("workforce_governance", @architect) ], human: false)

      application = InterventionApplier.apply!(proposal:, principal: @approver)

      assert_equal "low", application.impact
      specialist = position("software.qa.temp-pg-specialist")
      assert specialist.lifecycle_active?
      assert_equal Time.iso8601(expires), specialist.expires_at
      assert_equal "software.company-ceo", specialist.manager_position.key
      assert_equal "org_change", specialist.current_reporting_line.basis
      hire = agent("software.qa.temp-pg-specialist")
      assert hire.origin_org_change?
      assert_equal true, hire.profile["temporary"]
      assert_equal specialist, hire.primary_position
      events = Organizations::ChangeEvent.where(organization_change_application_id: application.id)
      assert_equal %w[agent.created position.created position_assignment.started reporting_line.opened], events.pluck(:change_type).sort
      assert events.all? { _1.organization_change_proposal_id == proposal.id }
      assert Governance::AuditEvent.exists?(action: "organization.change_applied", subject_id: proposal.id)
      applied_event = Governance::OutboxEvent.where(event_type: "organization.change_applied", aggregate_id: proposal.id).order(:occurred_at).last
      assert_equal application.id, applied_event.envelope.dig("data", "application_id")
      assert_raises(ActiveRecord::ReadOnlyRecord) { application.update!(reason: "tampered") }

      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal:, principal: @approver) }
      assert_match(/already been applied/, error.message)

      reversal = InterventionApplier.revert!(proposal:, principal: @approver, reason: "Pilot cancelled by finance")

      assert_equal application, reversal.reverses
      assert specialist.reload.lifecycle_retired?
      assert hire.reload.status_retired?
      assert_nil hire.primary_assignment
      assert_nil specialist.current_reporting_line
      assert Workforce::Position.exists?(specialist.id), "history is retired, never deleted"
      assert_equal 1, hire.assignments.count
      assert Governance::OutboxEvent.exists?(event_type: "organization.change_reverted", aggregate_id: proposal.id)
      assert_operator Organizations::ChangeEvent.where(organization_change_application_id: reversal.id).count, :>=, 4
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.revert!(proposal:, principal: @approver, reason: "Again please") }
      assert_match(/already been reverted/, error.message)
    end

    test "temporary team: borrowed agent owns the capability through the team until the change is reverted" do
      expires = in_days(14)
      proposal = authorized([
        { "id" => "IV-1", "kind" => "create_temporary_team", "unit_key" => "software.temp-migration-review", "name" => "Migration Review Team",
          "parent_unit_key" => "software", "mandate" => "Review risky migrations.", "expires_at" => expires,
          "owns_capabilities" => [ { "capability_key" => "software.migration-review", "name" => "Schema migration review", "accountability" => "contributor" } ] },
        { "id" => "IV-2", "kind" => "create_position", "position_key" => "software.temp-migration-review.lead", "title" => "Migration review lead",
          "org_unit_key" => "software.temp-migration-review", "role_key" => "enterprise-architect", "reports_to_position_key" => "software.company-cto",
          "heads_unit" => true, "expires_at" => expires },
        { "id" => "IV-3", "kind" => "assign_agent", "agent_handle" => "holding.te.architecture.enterprise-architect",
          "position_key" => "software.temp-migration-review.lead", "primary" => false, "expires_at" => expires }
      ], type: "temporary_team", reviews: [ review_entry("workforce_governance", @architect) ], human: false)

      InterventionApplier.apply!(proposal:, principal: @approver)

      team = unit("software.temp-migration-review")
      assert team.temporary_team?
      assert_equal "software.temp-migration-review.lead", team.head_position.key
      match = Execution::CapabilityMatcher.match(enterprise: @enterprise, capability_keys: [ "software.migration-review" ], visible_company_ids: [ @software.id ])
      assert_equal [ "holding.te.architecture.enterprise-architect" ], match[:matches].first[:candidates].map { _1[:agent][:handle] }
      borrowed = agent("holding.te.architecture.enterprise-architect")
      assert_equal "holding.te.architecture.enterprise-architect", borrowed.primary_position.key, "borrowing keeps the home position"

      InterventionApplier.revert!(proposal:, principal: @approver, reason: "Migrations finished early")

      assert team.reload.lifecycle_retired?
      match = Execution::CapabilityMatcher.match(enterprise: @enterprise, capability_keys: [ "software.migration-review" ], visible_company_ids: [ @software.id ])
      assert_equal [ "software.migration-review" ], match[:unmatched]
      assert_equal 1, borrowed.reload.assignments.current.count
    end

    test "permanent role: high impact needs a human approver, two independent reviews and a human applier" do
      interventions = [
        { "id" => "IV-1", "kind" => "create_role", "role_key" => "database-reliability-engineer", "title" => "Database Reliability Engineer",
          "family" => "engineering", "description" => nil, "responsibilities" => [ "Query plan reviews" ] },
        { "id" => "IV-2", "kind" => "create_position", "position_key" => "software.qa.dbre", "title" => "Database Reliability Engineer",
          "org_unit_key" => "software.qa", "role_key" => "database-reliability-engineer", "reports_to_position_key" => "software.company-cto",
          "heads_unit" => false, "expires_at" => nil },
        { "id" => "IV-3", "kind" => "create_agent", "handle" => "software.qa.dbre", "display_name" => "Database Reliability Engineer",
          "position_key" => "software.qa.dbre", "expires_at" => nil }
      ]

      error = assert_raises(ProposalManager::Error) do
        submit_proposal(enterprise: @enterprise, proposer: @proposer, company: @software, interventions:, proposal_type: "permanent_role",
                        human_authorization_required: false)
      end
      assert_match(/human_authorization_required/, error.message)

      # One review only, and the proposer's own review does not count.
      thin = authorized(interventions, type: "permanent_role", reviews: [ review_entry("enterprise_architecture", @architect), review_entry("finance_finops", @proposer) ])
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal: thin, principal: @approver) }
      assert_match(/at least 2 independent reviewer/, error.message)
      assert_not Workforce::Role.exists?(enterprise: @enterprise, key: "database-reliability-engineer"), "a refused application changes nothing"

      # Approved by an AI principal: not a human authorization. AI principals can no
      # longer resolve approvals at all; an approval resolved by one before that rule
      # (simulated below) still does not satisfy the apply gate.
      ai = Identity::Principal.create!(enterprise: @enterprise, kind: "ai", display_name: "QA agent", agent: agent("software.qa.qa-engineer"))
      by_ai = submit_proposal(enterprise: @enterprise, proposer: @proposer, company: @software, interventions:, proposal_type: "permanent_role")
      ProposalManager.transition!(proposal: by_ai, to_state: "review", actor: actor_for(@approver))
      error = assert_raises(Governance::ApprovalResolver::Error) do
        Governance::ApprovalResolver.resolve!(approval: by_ai.reload.approval, status: "approved", principal: ai)
      end
      assert_match(/only a person can resolve an approval/, error.message)
      by_ai.approval.update_columns(status: "approved", resolved_by_principal_id: ai.id, resolved_at: Time.current)
      @two_reviews.each { |review| ProposalManager.record_review!(proposal: by_ai.reload, principal: Identity::Principal.find(review["reviewer_id"]), review:, actor: actor_for(Identity::Principal.find(review["reviewer_id"]))) }
      ProposalManager.transition!(proposal: by_ai.reload, to_state: "pilot", actor: actor_for(@approver))
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal: by_ai.reload, principal: @approver) }
      assert_match(/approval by a human principal/, error.message)

      # A rejecting review blocks it.
      rejected = authorized(interventions, type: "permanent_role", reviews: @two_reviews + [ review_entry("risk_and_security", @approver, verdict: "reject") ])
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal: rejected, principal: @approver) }
      assert_match(/reject or request changes/, error.message)

      proposal = authorized(interventions, type: "permanent_role")
      service = Identity::Principal.create!(enterprise: @enterprise, kind: "service", display_name: "workflow worker")
      [ ai, service ].each do |principal|
        error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal:, principal:) }
        assert_match(/human principal|AI principals/, error.message)
      end

      application = InterventionApplier.apply!(proposal:, principal: @approver)
      assert_equal "high", application.impact
      role = Workforce::Role.find_by!(enterprise: @enterprise, key: "database-reliability-engineer")
      assert role.source_org_change?
      assert_nil position("software.qa.dbre").expires_at

      error = assert_raises(InterventionApplier::Error) { InterventionApplier.revert!(proposal:, principal: service, reason: "Not needed") }
      assert_match(/human principal/, error.message)
      InterventionApplier.revert!(proposal:, principal: @approver, reason: "Role merged into QA")
      assert role.reload.retired_at
      assert position("software.qa.dbre").lifecycle_retired?
    end

    test "reassignment: transfer keeps assignment history and the reversal restores the original seat" do
      vacant_position("software.qa.qa-engineer-2", unit_key: "software.qa", manager: "software.company-ceo")
      analyst = agent("software.product.business-analyst")
      proposal = authorized([ { "id" => "IV-1", "kind" => "transfer_agent", "agent_handle" => analyst.handle, "to_position_key" => "software.qa.qa-engineer-2" } ],
                            type: "reassignment", reviews: [ review_entry("workforce_governance", @architect) ], human: false)

      InterventionApplier.apply!(proposal:, principal: @approver)
      assert_equal "software.qa.qa-engineer-2", analyst.reload.primary_position.key
      assert_nil position("software.product.business-analyst").current_assignment

      InterventionApplier.revert!(proposal:, principal: @approver, reason: "Analyst needed back in product")
      assert_equal "software.product.business-analyst", analyst.reload.primary_position.key
      assert_equal 3, analyst.assignments.count, "original, transferred and restored assignments are all kept"
      assert_nil position("software.qa.qa-engineer-2").current_assignment
    end

    test "department create: new unit owns a capability, gets a head and a transferred agent; reverts cleanly" do
      manager = agent("software.product.product-manager")
      proposal = authorized([
        { "id" => "IV-1", "kind" => "create_unit", "unit_key" => "software.platform", "name" => "Platform", "unit_kind" => "department",
          "parent_unit_key" => "software", "mandate" => "Internal developer platform",
          "owns_capabilities" => [ { "capability_key" => "software.platform-ops", "name" => "Platform operations", "accountability" => "owner" } ] },
        { "id" => "IV-2", "kind" => "create_position", "position_key" => "software.platform.head", "title" => "Head of Platform",
          "org_unit_key" => "software.platform", "role_key" => "technical-lead", "reports_to_position_key" => "software.company-cto",
          "heads_unit" => true, "expires_at" => nil },
        { "id" => "IV-3", "kind" => "transfer_agent", "agent_handle" => manager.handle, "to_position_key" => "software.platform.head" }
      ], type: "department_create")

      InterventionApplier.apply!(proposal:, principal: @approver)
      platform = unit("software.platform")
      assert platform.department?
      assert_equal "software.platform.head", platform.head_position.key
      assert_equal "software.platform.head", manager.reload.primary_position.key
      assert Capabilities::Ownership.current.exists?(org_unit: platform, capability: Capabilities::Capability.find_by!(key: "software.platform-ops"))

      InterventionApplier.revert!(proposal:, principal: @approver, reason: "Platform folded back into product")
      assert platform.reload.lifecycle_retired?
      assert_equal "software.product.product-manager", manager.reload.primary_position.key
      assert_not Capabilities::Ownership.current.exists?(org_unit: platform)
    end

    test "department merge moves positions, capability ownership and open work, and the reversal restores them" do
      qa = unit("software.qa")
      product = unit("software.product")
      work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @proposer, title: "Regression suite", responsible_org_unit: qa)
      proposal = authorized([ { "id" => "IV-1", "kind" => "merge_units", "source_unit_key" => "software.qa", "target_unit_key" => "software.product" } ],
                            type: "department_merge")

      InterventionApplier.apply!(proposal:, principal: @approver)
      assert qa.reload.lifecycle_merged?
      assert_equal product, position("software.qa.qa-engineer").org_unit
      assert_equal product.id, work_order.reload.responsible_org_unit_id
      qa_capability = Capabilities::Capability.find_by!(enterprise: @enterprise, key: "software.qa")
      assert_not Capabilities::Ownership.current.exists?(capability: qa_capability, org_unit: qa)
      assert Capabilities::Ownership.current.exists?(capability: qa_capability, org_unit: product)
      assert_equal "software.qa.qa-engineer", position("software.qa.qa-engineer").occupant.handle, "occupants keep their identity and seat"

      InterventionApplier.revert!(proposal:, principal: @approver, reason: "Independent QA must stay separate")
      assert qa.reload.lifecycle_active?
      assert_equal qa, position("software.qa.qa-engineer").org_unit
      assert_equal qa.id, work_order.reload.responsible_org_unit_id
      assert Capabilities::Ownership.current.exists?(capability: qa_capability, org_unit: qa)
      assert_not Capabilities::Ownership.current.exists?(capability: qa_capability, org_unit: product)
      assert_equal 2, Capabilities::Ownership.where(capability: qa_capability, org_unit: qa).count, "closed and reopened rows are both kept"
    end

    test "retire unit and retire/merge positions keep reporting lines and occupants consistent" do
      spare = vacant_position("software.qa.qa-engineer-2", unit_key: "software.qa", manager: "software.company-cto")
      cto = agent("software.company-cto")
      proposal = authorized([
        { "id" => "IV-1", "kind" => "retire_position", "position_key" => "software.company-cto", "occupant_to_position_key" => "software.qa.qa-engineer-2",
          "successor_head_position_key" => nil },
        { "id" => "IV-2", "kind" => "retire_unit", "unit_key" => "software.qa", "transfer_to_unit_key" => "software.product" }
      ], type: "department_retire")

      InterventionApplier.apply!(proposal:, principal: @approver)
      assert position("software.company-cto").lifecycle_retired?
      assert_equal "software.company-ceo", spare.reload.manager_position.key, "direct reports move to the retired position's manager"
      assert_equal spare, cto.reload.primary_position
      assert unit("software.qa").lifecycle_retired?
      assert_equal "software.product", spare.org_unit.key

      InterventionApplier.revert!(proposal:, principal: @approver, reason: "CTO role is still needed")
      assert position("software.company-cto").lifecycle_active?
      assert_equal "software.company-cto", cto.reload.primary_position.key
      assert_equal "software.company-cto", spare.reload.manager_position.key
      assert_equal "software.qa", spare.org_unit.key

      merge = authorized([ { "id" => "IV-1", "kind" => "merge_positions", "source_position_key" => "software.qa.qa-engineer-2",
                             "target_position_key" => "software.qa.qa-engineer" } ], type: "reassignment")
      InterventionApplier.apply!(proposal: merge, principal: @approver)
      assert spare.reload.lifecycle_merged?
    end

    test "refuses to retire a head or an occupied position without a successor, changing nothing" do
      proposal = authorized([ { "id" => "IV-1", "kind" => "retire_position", "position_key" => "software.company-ceo",
                                "occupant_to_position_key" => nil, "successor_head_position_key" => nil } ], type: "reassignment")
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal:, principal: @approver) }
      assert_match(/heads software; name a successor head/, error.message)
      assert position("software.company-ceo").lifecycle_active?
      assert_empty ChangeApplication.where(proposal:)
    end

    test "subsidiary creation needs a holding governance review and creates a company reporting to the Group CEO" do
      interventions = [ { "id" => "IV-1", "kind" => "create_company", "company_key" => "robotics", "name" => "Robotics & Automation",
                          "short_name" => "Robotics", "category" => nil, "color" => "#0F766E", "ceo_position_key" => "robotics.company-ceo",
                          "ceo_title" => "Robotics CEO", "ceo_role_key" => "company-ceo" } ]
      without_holding = authorized(interventions, type: "subsidiary_create", company: nil)
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal: without_holding, principal: @approver) }
      assert_match(/holding_governance/, error.message)

      proposal = authorized(interventions, type: "subsidiary_create", company: nil,
                            reviews: @two_reviews + [ review_entry("holding_governance", @approver) ])
      assert_equal "human_subsidiary_authorization", proposal.approval.kind
      InterventionApplier.apply!(proposal:, principal: @approver)

      robotics = Organizations::Company.find_by!(enterprise: @enterprise, key: "robotics")
      assert robotics.subsidiary?
      assert_equal "robotics.company-ceo", robotics.ceo_position.key
      assert_equal "holding.group-ceo", robotics.ceo_position.manager_position.key

      InterventionApplier.revert!(proposal:, principal: @approver, reason: "Board withdrew the business line")
      assert robotics.reload.lifecycle_retired?
      assert robotics.root_unit.lifecycle_retired?
    end

    test "reversal is refused when the structure changed after the application" do
      proposal = authorized([ { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.qa.temp-reviewer", "title" => "Temporary reviewer",
                                "org_unit_key" => "software.qa", "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-ceo",
                                "heads_unit" => false, "expires_at" => in_days(10) } ],
                            type: "temporary_specialist", reviews: [ review_entry("workforce_governance", @architect) ], human: false)
      InterventionApplier.apply!(proposal:, principal: @approver)
      Workforce::PositionAssignment.create!(enterprise: @enterprise, position: position("software.qa.temp-reviewer"),
                                            agent: agent("holding.ex.office.chief-of-staff"), primary: false, started_at: Time.current)

      error = assert_raises(InterventionApplier::Error) { InterventionApplier.revert!(proposal:, principal: @approver, reason: "Not needed anymore") }
      assert_match(/occupied by holding.ex.office.chief-of-staff/, error.message)
      assert position("software.qa.temp-reviewer").lifecycle_active?
      assert_empty ChangeApplication.where(proposal:, kind: "revert")
    end

    test "proposal types only accept their intervention kinds and temporary types must expire" do
      error = assert_raises(ProposalManager::Error) do
        submit_proposal(enterprise: @enterprise, proposer: @proposer, company: @software, proposal_type: "temporary_specialist",
                        interventions: [ { "id" => "IV-1", "kind" => "merge_units", "source_unit_key" => "software.qa", "target_unit_key" => "software.product" } ])
      end
      assert_match(/merge_units is not allowed in a temporary_specialist proposal/, error.message)

      error = assert_raises(ProposalManager::Error) do
        submit_proposal(enterprise: @enterprise, proposer: @proposer, company: @software, proposal_type: "temporary_specialist",
                        interventions: [ { "id" => "IV-1", "kind" => "assign_agent", "agent_handle" => "software.qa.qa-engineer",
                                           "position_key" => "software.qa.qa-engineer", "primary" => false, "expires_at" => nil } ])
      end
      assert_match(/must set expires_at/, error.message)
    end

    test "interventions only resolve organization rows of the proposal's own enterprise" do
      other = Organizations::BlueprintImporter.call(path: modified_blueprint do |doc|
        doc["key"] = "other-holding"
        doc["enterprise"] = { "key" => "other-ent", "name" => "Other Enterprise" }
        doc["companies"].first["departments"] << { "key" => "software.secret", "number" => 9, "name" => "Secret Lab", "mandate" => "Other tenant only",
                                                   "positions" => [] }
      end, actor: system_actor).blueprint_import.enterprise
      assert Organizations::OrgUnit.exists?(enterprise: other, key: "software.secret")

      proposal = authorized([ { "id" => "IV-1", "kind" => "create_position", "position_key" => "software.secret.spy", "title" => "Cross tenant",
                                "org_unit_key" => "software.secret", "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-ceo",
                                "heads_unit" => false, "expires_at" => in_days(5) } ],
                            type: "temporary_specialist", reviews: [ review_entry("workforce_governance", @architect) ], human: false)
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal:, principal: @approver) }
      assert_match(/org unit 'software.secret' does not exist/, error.message)

      outsider = create_human(other, email: "outsider@example.test", grants: [ [ :enterprise_admin, nil ] ])
      error = assert_raises(InterventionApplier::Error) { InterventionApplier.apply!(proposal:, principal: outsider) }
      assert_match(/same enterprise|proposal's enterprise/, error.message)
    end

    test "expired temporary structure is retired by the sweeper and a later reversal skips what already ended" do
      expires = in_days(3)
      proposal = authorized([
        { "id" => "IV-1", "kind" => "create_temporary_team", "unit_key" => "software.temp-burst", "name" => "Burst Team", "parent_unit_key" => "software",
          "mandate" => nil, "expires_at" => expires,
          "owns_capabilities" => [ { "capability_key" => "software.qa", "name" => nil, "accountability" => "contributor" } ] },
        { "id" => "IV-2", "kind" => "create_position", "position_key" => "software.temp-burst.lead", "title" => "Burst lead",
          "org_unit_key" => "software.temp-burst", "role_key" => "qa-engineer", "reports_to_position_key" => "software.company-ceo",
          "heads_unit" => true, "expires_at" => expires },
        { "id" => "IV-3", "kind" => "create_agent", "handle" => "software.temp-burst.lead", "display_name" => "Burst Lead",
          "position_key" => "software.temp-burst.lead", "expires_at" => expires }
      ], type: "temporary_team", reviews: [ review_entry("workforce_governance", @architect) ], human: false)
      InterventionApplier.apply!(proposal:, principal: @approver)

      untouched = ExpirySweeper.call(enterprise: @enterprise, actor: system_actor)
      assert_equal 0, untouched.units_retired

      travel 4.days do
        result = ExpirySweeper.call(enterprise: @enterprise, actor: system_actor)
        assert_equal 1, result.units_retired
        assert_equal 1, result.positions_retired
        assert_equal 1, result.agents_retired
        assert unit("software.temp-burst").lifecycle_retired?
        assert agent("software.temp-burst.lead").status_retired?
        assert Organizations::ChangeEvent.exists?(change_type: "org_unit.expired", subject_key: "software.temp-burst")
        assert_equal 0, ExpirySweeper.call(enterprise: @enterprise, actor: system_actor).units_retired, "idempotent"

        reversal = InterventionApplier.revert!(proposal:, principal: @approver, reason: "Close the pilot record")
        assert_equal 0, reversal.change_event_count
      end
    end
  end
end
