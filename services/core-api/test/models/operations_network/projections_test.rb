require "test_helper"

module OperationsNetwork
  class ProjectionsTest < ActiveSupport::TestCase
    include OperationsNetworkScenario

    setup do
      build_operations_scenario
      @visibility = Visibility.new(@reviewer)
      @software_visibility = Visibility.new(@author)
    end

    def work_orders_for(principal)
      WorkManagement::WorkOrderPolicy::Scope.new(principal, WorkManagement::WorkOrder).resolve
    end

    def episodes_for(principal)
      Experience::EpisodePolicy::Scope.new(principal, Experience::Episode).resolve
    end

    def edge(graph, type, source, target)
      graph["edges"].find { _1["type"] == type && _1["source"] == source && _1["target"] == target }
    end

    test "work graph links parent/child, recorded dependency edges and cross-company requests from persisted records only" do
      graph = WorkGraph.build(scope: work_orders_for(@reviewer))

      keys = graph["nodes"].select { _1["type"] == "work_order" }.map { _1["key"] }
      assert_equal [ @parent, @child, @blocker, @dependent, @cross, @media_wo ].map(&:key).sort, keys.sort
      assert_equal false, graph["truncated"]

      parent_edge = edge(graph, "parent_of", "work_order:#{@parent.id}", "work_order:#{@child.id}")
      assert parent_edge, "parent_of edge expected"
      assert_equal [ { "record_type" => "work_order", "record_id" => @child.id, "occurred_at" => Graph.iso(@child.created_at) } ], parent_edge["evidence"]

      blocks = edge(graph, "blocks", "work_order:#{@blocker.id}", "work_order:#{@dependent.id}")
      assert blocks, "recorded blocks dependency expected"
      assert_equal [ { "record_type" => "work_order_dependency", "record_id" => @dependency_edge.id, "occurred_at" => Graph.iso(@dependency_edge.created_at) } ],
                   blocks["evidence"]
      assert edge(graph, "requested", "company:#{@media.id}", "work_order:#{@cross.id}"), "cross-company request expected"
      assert_equal 3, graph["edges"].size
      assert_equal "rejected", graph["nodes"].find { _1["key"] == @child.key }["state"]
    end

    test "work graph traverses from a root within a depth and reports truncation by the node limit" do
      graph = WorkGraph.build(scope: work_orders_for(@reviewer), root: @child, depth: 1)
      assert_equal [ @parent.key, @child.key ].sort, graph["nodes"].map { _1["key"] }.sort
      assert_equal @child.key, graph.dig("limits", "root_work_order_key")

      dependency = WorkGraph.build(scope: work_orders_for(@reviewer), root: @blocker, depth: 2)
      assert_equal [ @blocker.key, @dependent.key ].sort, dependency["nodes"].map { _1["key"] }.sort

      limited = WorkGraph.build(scope: work_orders_for(@reviewer), limit: 2)
      assert_equal 2, limited["nodes"].size
      assert_equal true, limited["truncated"]
    end

    test "work graph never shows Work Orders outside the principal's companies" do
      media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      graph = WorkGraph.build(scope: work_orders_for(media_viewer))
      assert_equal [ @media_wo.key ], graph["nodes"].map { _1["key"] }
      assert_empty graph["edges"]
    end

    test "interaction graph derives edges from recorded interactions, run order, episode verification and cross-company work" do
      graph = InteractionGraph.build(enterprise: @enterprise, work_order_scope: work_orders_for(@reviewer), episode_scope: episodes_for(@reviewer))

      handoff = edge(graph, "handoff", "agent:#{@ba.id}", "agent:#{@engineer.id}")
      assert handoff, "recorded handoff expected"
      assert_equal false, handoff["active"], "an interaction with a recorded end is not active"
      assert_equal %w[agent_interaction outbox_event], handoff["evidence"].map { _1["record_type"] }

      ran_after = edge(graph, "ran_after", "agent:#{@ba.id}", "agent:#{@engineer.id}")
      assert ran_after, "BA -> engineer run order expected"
      assert_includes ran_after["label"], "no message recorded"
      assert_equal [ @ba_run.id, @failed_run.id ], ran_after["evidence"].map { _1["record_id"] }

      qa_edge = edge(graph, "ran_after", "agent:#{@engineer.id}", "agent:#{@qa.id}")
      assert_equal [ @engineer_run.id, @qa_run.id ], qa_edge["evidence"].map { _1["record_id"] }
      assert_nil edge(graph, "ran_after", "agent:#{@engineer.id}", "agent:#{@engineer.id}"), "a retry by the same agent is not an interaction"

      verified = edge(graph, "verified", "agent:#{@qa.id}", "agent:#{@engineer.id}")
      assert verified, "QA verification of the engineer expected"
      assert_equal "rejected", verified.dig("attributes", "last_outcome_status")

      assert edge(graph, "cross_company_request", "company:#{@media.id}", "company:#{@software.id}")

      qa_node = graph["nodes"].find { _1["id"] == "agent:#{@qa.id}" }
      assert_equal "software", qa_node["company_key"]
      assert_equal "qa-engineer", qa_node.dig("attributes", "role_key")
    end

    test "interaction graph honours the time window, focus and edge limit" do
      focused = InteractionGraph.build(enterprise: @enterprise, work_order_scope: work_orders_for(@reviewer).where(id: @dependent.id),
                                       episode_scope: episodes_for(@reviewer))
      assert_empty focused["edges"], "a single run on a Work Order has no interaction"

      window = InteractionGraph.build(enterprise: @enterprise, work_order_scope: work_orders_for(@reviewer), episode_scope: episodes_for(@reviewer),
                                      since: Time.iso8601("2026-11-22T09:30:00Z"), until_time: Time.iso8601("2026-11-22T12:00:00Z"))
      assert_equal %w[verified], window["edges"].map { _1["type"] }, "only the episode verification falls inside the window"

      limited = InteractionGraph.build(enterprise: @enterprise, work_order_scope: work_orders_for(@reviewer), episode_scope: episodes_for(@reviewer), limit: 1)
      assert_equal 1, limited["edges"].size
      assert_equal true, limited["truncated"]
    end

    test "experience graph links episodes, lessons, retrievals and sealed predictions with recorded statuses" do
      runs = Execution::AgentRunPolicy::Scope.new(@reviewer, Execution::AgentRun).resolve
      graph = ExperienceGraph.build(
        enterprise: @enterprise, work_order_scope: work_orders_for(@reviewer), episode_scope: episodes_for(@reviewer),
        lesson_scope: Experience::LessonPolicy::Scope.new(@reviewer, Experience::Lesson).resolve, run_scope: runs,
        prediction_scope: Experience::ImpactPrediction.where(enterprise: @enterprise, agent_run_id: runs.select(:id))
      )

      episode_node = graph["nodes"].find { _1["id"] == "episode:#{@episode.id}" }
      assert_equal "rejected", episode_node["state"]
      assert_equal 1, episode_node.dig("attributes", "relations_observation")
      assert_equal 1, episode_node.dig("attributes", "relations_hypothesis")
      assert_equal 0, episode_node.dig("attributes", "relations_supported")

      lesson_node = graph["nodes"].find { _1["id"] == "lesson:#{@lesson.id}" }
      assert_equal "candidate", lesson_node["state"]
      assert_equal "hypothesis", lesson_node.dig("attributes", "evidence_level")

      assert edge(graph, "episode_of", "episode:#{@episode.id}", "work_order:#{@child.id}")
      distilled = edge(graph, "distilled_into", "episode:#{@episode.id}", "lesson:#{@lesson.id}")
      assert_equal "hypothesis", distilled["evidence_level"]

      retrieved = edge(graph, "retrieved_for", "lesson:#{@lesson.id}", "work_order:#{@dependent.id}")
      assert retrieved, "lesson selected into the dependent Work Order's context packet"
      assert_equal [ @retrieving_run.id ], retrieved["evidence"].map { _1["record_id"] }
      assert_includes retrieved["label"], "not proof of use"

      prediction_node_id = "impact_prediction:#{@prediction.id}"
      assert edge(graph, "predicted_for", prediction_node_id, "work_order:#{@child.id}")
      assessed = edge(graph, "assessed_in", prediction_node_id, "episode:#{@episode.id}")
      assert_equal 1, assessed.dig("attributes", "materialized")
      assert_equal 0, assessed.dig("attributes", "not_materialized")
      assert_empty graph["edges"].select { _1["type"] == "supplied_to" }, "nothing was supplied to a model yet"
    end

    test "experience graph shows lessons supplied to a run as recorded by the episode's applied experience" do
      record_applied_experience_episode
      runs = Execution::AgentRunPolicy::Scope.new(@reviewer, Execution::AgentRun).resolve
      graph = ExperienceGraph.build(
        enterprise: @enterprise, work_order_scope: work_orders_for(@reviewer), episode_scope: episodes_for(@reviewer),
        lesson_scope: Experience::LessonPolicy::Scope.new(@reviewer, Experience::Lesson).resolve, run_scope: runs,
        prediction_scope: Experience::ImpactPrediction.where(enterprise: @enterprise, agent_run_id: runs.select(:id)),
        focus: @dependent
      )

      supplied = edge(graph, "supplied_to", "lesson:#{@lesson.id}", "episode:#{@applied_episode.id}")
      assert supplied, "lesson pinned in applied_experience"
      assert_equal "accepted", supplied.dig("attributes", "outcome_status")
      assert_equal "consequence_aware", supplied.dig("attributes", "memory_mode")
      assert_includes supplied["label"], "not a cause"
      assert edge(graph, "episode_of", "episode:#{@applied_episode.id}", "work_order:#{@dependent.id}")
      assert_equal [ "episode:#{@applied_episode.id}" ], graph["nodes"].select { _1["type"] == "episode" }.map { _1["id"] },
                   "the focus keeps only episodes of the dependent Work Order"
    end

    test "trace orders transitions, run evidence, prediction receipt, cancellations and the QA verdict with replayable state" do
      trace = WorkOrderTrace.new(work_order: @child, episode_scope: episodes_for(@reviewer)).build
      kinds = trace["entries"].map { _1["kind"] }

      assert_equal (1..kinds.size).to_a, trace["entries"].map { _1["sequence"] }
      assert_equal trace["entries"].map { _1["occurred_at"] }, trace["entries"].map { _1["occurred_at"] }.sort
      assert_equal "work_order_created", kinds.first
      %w[transition approval_requested approval_resolved run_started impact_prediction_received run_completed run_failed episode_recorded].each do |kind|
        assert_includes kinds, kind
      end
      refute_includes trace["entries"].map { _1.dig("attributes", "event_type") }, "work_order.state_changed"

      states = trace["entries"].map { _1["work_order_state"] }
      assert_equal "draft", states.first
      assert_equal "rejected", states.last

      receipt = trace["entries"].find { _1["kind"] == "impact_prediction_received" }
      assert_equal @prediction.prediction_id, receipt.dig("attributes", "prediction_id")
      assert_equal "standard", receipt.dig("attributes", "depth")
      assert_equal @engineer.handle, receipt.dig("agent", "handle")

      failed = trace["entries"].find { _1["kind"] == "run_failed" }
      assert_equal "tests_failed", failed.dig("attributes", "failure_code")

      assert_equal "terminal", trace.dig("liveness", "state")
      verdict = trace["qa_verdict"]
      assert_equal "rejected", verdict["outcome_status"]
      assert_equal @qa.handle, verdict["verified_by"]
      assert_equal [ { "criterion_ref" => "AC-1", "result" => "fail", "evidence_refs" => [ "EV-2" ] } ], verdict["criteria"]
    end

    test "trace liveness marks an active run stale once its evidence is older than the threshold and records cancellations" do
      fresh = WorkOrderTrace.new(work_order: @dependent, episode_scope: episodes_for(@reviewer), now: @retrieving_run.heartbeat_at + 30).build
      assert_equal "live", fresh.dig("liveness", "state")
      assert_equal [ @retrieving_run.id ], fresh.dig("liveness", "active_run_ids")

      stale = WorkOrderTrace.new(work_order: @dependent, episode_scope: episodes_for(@reviewer), staleness_threshold_seconds: 60,
                                 now: @retrieving_run.heartbeat_at + 600).build
      assert_equal "stale", stale.dig("liveness", "state")
      assert_nil stale["qa_verdict"], "no episode, no verdict"

      Execution::RunOrchestrator.cancel!(agent_run: @retrieving_run, actor: @author_actor, reason: "Operator stopped the run")
      cancelled = WorkOrderTrace.new(work_order: @dependent, episode_scope: episodes_for(@reviewer)).build
      entry = cancelled["entries"].find { _1["kind"] == "run_cancelled" }
      assert_equal "Operator stopped the run", entry.dig("attributes", "reason")
      assert_equal "idle", cancelled.dig("liveness", "state")

      untouched = WorkOrderTrace.new(work_order: @parent, episode_scope: episodes_for(@reviewer)).build
      assert_equal "no_activity_recorded", untouched.dig("liveness", "state")
    end

    test "investigation copies predictions, QA findings and relation evidence levels exactly as recorded" do
      result = Investigation.build(work_order: @child, episode_scope: episodes_for(@reviewer),
                                   lesson_scope: Experience::LessonPolicy::Scope.new(@reviewer, Experience::Lesson).resolve)

      assert_equal true, result.dig("outcome", "investigable")
      assert_equal "rejected", result.dig("outcome", "outcome_transition", "to_state")
      assert_equal "Regression in dashboard totals", result.dig("outcome", "outcome_transition", "reason")

      failed = result.dig("outcome", "unsuccessful_runs").sole
      assert_equal @failed_run.id, failed["agent_run_id"]
      assert_equal({ "code" => "tests_failed", "message" => nil, "retryable" => true }, failed["failure"])

      prediction = result["predictions"].sole
      assert_equal "Export finishes under timeout for large accounts.", prediction["predicted_effects"].sole["effect"]
      assert_equal "Dashboard totals match exported CSV totals.", prediction["invariants_at_risk"].sole["statement"]

      episode = result["episodes"].sole
      assert_equal %w[observation hypothesis], episode["relations"].map { _1["evidence_level"] }
      assert_equal %w[observed_after hypothesized_cause_of], episode["relations"].map { _1["type"] }
      assert_equal [ { "criterion_ref" => "AC-1", "result" => "fail", "evidence_refs" => [ "EV-2" ] } ], episode["verification"]
      assert_equal "RG-1", episode["regressions"].sole["id"]
      assert_equal "tool", episode["evidence"].first["produced_by_type"]

      assert_equal({ "observation" => 1, "hypothesis" => 1, "supported" => 0, "refuted" => 0, "inconclusive" => 0 }, result["evidence_level_counts"])
      assert_equal false, result["causal_support_recorded"], "a hypothesis is never reported as causal support"
      assert_equal [ @lesson.key ], result["lessons"].map { _1["key"] }
    end

    test "organization changes are limited to visible subjects and the date range" do
      all = OrganizationChanges.new(visibility: @visibility).scope
      assert all.exists?, "the blueprint import records change events"

      software_only = OrganizationChanges.new(visibility: @software_visibility).scope.to_a
      media_unit_ids = Organizations::OrgUnit.where(company: @media).pluck(:id)
      assert software_only.any?
      assert software_only.none? { _1.subject_type == "Organizations::OrgUnit" && media_unit_ids.include?(_1.subject_id) }
      assert software_only.none? { _1.subject_type == "Organizations::Company" && _1.subject_id == @media.id }

      future = OrganizationChanges.new(visibility: @visibility, from: 1.day.from_now).scope
      assert_empty future

      by_company = OrganizationChanges.new(visibility: @visibility, company: @media)
      assert by_company.scope.all? { _1.subject_key.start_with?("media") }
      assert by_company.counts_by_change_type.values.sum.positive?
    end

    test "organization changes applied by a company's proposal are visible to that company only" do
      proposal = Evolution::ProposalManager.create!(
        enterprise: @enterprise, payload: build_org_change_proposal(enterprise: @enterprise, company: @software, key: "OCP-9"),
        actor: @author_actor, principal: @author
      )
      applied = Organizations::ChangeEvent.create!(
        enterprise: @enterprise, change_type: "agent.created", subject_type: "Workforce::Agent", subject_id: @qa.id,
        subject_key: @qa.handle, before: nil, after: { "status" => "active" }, organization_change_proposal_id: proposal.id,
        occurred_at: Time.current
      )

      assert_includes OrganizationChanges.new(visibility: @software_visibility).scope.to_a, applied
      media_viewer = create_human(@enterprise, email: "media@example.test", grants: [ [ :viewer, "media" ] ])
      refute_includes OrganizationChanges.new(visibility: Visibility.new(media_viewer)).scope.to_a, applied
    end
  end
end
