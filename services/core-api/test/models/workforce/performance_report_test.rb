require "test_helper"

module Workforce
  class PerformanceReportTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @media = Organizations::Company.find_by!(enterprise: @enterprise, key: "media")
      @requester = create_human(@enterprise, email: "requester@example.test", grants: [ [ :company_manager, "software" ] ])
      @reviewer = create_human(@enterprise, email: "reviewer@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @actor = actor_for(@reviewer)
      @engineer = Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @qa = Agent.find_by!(enterprise: @enterprise, handle: "software.qa.qa-engineer")
    end

    def report(agents, company_ids: [ @software.id, @media.id ])
      PerformanceReport.for_agents(enterprise: @enterprise, agents:, company_ids:)
    end

    test "computes verified contributions only from persisted runs, episodes, transitions and usage" do
      # WO-0001: QA rejects the first attempt (with a regression), rework, second attempt accepted, person accepts.
      reworked = create_work_order(enterprise: @enterprise, company: @software, requester: @requester, title: "Bound export query")
      drive_to_running(reworked, author: @requester, reviewer: @reviewer)
      recorded_attempt(work_order: reworked, author: @engineer, qa: @qa, actor: @actor, outcome: "rejected", regressions: true)
      transition_work_order(reworked, "submit_for_review", @requester)
      transition_work_order(reworked, "request_rework", @reviewer, reviewer: true)
      transition_work_order(reworked, "enqueue", @requester)
      transition_work_order(reworked, "start", @requester)
      recorded_attempt(work_order: reworked, author: @engineer, qa: @qa, actor: @actor)
      transition_work_order(reworked, "submit_for_review", @requester)
      transition_work_order(reworked, "accept", @reviewer, reviewer: true)

      # WO-0002: accepted first time.
      clean = create_work_order(enterprise: @enterprise, company: @software, requester: @requester, title: "Round invoice discounts")
      drive_to_running(clean, author: @requester, reviewer: @reviewer)
      recorded_attempt(work_order: clean, author: @engineer, qa: @qa, actor: @actor)
      transition_work_order(clean, "submit_for_review", @requester)
      transition_work_order(clean, "accept", @reviewer, reviewer: true)

      # WO-0003: a failed run with no episode adds cost but no contribution.
      failed = create_work_order(enterprise: @enterprise, company: @software, requester: @requester, title: "Migrate legacy CSV")
      drive_to_running(failed, author: @requester, reviewer: @reviewer)
      finished_run(work_order: failed, agent: @engineer, actor: @actor, status: "failed")

      newcomer = Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator")
      reports = report([ @engineer, @qa, newcomer ])
      engineer = reports.fetch(@engineer.id)

      assert_equal 2, engineer[:accepted_work_orders][:count]
      assert_equal [ reworked.key, clean.key ], engineer[:accepted_work_orders][:work_orders].map { _1[:key] }
      assert_equal({ accepted: 2, rejected: 1 }, engineer[:qa_verified_runs])
      assert_equal({ total: 1, open: 1 }, engineer[:regressions_introduced])
      assert_equal 1, engineer[:rework_cycles]
      accuracy = engineer[:prediction_accuracy]
      assert_equal [ 3, 2, 0, 1, 1, 0 ], accuracy.values_at(:assessed_effects, :materialized, :partially_materialized, :not_materialized,
                                                            :unpredicted_regressions, :awaiting_assessment)
      assert_in_delta 0.666667, accuracy[:precision], 1e-6
      assert_in_delta 0.666667, accuracy[:recall], 1e-6
      costs = engineer[:cost_per_accepted_outcome].index_by { _1[:measurement] }
      assert_equal({ measurement: "actual", currency: "USD", event_count: 4, total: "1.68", per_accepted_outcome: "0.84" }, costs["actual"])
      assert_equal "0.3", costs["estimated"][:per_accepted_outcome], "estimates are never summed with actuals"
      assert_equal 0, engineer[:independent_reviews]
      assert_equal({ active_assignments: 1, active_runs: 0, open_work_orders: 0 }, engineer[:workload])
      assert_equal [ "first_accepted_outcome" ], engineer[:achievements].map { _1[:key] }
      assert_equal reworked.key, engineer[:achievements].first[:evidence].first[:key]
      assert engineer[:has_verified_contributions]

      qa = reports.fetch(@qa.id)
      assert_equal 3, qa[:independent_reviews]
      assert_equal 0, qa[:accepted_work_orders][:count], "reviewing is not authoring"
      assert_equal [ "independent_verifier" ], qa[:achievements].map { _1[:key] }
      assert_empty qa[:cost_per_accepted_outcome]

      nothing = reports.fetch(newcomer.id)
      assert_not nothing[:has_verified_contributions]
      assert_nil nothing[:prediction_accuracy][:precision]
      assert_empty nothing[:achievements]

      hidden = report([ @engineer ], company_ids: [ @media.id ]).fetch(@engineer.id)
      assert_equal 0, hidden[:accepted_work_orders][:count], "work in companies the caller cannot see is not counted"
      assert_empty hidden[:evidence]
    end

    test "runs in progress count as workload, not as contributions" do
      wo = create_work_order(enterprise: @enterprise, company: @software, requester: @requester, title: "Long running task")
      drive_to_running(wo, author: @requester, reviewer: @reviewer)
      Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: wo, agent: @engineer, execution_backend: local_runner_backend(@enterprise),
                                        actor: @actor, standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)

      engineer = report([ @engineer ]).fetch(@engineer.id)
      assert_equal 1, engineer[:workload][:active_runs]
      assert_equal 0, engineer[:accepted_work_orders][:count]
      assert_not engineer[:has_verified_contributions]
    end
  end
end
