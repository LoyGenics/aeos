require "test_helper"

module Evolution
  class CapabilityGapDetectorTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @requester = create_human(@enterprise, email: "requester@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
    end

    def work(title, capabilities, company: @software)
      create_work_order(enterprise: @enterprise, company:, requester: @requester, title:, capabilities:)
    end

    def gaps(company_ids: [ @software.id, @media.id ])
      CapabilityGapDetector.call(enterprise: @enterprise, company_ids:)
    end

    def gap(report, key) = report[:gaps].find { _1[:capability][:key] == key }

    # Completes the evidence-derived draft with the fields a person supplies.
    def submit_draft(draft, key:)
      doc = build_org_change_proposal(enterprise: @enterprise, company: @software, key:, proposal_type: draft[:proposal_type],
                                      human_authorization_required: draft[:human_authorization_required])
      doc.merge!(JSON.parse(draft.except(:open_questions).to_json))
      ProposalManager.create!(enterprise: @enterprise, payload: doc, actor: actor_for(@requester), principal: @requester)
    end

    test "staffed capabilities without failures are not gaps" do
      work("Regression suite", [ "software.qa" ])
      assert_nil gap(gaps, "software.qa")
    end

    test "an unregistered capability walks the ladder to a temporary specialist with a submittable draft" do
      wo = work("Train a churn model", [ "data.science" ])
      report = gaps
      found = gap(report, "data.science")

      assert_equal [ "unmatched" ], found[:kinds]
      assert_not found[:capability][:registered]
      assert_equal [ false ] * 5, found[:ladder].first(5).map { _1[:feasible] }
      assert_match(/No recorded evidence that an existing employee can learn/, found[:ladder][2][:reason])
      assert_equal [ false, false ], found[:ladder].last(2).map { _1[:feasible] }, "departments and subsidiaries are never inferred"
      recommendation = found[:recommendation]
      assert_equal [ 6, "temporary_specialist", true, false ], recommendation.values_at(:step, :option, :requires_proposal, :requires_human_authorization)
      assert_equal [ { kind: "work_order", id: wo.id, work_order_key: wo.key, summary: "#{wo.key}: Train a churn model (draft)" } ], found[:evidence]

      draft = recommendation[:proposal_draft]
      assert_equal %w[create_position create_agent], draft[:interventions].map { _1[:kind] }
      assert_equal [ wo.id ], draft[:evidence_refs].map { _1[:id] }
      assert_equal 6, draft[:alternatives_evaluated].size
      assert_includes draft[:open_questions], "Estimate setup and monthly operating cost."
      proposal = submit_draft(draft, key: "OCP-50")
      assert_equal 2, proposal.interventions.size
      assert_equal 1, report[:meta][:work_orders_scanned]
    end

    test "a capability staffed in another subsidiary recommends collaboration, not new structure" do
      work("Campaign illustrations", [ "media.visual" ])
      found = gap(gaps, "media.visual")

      assert_equal 5, found[:recommendation][:step]
      assert_not found[:recommendation][:requires_proposal]
      assert_nil found[:recommendation][:proposal_draft]
      assert_equal [ "media.visual.illustrator" ], found[:ladder][4][:candidates].map { _1[:agent][:handle] }
      assert_match(/cross-company Work Order to media/, found[:recommendation][:action])
      assert_nil gap(gaps(company_ids: [ @software.id ]), "media.visual")[:ladder][4][:candidates].first, "invisible companies are never offered"
    end

    test "repeated failures route the work to a healthy colleague first" do
      wo = work("Clarify billing requirements", [ "software.product" ])
      drive_to_running(wo, author: @requester, reviewer: @reviewer)
      analyst = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      2.times { finished_run(work_order: wo, agent: analyst, actor: actor_for(@reviewer), status: "failed") }

      found = gap(gaps, "software.product")
      assert_equal [ "repeated_failure" ], found[:kinds]
      assert_equal 2, found[:signals][:failed_runs]
      assert_equal 1, found[:recommendation][:step]
      assert_equal [ "software.product.product-manager" ], found[:ladder][0][:candidates].map { _1[:agent][:handle] }
      assert_equal 2, found[:evidence].count { _1[:kind] == "agent_run" }
    end

    test "a burst of open work recommends a temporary team; sustained demand a permanent role" do
      3.times { |i| work("On-call rotation #{i}", [ "ops.oncall" ]) }
      legal = 3.times.map { |i| work("Contract review #{i}", [ "legal.review" ]) }
      legal.first.update_columns(created_at: 40.days.ago - 1.hour)

      report = gaps
      burst = gap(report, "ops.oncall")
      assert_equal [ 7, "temporary_team" ], burst[:recommendation].values_at(:step, :proposal_type)
      assert_equal %w[create_temporary_team create_position create_agent], burst[:recommendation][:proposal_draft][:interventions].map { _1[:kind] }
      submit_draft(burst[:recommendation][:proposal_draft], key: "OCP-60")

      sustained = gap(report, "legal.review")
      assert_equal 40, sustained[:signals][:span_days]
      assert_equal [ 8, "permanent_role", true ], sustained[:recommendation].values_at(:step, :proposal_type, :requires_human_authorization)
      assert sustained[:recommendation][:proposal_draft][:human_authorization_required]
      assert_nil sustained[:recommendation][:proposal_draft][:interventions].first[:expires_at]
    end

    test "only the visible companies are scanned" do
      work("Train a churn model", [ "data.science" ])
      assert_empty gaps(company_ids: [ @media.id ])[:gaps]
    end
  end
end
