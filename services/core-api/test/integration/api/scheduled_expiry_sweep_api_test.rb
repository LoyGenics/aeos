require "test_helper"

module Api
  # The ADR-0024 expiry sweeper as a scheduled core-api operation (ADR-0023
  # target `evolution_expire_temporary`): enterprise admins schedule it, the
  # worker triggers it only through an occurrence it leased, it is idempotent
  # and audited.
  class ScheduledExpirySweepApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 1, 7, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @architect = create_human(@enterprise, email: "architect@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @proposer = create_human(@enterprise, email: "proposer@example.test", grants: [ [ :company_manager, "software" ] ])
      @holding_manager = create_human(@enterprise, email: "holding-mgr@example.test", grants: [ [ :company_manager, "holding" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: %w[holding software],
                                                       token_name: "workflow-worker", actor: system_actor)
      software_worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Software worker", company_keys: [ "software" ],
                                                                token_name: "workflow-worker", actor: system_actor)
      @worker = worker.principal
      @worker_headers = bearer(worker.plaintext)
      @software_worker_headers = bearer(software_worker.plaintext)
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @holding_manager_headers = bearer(Identity::ApiToken.issue!(principal: @holding_manager, name: "holding-mgr").last)
      @proposer_headers = bearer(Identity::ApiToken.issue!(principal: @proposer, name: "proposer").last)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    teardown { travel_back }

    def sweep_body(**overrides)
      { company_key: "holding", name: "Daily expiry of temporary structure", trigger_kind: "cron", cron_expression: "0 3 * * *",
        timezone: "UTC", target_kind: "evolution_expire_temporary", target: {}, budget_limit_usd: "0", budget_period: "month",
        notify_on: %w[failed skipped] }.merge(overrides)
    end

    def create_schedule(body, headers: @admin_headers)
      post "/api/v1/schedules", params: body, headers:, as: :json
      json["data"]
    end

    def run_now(schedule)
      post "/api/v1/schedules/#{schedule['id']}/run_now", headers: @admin_headers, as: :json
      assert_response :created
    end

    def claim
      post "/api/v1/schedule_occurrences/claim", params: {}, headers: @worker_headers, as: :json
      assert_response :ok
      json["data"]
    end

    def operate(occurrence, attempt: occurrence["attempts"], headers: @worker_headers)
      post "/api/v1/schedule_occurrences/#{occurrence['id']}/operation", params: { attempt: }, headers:, as: :json
    end

    def temporary_team!(expires_in_days:)
      proposal = submit_proposal(enterprise: @enterprise, proposer: @proposer, company: @software, proposal_type: "temporary_team",
                                 human_authorization_required: false, interventions: [
                                   { "id" => "IV-1", "kind" => "create_temporary_team", "unit_key" => "software.temp-burst", "name" => "Burst Team",
                                     "parent_unit_key" => "software", "mandate" => nil, "expires_at" => in_days(expires_in_days),
                                     "owns_capabilities" => [ { "capability_key" => "software.qa", "name" => nil, "accountability" => "contributor" } ] },
                                   { "id" => "IV-2", "kind" => "create_position", "position_key" => "software.temp-burst.lead", "title" => "Burst lead",
                                     "org_unit_key" => "software.temp-burst", "role_key" => "qa-engineer",
                                     "reports_to_position_key" => "software.company-ceo", "heads_unit" => true, "expires_at" => in_days(expires_in_days) },
                                   { "id" => "IV-3", "kind" => "create_agent", "handle" => "software.temp-burst.lead", "display_name" => "Burst Lead",
                                     "position_key" => "software.temp-burst.lead", "expires_at" => in_days(expires_in_days) }
                                 ])
      authorize_proposal(proposal, approver: @admin, reviews: [ review_entry("workforce_governance", @architect) ], mover: @admin)
      Evolution::InterventionApplier.apply!(proposal: proposal.reload, principal: @admin)
    end

    test "only enterprise admins schedule the enterprise-wide sweep, with an empty target" do
      create_schedule(sweep_body, headers: @holding_manager_headers)
      assert_response :forbidden, "a company manager cannot schedule an enterprise-wide operation"
      create_schedule(sweep_body, headers: @worker_headers)
      assert_response :forbidden, "services never schedule work"
      create_schedule(sweep_body(target: { company_key: "software" }))
      assert_response :unprocessable_content
      assert_match(/empty object for the expiry sweep/, json["detail"])

      schedule = create_schedule(sweep_body)
      assert_response :created
      assert_equal %w[active evolution_expire_temporary 0.00], schedule.values_at("status", "target_kind", "budget_committed_usd")
      assert_equal "2026-12-02T03:00:00Z", schedule["next_run_at"]
      assert_equal({}, schedule["target"])

      post "/api/v1/schedules/#{schedule['id']}/pause", headers: @holding_manager_headers, as: :json
      assert_response :forbidden, "managing it also needs an enterprise admin"
      post "/api/v1/schedules/#{schedule['id']}/pause", headers: @admin_headers, as: :json
      assert_response :ok
      assert_equal "paused", json.dig("data", "status")
    end

    test "the leasing worker runs the sweep through its occurrence; it is idempotent and audited" do
      temporary_team!(expires_in_days: 3)
      lesson = overdue_lesson!(review_in_days: 2)
      schedule = create_schedule(sweep_body)
      run_now(schedule)
      occurrence = claim.sole
      assert_equal %w[claimed evolution_expire_temporary 0.00], occurrence.values_at("status", "target_kind", "committed_cost_usd")

      operate(occurrence, headers: @anon_post_headers)
      assert_response :unauthorized
      operate(occurrence, headers: @admin_headers)
      assert_response :forbidden, "people do not report occurrences; the worker does"
      operate(occurrence, headers: @software_worker_headers)
      assert_response :forbidden, "a worker that cannot manage the schedule's company is refused"
      operate(occurrence.merge("id" => SecureRandom.uuid_v7))
      assert_response :not_found
      operate(occurrence, attempt: occurrence["attempts"] + 1)
      assert_response :unprocessable_content
      assert_match(/attempt 2 is stale/, json["detail"])

      # Nothing has expired yet: the sweep succeeds and changes nothing.
      operate(occurrence)
      assert_response :ok
      assert_equal "succeeded", json.dig("data", "status")
      assert_equal({ "operation" => "evolution_expire_temporary", "assignments_ended" => 0, "positions_retired" => 0, "units_retired" => 0,
                     "agents_retired" => 0, "lessons_marked_stale" => 0, "episodes_marked_expired" => 0, "lesson_briefs_retired" => 0 },
                   json.dig("data", "result"))
      assert Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "software.temp-burst").lifecycle_active?

      travel 4.days do
        run_now(schedule)
        expired = claim.sole
        audits_before = Governance::AuditEvent.count
        operate(expired)
        assert_response :ok
        result = json.dig("data", "result")
        assert_equal [ 1, 1, 1, 1 ], result.values_at("units_retired", "positions_retired", "agents_retired", "assignments_ended")
        # The same sweep records the lesson whose review date passed (ADR-0031).
        assert_equal 1, result["lessons_marked_stale"]
        assert_equal "stale", lesson.reload.status
        assert_equal expired["id"], lesson.events.find_by!(to_status: "stale").data["occurrence_id"]
        assert Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "software.temp-burst").lifecycle_retired?
        assert Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.temp-burst.lead").status_retired?

        swept = Governance::AuditEvent.where(enterprise: @enterprise, action: "organization.temporary_structure_expired").sole
        assert_equal [ schedule["id"], expired["id"] ], swept.data.values_at("schedule_id", "occurrence_id")
        assert_equal @worker.id, swept.actor_principal_id
        executed = Governance::AuditEvent.where(enterprise: @enterprise, action: "schedule.operation_executed", subject_id: expired["id"]).sole
        assert_equal @admin.id, executed.data["requested_for_principal_id"]
        assert_equal 1, executed.data["units_retired"]
        finished = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "schedule.occurrence_finished").order(:occurred_at).last
        assert_equal [ expired["id"], "succeeded" ], finished.envelope["data"].values_at("occurrence_id", "status")

        # A repeat of the same request (e.g. after a timeout) returns the recorded result and changes nothing.
        audits_after = Governance::AuditEvent.count
        assert_operator audits_after, :>, audits_before
        operate(expired)
        assert_response :ok
        assert_equal result, json.dig("data", "result")
        assert_equal audits_after, Governance::AuditEvent.count

        # The core-api operation is not a Work Order template, and other targets are refused here.
        post "/api/v1/schedule_occurrences/#{expired['id']}/work_order", params: { attempt: expired["attempts"] }, headers: @worker_headers, as: :json
        assert_response :unprocessable_content
      end
    end

    # A verified lesson (test setup only: written directly, not through the lifecycle) whose review date passes later.
    def overdue_lesson!(review_in_days:)
      Experience::Lesson.create!(enterprise: @enterprise, company: @software, key: "review-due-lesson", version: 1, status: "verified",
                                 distillation_level: "L1", evidence_level: "hypothesis", data_origin: "production", title: "Review due",
                                 mechanism: "Fixture lesson for the review sweep.", digest: AeosContractFixtures::SAMPLE_LOCK_DIGEST,
                                 review_by: review_in_days.days.from_now)
    end

    test "work order templates are refused by the operation endpoint" do
      template = create_schedule({ company_key: "software", name: "Daily review", trigger_kind: "cron", cron_expression: "0 9 * * *",
                                   target_kind: "work_order_template", target: { title: "Review {{date}}", budget: { limit: "5" } },
                                   budget_limit_usd: "50" }, headers: @proposer_headers)
      post "/api/v1/schedules/#{template['id']}/run_now", headers: @proposer_headers, as: :json
      occurrence = claim.sole
      operate(occurrence)
      assert_response :unprocessable_content
      assert_match(/not a core-api operation/, json["detail"])
    end

    test "occurrences are skipped when the owner is no longer an enterprise admin" do
      schedule = create_schedule(sweep_body)
      run_now(schedule)
      @admin.active_grants.each { _1.update!(revoked_at: Time.current) }
      Identity::AccessGrant.create!(enterprise: @enterprise, principal: @admin, role: "company_manager", company: Organizations::Company.find_by!(enterprise: @enterprise, key: "holding"))

      assert_equal [], claim
      skipped = Scheduling::Occurrence.where(schedule_id: schedule["id"]).sole
      assert_equal "skipped", skipped.status
      assert_match(/no longer an enterprise admin/, skipped.skip_reason)
    end

    test "the owner is checked again when the worker runs the sweep, not only at claim time" do
      temporary_team!(expires_in_days: 1)
      schedule = create_schedule(sweep_body)
      travel 2.days do
        run_now(schedule)
        occurrence = claim.sole
        @admin.active_grants.each { _1.update!(revoked_at: Time.current) }

        operate(occurrence)
        assert_response :unprocessable_content
        assert_match(/no longer active|no longer an enterprise admin|can no longer manage/, json["detail"])
        assert_equal "skipped", Scheduling::Occurrence.find(occurrence["id"]).status
        assert Organizations::OrgUnit.find_by!(enterprise: @enterprise, key: "software.temp-burst").lifecycle_active?, "nothing was swept"
      end
    end
  end
end
