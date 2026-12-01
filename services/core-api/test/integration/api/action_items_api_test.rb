require "test_helper"

module Api
  # Pending human actions (GET /api/v1/action_items): every kind, eligibility
  # computed for the asking principal from the same rules the performing
  # endpoints enforce, tenant and company scoping, and a query count that does
  # not grow with the number of items.
  class ActionItemsApiTest < ActionDispatch::IntegrationTest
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
      viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      ai = create_ai_principal(@enterprise, handle: "software.qa.qa-engineer", grants: [ [ :company_manager, "software" ] ])
      @headers = { admin: token_for(@admin), manager: token_for(@manager), assessor: token_for(@assessor), media: token_for(@media_manager),
                   viewer: token_for(viewer), ai: token_for(ai) }
      @learner = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      @recipient = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.visual.illustrator")
    end

    def items(as, kind: nil)
      get "/api/v1/action_items", params: kind ? { kind: } : {}, headers: @headers.fetch(as)
      assert_response :ok
      json["data"]
    end

    def item_for(as, kind, subject_id)
      items(as, kind:).find { _1.dig("subject", "id") == subject_id } || flunk("no #{kind} item for #{subject_id} as #{as}")
    end

    def draft_work_order(title: "Pending approval #{SecureRandom.hex(3)}", company: @software, requester: @manager)
      WorkManagement::Lifecycle.create!(enterprise: @enterprise, company:, requester_principal: requester,
                                        attributes: { title:, risk: { "classification" => "medium", "domains" => [] } },
                                        actor: actor_for(requester)).first
    end

    def pending_approval(**)
      work_order = draft_work_order(**)
      WorkManagement::Lifecycle.transition!(work_order:, event: "mark_ready", actor: actor_for(work_order.requester_principal))
      work_order.approvals.find_by!(kind: "before_execution")
    end

    def in_review(requester: @manager)
      work_order = draft_work_order(requester:)
      drive_to_running!(work_order, author: requester, approver: @admin)
      completed_run!(work_order, @learner, principal: requester)
      WorkManagement::Lifecycle.transition!(work_order:, event: "submit_for_review", actor: actor_for(requester))
      work_order.reload
    end

    def candidate_lesson(company: @software, author: @manager, key: "lesson-#{SecureRandom.hex(3)}")
      Experience::LessonManager.create!(
        enterprise: company.enterprise, company:, principal: author,
        attributes: { "key" => key, "distillation_level" => "L1", "evidence_level" => "supported", "title" => "Round once at the end",
                      "mechanism" => "Rounding each line item drifted totals by a cent.",
                      "applicability" => { "technologies" => [], "conditions" => [], "not_applicable_when" => [] }, "limitations" => [] }
      )
    end

    def overdue_lesson
      lesson = candidate_lesson
      # TEST FIXTURE: stands in for a held-out evaluation and independent verification (ADR-0020) whose review date has passed.
      lesson.update_columns(status: "verified", review_by: 1.day.ago)
      lesson
    end

    def unblocked_backend(key:, status: "unavailable")
      descriptor = build_backend_descriptor(key:)
      descriptor["integration"]["kind"] = "local_cli"
      descriptor["availability"] = { "status" => status, "reason" => "Client not on the worker PATH.", "verified_at" => nil,
                                     "evidence" => [ "#{key} --version" ] }
      Execution::Backend.create!(enterprise: @enterprise, descriptor:)
    end

    def opened_skill
      practice = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      Capabilities::SkillManager.open_from_practice!(agent: @learner, skill_key: "impact-analysis", work_order: practice.work_order, principal: @admin)
    end

    # A verified skill of the learner exported by the assessor and imported into the media recipient(s) by the admin.
    def pending_transfers(recipients = { @media => [ "media.visual.illustrator" ] })
      skill = opened_skill
      case_order = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      Capabilities::SkillManager.assess!(skill:, principal: @assessor, held_out_work_order_keys: [ case_order.key ])
      @package = Capabilities::PackageBuilder.export!(skill: skill.reload, principal: @assessor, scope: "enterprise")
      import_package(recipients)
    end

    def import_package(recipients)
      source = Capabilities::Transfers.resolve_source!(enterprise: @enterprise, package: @package)
      recipients.flat_map do |company, handles|
        agents = Workforce::Agent.where(enterprise: @enterprise, handle: handles).to_a
        Capabilities::Transfers.import!(source:, recipients: agents, recipient_company: company, principal: @admin)[1]
      end
    end

    # ------------------------------------------------------------------ access

    test "answers 401 without credentials, 403 without grants and 422 for an unknown kind" do
      get "/api/v1/action_items"
      assert_response :unauthorized

      nobody = create_human(@enterprise, email: "nobody@example.test")
      get "/api/v1/action_items", headers: token_for(nobody)
      assert_response :forbidden

      get "/api/v1/action_items", params: { kind: "work_order_approval,clarification_question" }, headers: @headers[:manager]
      assert_response :unprocessable_content
      assert_match "work_order_approval", json["detail"]
    end

    test "an empty enterprise has nothing pending, with zero counts for every kind" do
      get "/api/v1/action_items", headers: @headers[:admin]
      assert_response :ok
      assert_empty json["data"]
      assert_equal ActionItems::Catalog.kinds, json.dig("meta", "kinds").pluck("kind")
      assert_equal [ 0, 0, 0 ], json["meta"].values_at("total", "returned", "eligible")
      assert_equal ActionItems::Catalog::LIMIT_PER_KIND, json.dig("meta", "limit_per_kind")
    end

    # ------------------------------------------------------- Work Order steps

    test "a pending approval is not eligible for its requester, a viewer or an AI principal; an independent manager may decide" do
      approval = pending_approval

      own = item_for(:manager, "work_order_approval", approval.id)
      assert_equal false, own["eligible_to_act"]
      assert_match "you requested this Work Order", own["ineligibility_reason"]
      assert_match "Independent review is required (medium risk)", own["acceptance_rule"]
      assert_equal approval.work_order.key, own.dig("subject", "key")
      assert_equal "software", own.dig("company", "key")
      assert_includes own["evidence"], { "kind" => "work_order", "label" => "Work Order #{approval.work_order.key}",
                                         "ref" => approval.work_order.key, "api_path" => "/api/v1/work_orders/#{approval.work_order.key}" }

      independent = item_for(:assessor, "work_order_approval", approval.id)
      assert_equal [ true, nil ], independent.values_at("eligible_to_act", "ineligibility_reason")

      assert_match "you need manage rights on", item_for(:viewer, "work_order_approval", approval.id)["ineligibility_reason"]
      assert_match "only a person can approve or reject; ai principals never do", item_for(:ai, "work_order_approval", approval.id)["ineligibility_reason"]

      # The decision itself agrees: the requester is refused, the independent manager is not.
      post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved" }, headers: @headers[:manager], as: :json
      assert_response :unprocessable_content
      post "/api/v1/approvals/#{approval.id}/resolve", params: { status: "approved" }, headers: @headers[:assessor], as: :json
      assert_response :ok
      assert_empty items(:assessor, kind: "work_order_approval")
    end

    test "work in review is not eligible for its authors under independent review and is listed with its evidence" do
      work_order = in_review

      own = item_for(:manager, "work_order_acceptance", work_order.id)
      assert_equal false, own["eligible_to_act"]
      assert_match "you are an author of this work", own["ineligibility_reason"]
      assert_equal %w[work_order work_order_trace agent_runs], own["evidence"].pluck("kind")
      assert_not_nil own["waiting_since"]

      assert item_for(:assessor, "work_order_acceptance", work_order.id)["eligible_to_act"]
      post "/api/v1/work_orders/#{work_order.key}/transitions", params: { event: "accept" }, headers: @headers[:manager], as: :json
      assert_response :unprocessable_content
      post "/api/v1/work_orders/#{work_order.key}/transitions", params: { event: "accept" }, headers: @headers[:assessor], as: :json
      assert_response :ok
      assert_empty items(:assessor, kind: "work_order_acceptance")
    end

    # ------------------------------------------------------------------ lessons

    test "lessons awaiting verification or review are not eligible for their author and carry the lesson rule" do
      candidate = candidate_lesson
      overdue = overdue_lesson

      own = item_for(:manager, "lesson_verification", candidate.id)
      assert_equal false, own["eligible_to_act"]
      assert_match "you authored this lesson", own["ineligibility_reason"]
      assert_equal "evaluate_lesson", own["step"]
      assert_match "at least 1 admissible case", own["acceptance_rule"]
      assert_match "at least 80% (4 of 5)", own["acceptance_rule"]
      assert_match "zero regressions", own["acceptance_rule"]
      assert_match "the verifier is not an author", own["acceptance_rule"]
      assert_match "structured recommendation", own["blocker"], "a lesson without a recommendation cannot be verified yet"

      independent = item_for(:assessor, "lesson_verification", candidate.id)
      assert independent["eligible_to_act"]
      assert_equal "lesson", independent.dig("evidence", 0, "kind")
      assert_equal "/api/v1/experience/lessons/#{candidate.id}", independent.dig("evidence", 0, "api_path")

      review = item_for(:assessor, "lesson_review", overdue.id)
      assert review["eligible_to_act"]
      assert_match "has passed, so it is already withheld from agents", review["action"]
      assert_match "default 90 days", review["acceptance_rule"]
      assert_not items(:assessor, kind: "lesson_verification").any? { _1.dig("subject", "id") == overdue.id }

      # The media manager sees neither software lesson.
      assert_empty items(:media, kind: "lesson_verification,lesson_review")
    end

    # ------------------------------------------- practice, skills and transfers

    test "practice decisions: a draft to mark ready, then accepted practice to open a skill from" do
      brief = capability_brief(@software, @manager)
      draft, = Academy::PracticeAssignments.create!(
        brief:, principal: @manager, learner_scope: Workforce::Agent.where(enterprise: @enterprise), actor: actor_for(@manager),
        body: { "agent_handle" => @learner.handle, "title" => "Practice draft", "objective" => "Seal a prediction first.",
                "acceptance_criteria" => [ "Sealed before the first change." ],
                "budget" => { "limit" => "1", "token_limit" => 1000, "max_wall_clock_minutes" => 10 }, "idempotency_key" => "draft-1" }
      )
      accepted = accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)

      draft_item = item_for(:manager, "practice_decision", draft.id)
      assert draft_item["eligible_to_act"]
      assert_match "mark it ready", draft_item["action"]
      assert_equal "mark_practice_ready", draft_item["step"]
      assert_equal @learner.handle, draft_item.dig("agent", "handle")

      open_item = item_for(:manager, "practice_decision", accepted.id)
      assert open_item["eligible_to_act"]
      assert_nil open_item["blocker"]
      assert_match "open a candidate skill", open_item["action"]
      assert_equal "open_skill", open_item["step"]
      assert_match "can never assess it", open_item["acceptance_rule"]
      assert_equal %w[work_order academy_brief agent], open_item["evidence"].pluck("kind")
      assert_match "AI agents never open skills", item_for(:ai, "practice_decision", accepted.id)["ineligibility_reason"]
      assert_match "you need manage rights", item_for(:viewer, "practice_decision", accepted.id)["ineligibility_reason"]

      post "/api/v1/agents/#{@learner.handle}/skills", params: { skill_key: "impact-analysis", practice_work_order_key: accepted.work_order.key },
                                                       headers: @headers[:manager], as: :json
      assert_response :created
      assert_not items(:manager, kind: "practice_decision").any? { _1.dig("subject", "id") == accepted.id }, "an opened practice is decided"
    end

    test "a candidate skill is not eligible for whoever opened it or assigned its practice" do
      skill = opened_skill

      opener = item_for(:admin, "skill_assessment", skill.id)
      assert_equal false, opener["eligible_to_act"]
      assert_match "you opened this skill", opener["ineligibility_reason"]
      assert_equal "assess_skill", opener["step"]
      assert_match "at least 4 of 5 held-out cases pass", opener["acceptance_rule"]
      assert_match "zero regressions", opener["acceptance_rule"]
      assert_match "did not assign the practice, open the skill, or import or export its package", opener["acceptance_rule"]
      assert_match "you assigned its practice", item_for(:manager, "skill_assessment", skill.id)["ineligibility_reason"]

      independent = item_for(:assessor, "skill_assessment", skill.id)
      assert independent["eligible_to_act"]
      assert_equal %w[agent agent_skill work_order], independent["evidence"].pluck("kind")
      assert_match "only a person can assess a skill", item_for(:ai, "skill_assessment", skill.id)["ineligibility_reason"]

      # The gate agrees with the item.
      case_order = held_out_work!(agent: @learner, company: @software, manager: @manager, reviewer: @admin)
      post "/api/v1/agents/#{@learner.handle}/skills/#{skill.id}/assessments", params: { held_out_work_order_keys: [ case_order.key ] },
                                                                                headers: @headers[:admin], as: :json
      assert_response :unprocessable_content
      assert_equal [ "assessment.assessor_not_independent" ], json.dig("errors", "problems")
      post "/api/v1/agents/#{@learner.handle}/skills/#{skill.id}/assessments", params: { held_out_work_order_keys: [ case_order.key ] },
                                                                                headers: @headers[:assessor], as: :json
      assert_response :created
      assert_empty items(:assessor, kind: "skill_assessment"), "a verified skill needs no assessment"
    end

    test "a pending transfer is assessed by the recipient company, never by its importer or exporter" do
      transfer = pending_transfers.first

      importer = item_for(:admin, "transfer_assessment", transfer.id)
      assert_equal false, importer["eligible_to_act"]
      assert_match "imported its package", importer["ineligibility_reason"]
      assert_match "after the import", importer["acceptance_rule"]
      assert_equal %w[capability_transfer capability_package agent agent_skill], importer["evidence"].pluck("kind")
      assert_equal "media", importer.dig("company", "key")
      assert_not items(:admin, kind: "skill_assessment").any? { _1.dig("subject", "id") == transfer.recipient_skill_id },
                 "the recipient skill is listed once, as the transfer"

      recipient_side = item_for(:media, "transfer_assessment", transfer.id)
      assert recipient_side["eligible_to_act"]
      assert_empty items(:manager, kind: "transfer_assessment"), "the software manager cannot see the media transfer"

      Capabilities::Transfers.quarantine!(transfer:, principal: @media_manager, reason: "Regressed elsewhere")
      assert_match "quarantined for", item_for(:media, "transfer_assessment", transfer.id)["blocker"]
    end

    # ----------------------------------------------------------------- backends

    test "unavailable and unverified backends name the owner's unblock step; only an enterprise admin may re-register" do
      codex = unblocked_backend(key: "codex-cli")
      unverified = unblocked_backend(key: "some-cli", status: "unverified")
      unblocked_backend(key: "ready-cli", status: "available")

      admin_items = items(:admin, kind: "backend_unblock")
      assert_equal [ codex.id, unverified.id ], admin_items.map { _1.dig("subject", "id") }
      codex_item = admin_items.first
      assert codex_item["eligible_to_act"]
      assert_match "Install Codex officially on the worker PATH", codex_item["action"]
      assert_match "Client not on the worker PATH.", codex_item["action"]
      assert_match "probe-backends", codex_item["acceptance_rule"]
      assert_includes codex_item["evidence"].pluck("kind"), "external_reference"
      assert_nil codex_item["company"]
      assert_match "Install and sign in to the official CLI", admin_items.last["action"]

      assert_match "needs enterprise administration", item_for(:manager, "backend_unblock", codex.id)["ineligibility_reason"]
    end

    # ------------------------------------------------------------ tenancy

    test "items of another enterprise and of invisible companies are never listed" do
      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      other_software = Organizations::Company.find_by!(enterprise: other, key: "software")
      other_manager = create_human(other, email: "other@example.test", grants: [ [ :company_manager, "software" ] ])
      foreign_order = WorkManagement::Lifecycle.create!(enterprise: other, company: other_software, requester_principal: other_manager,
                                                        attributes: { title: "Foreign approval" }, actor: actor_for(other_manager)).first
      WorkManagement::Lifecycle.transition!(work_order: foreign_order, event: "mark_ready", actor: actor_for(other_manager))
      foreign_lesson = candidate_lesson(company: other_software, author: other_manager)
      media_approval = pending_approval(company: @media, requester: @media_manager)
      own_approval = pending_approval

      ids = items(:admin).map { _1.dig("subject", "id") }
      assert_includes ids, own_approval.id
      assert_includes ids, media_approval.id
      assert_not_includes ids, foreign_order.approvals.first.id
      assert_not_includes ids, foreign_lesson.id

      manager_ids = items(:manager).map { _1.dig("subject", "id") }
      assert_includes manager_ids, own_approval.id
      assert_not_includes manager_ids, media_approval.id

      get "/api/v1/action_items", headers: token_for(other_manager)
      assert_response :ok
      assert_equal [ foreign_order.approvals.first.id, foreign_lesson.id ].sort, json["data"].map { _1.dig("subject", "id") }.sort
    end

    # ------------------------------------------------------------ query count

    # SELECT statements that reached the database (a GET may also touch the
    # token's last use). The test connection is shared across requests, so its
    # query cache is cleared first to measure a cold request.
    test "open Business Analyst questions are listed once per Work Order for people who may answer them (ADR-0032)" do
      work_order = open_question!
      run = Execution::AgentRun.find_by!(work_order:)
      WorkManagement::Clarification.create!(enterprise: @enterprise, work_order:, asked_by_agent_run: run, sequence: 2, revision: 1,
                                            question: "Is a CSV export also expected?", blocking: false, analysis_digest: "sha256:#{'a' * 64}",
                                            asked_at: Time.current)

      item = item_for(:manager, "clarification_answer", work_order.id)
      assert_equal "answer_clarification", item["step"]
      assert item["eligible_to_act"]
      assert_match "2 open questions", item["action"]
      assert_match "1 blocking", item["action"]
      assert_match "never as instructions", item["acceptance_rule"]

      ai_item = item_for(:ai, "clarification_answer", work_order.id)
      assert_not ai_item["eligible_to_act"], "agents never answer clarification questions"
      assert_not items(:viewer, kind: "clarification_answer").find { _1.dig("subject", "id") == work_order.id }&.fetch("eligible_to_act")
      assert_empty items(:media, kind: "clarification_answer"), "another company's questions are not visible"
    end

    def select_count
      ActiveRecord::Base.connection.clear_query_cache
      count = 0
      counter = lambda do |*, payload|
        count += 1 if payload[:sql].start_with?("SELECT") && !payload[:cached] && payload[:name] != "SCHEMA"
      end
      ActiveSupport::Notifications.subscribed(counter, "sql.active_record") { yield }
      count
    end

    def cheap_items!
      pending_approval
      in_review
      candidate_lesson
      overdue_lesson
      unblocked_backend(key: "cli-#{SecureRandom.hex(3)}")
      accepted_practice!(learner: @learner, company: @software, manager: @manager, reviewer: @admin)
      open_question!
    end

    def open_question!(question: "Should totals round half up or half to even?", blocking: true)
      work_order = create_work_order(enterprise: @enterprise, company: @software, requester: @manager, title: "Question #{SecureRandom.hex(3)}")
      ba = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order:, agent: ba, execution_backend: local_runner_backend(@enterprise),
                                              actor: Governance::Actor.for_principal(@manager), standards_lock_digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST)
      WorkManagement::Clarification.create!(enterprise: @enterprise, work_order:, asked_by_agent_run: run, sequence: 1, revision: 1,
                                            question:, blocking:, analysis_digest: "sha256:#{'a' * 64}", asked_at: Time.current)
      work_order
    end

    def assessable_skill!(learner, company, manager)
      practice = accepted_practice!(learner:, company:, manager:, reviewer: @admin)
      Capabilities::SkillManager.open_from_practice!(agent: learner, skill_key: "requirements-analysis", work_order: practice.work_order, principal: @admin)
    end

    def returned_by_kind = json.dig("meta", "kinds").to_h { [ _1["kind"], _1["returned"] ] }

    test "the number of queries does not grow with the number of items" do
      2.times { cheap_items! }
      assessable_skill!(@recipient, @media, @media_manager)
      assessable_skill!(Workforce::Agent.find_by!(enterprise: @enterprise, handle: "media.company-ceo"), @media, @media_manager)
      pending_transfers({ @media => [ "media.visual.illustrator" ], @software => [ "software.product.product-manager" ] })
      small = select_count { get "/api/v1/action_items", headers: @headers[:admin] }
      assert_response :ok
      small_kinds = returned_by_kind
      assert(small_kinds.values.all? { _1 >= 2 }, "every kind has at least two items: #{small_kinds}")

      3.times { cheap_items! }
      assessable_skill!(@learner, @software, @manager)
      import_package({ @media => [ "media.company-ceo" ], @software => [ "software.company-cto" ] })

      large = select_count { get "/api/v1/action_items", headers: @headers[:admin] }
      assert_response :ok
      large_kinds = returned_by_kind
      assert(large_kinds.all? { |kind, returned| returned > small_kinds[kind] }, "#{small_kinds} → #{large_kinds}")
      # Preloads may batch differently (one query fewer), never one more per item.
      assert_operator large, :<=, small, "SELECTs: #{small} for #{small_kinds.values.sum} items, #{large} for #{large_kinds.values.sum} items"
      assert_operator large, :<=, 60
    end
  end
end
