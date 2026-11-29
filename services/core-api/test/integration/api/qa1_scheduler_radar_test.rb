require "test_helper"

# QA1 adversarial review of scheduled operations and the Technology Radar
# (ADR-0023). Each test asserts the expected behaviour and fails on the code
# it was written against.
module Api
  class Qa1SchedulerRadarTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 1, 7, 0, 0)

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      media_worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Media worker", company_keys: [ "media" ],
                                                             token_name: "workflow-worker", actor: system_actor)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @worker_headers = bearer(worker.plaintext)
      @media_worker_headers = bearer(media_worker.plaintext)
    end

    teardown { travel_back }

    def create_schedule(body)
      post "/api/v1/schedules", params: body, headers: @manager_headers, as: :json
      json["data"]
    end

    def claim(headers: @worker_headers)
      post "/api/v1/schedule_occurrences/claim", headers:, as: :json
      assert_response :ok
      json["data"]
    end

    def work_order_template(**overrides)
      { company_key: "software", name: "Hourly review", trigger_kind: "cron", cron_expression: "0 * * * *", timezone: "UTC",
        target_kind: "work_order_template", target: { title: "Review {{date}}", risk: { classification: "low" }, budget: { limit: "5" } },
        budget_limit_usd: "500.00", budget_period: "month", overlap_policy: "allow" }.merge(overrides)
    end

    def radar_document(occurrence_id:, attempt:, started_at: Time.current)
      {
        schema: "aeos.technology-radar-scan/v1", repository_key: "aeos", schedule_occurrence_id: occurrence_id, occurrence_attempt: attempt,
        started_at: started_at.utc.iso8601(3), finished_at: (started_at + 40.seconds).utc.iso8601(3),
        dependencies: [ { ecosystem: "npm", name: "vitest", current_version: "5.1.1",
                          used_in: [ { manifest: "package.json", declared: "5.1.1", scope: "devDependencies" } ] } ],
        observations: [ { ecosystem: "npm", name: "vitest", source_key: "npm-registry", source_url: "https://registry.npmjs.org/vitest",
                          retrieved_at: (started_at + 10.seconds).utc.iso8601(3), http_status: 200,
                          content_sha256: Digest::SHA256.hexdigest("vitest@5.1.2"), latest_version: "5.1.2",
                          latest_released_at: (started_at - 4.days).utc.iso8601, latest_major_released_at: (started_at - 60.days).utc.iso8601,
                          current_released_at: nil, current_version_published: true, deprecated: nil } ],
        errors: []
      }
    end

    # Defect: TechnologyRadar::ScanRecorder.record! returns the scan already
    # recorded for `schedule_occurrence_id` before it checks that the
    # occurrence belongs to the company in the request (or that the caller
    # holds its lease), so a worker of another company reads that scan.
    test "qa1 radar scan replay never returns another company's scan" do
      post "/api/v1/technology_radar/sources", params: { company_key: "software", key: "npm-registry", name: "npm public registry",
                                                         kind: "npm_registry", base_url: "https://registry.npmjs.org" },
                                               headers: @manager_headers, as: :json
      assert_response :created
      schedule = create_schedule(company_key: "software", name: "Weekly radar", trigger_kind: "cron", cron_expression: "0 6 * * 1",
                                 timezone: "UTC", target_kind: "technology_radar_scan", target: { repository_key: "aeos" }, budget_limit_usd: "0")
      post "/api/v1/schedules/#{schedule['id']}/run_now", headers: @manager_headers, as: :json
      occurrence = claim.sole
      post "/api/v1/technology_radar/scans", params: { company_key: "software", scan: radar_document(occurrence_id: occurrence["id"], attempt: 1) },
                                             headers: @worker_headers, as: :json
      assert_response :created
      software_scan_id = json.dig("data", "id")

      get "/api/v1/technology_radar/scans/#{software_scan_id}", headers: @media_worker_headers
      assert_response :not_found, "precondition: the media worker cannot see software scans"

      post "/api/v1/technology_radar/scans", params: { company_key: "media", scan: radar_document(occurrence_id: occurrence["id"], attempt: 1) },
                                             headers: @media_worker_headers, as: :json
      refute_equal software_scan_id, json.dig("data", "id"), "a media worker must not receive the software company's scan"
      assert_response :unprocessable_content
    end

    # Defect: agent_run.completed/failed are published with occurred_at =
    # the worker-reported ended_at (always earlier than the report), but
    # Scheduling::Dispatcher.materialize_events! only reads events with
    # occurred_at >= the cursor it advanced to on an earlier claim. A run that
    # ended before the cursor but was reported after it never triggers.
    test "qa1 event-triggered schedules do not miss runs reported after the cursor advanced" do
      backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      schedule = create_schedule(work_order_template(name: "After every run", trigger_kind: "event", cron_expression: nil,
                                                     event_type: "agent_run.completed"))
      assert_response :created

      travel_to T0 + 1.minute
      runs = 2.times.map do |i|
        wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                                attributes: { title: "Run #{i}", risk: { "classification" => "low" } }, actor: system_actor)
        Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: wo, agent:, execution_backend: backend,
                                          actor: system_actor, standards_lock_digest: SAMPLE_LOCK_DIGEST)
      end
      late, prompt = runs

      travel_to T0 + 5.minutes
      Execution::RunOrchestrator.complete!(agent_run: prompt, status: "completed", actor: system_actor,
                                           execution_metadata: build_execution_metadata(agent_run: prompt, started_at: (T0 + 1.minute).iso8601,
                                                                                        ended_at: (T0 + 5.minutes).iso8601))
      travel_to T0 + 6.minutes
      assert_equal 1, claim.size, "precondition: the prompt run triggers the schedule"

      # The other run ended at T0+4m; its worker reports it at T0+8m.
      travel_to T0 + 8.minutes
      Execution::RunOrchestrator.complete!(agent_run: late, status: "completed", actor: system_actor,
                                           execution_metadata: build_execution_metadata(agent_run: late, started_at: (T0 + 1.minute).iso8601,
                                                                                        ended_at: (T0 + 4.minutes).iso8601))
      late_event = Governance::OutboxEvent.where(enterprise: @enterprise, event_type: "agent_run.completed")
                                          .find { _1.envelope.dig("data", "agent_run_id") == late.id }
      travel_to T0 + 9.minutes
      claim
      assert Scheduling::Occurrence.exists?(schedule_id: schedule["id"], occurrence_key: "event:#{late_event.id}"),
             "every matching agent_run.completed event after the schedule was created must become an occurrence"
    end

    # Defect: Scheduling::Dispatcher.fire_work_order! checks only the lease;
    # it never re-checks that the schedule is still active, so an occurrence
    # claimed before the schedule was cancelled still creates a Work Order
    # (and requests its approval) after the cancellation.
    test "qa1 a cancelled schedule creates no Work Order from an occurrence claimed before the cancellation" do
      schedule = create_schedule(work_order_template)
      assert_response :created
      travel_to T0 + 1.hour + 30.seconds
      occurrence = claim.sole

      post "/api/v1/schedules/#{schedule['id']}/cancel", params: { reason: "No longer wanted" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "cancelled", json.dig("data", "status")

      post "/api/v1/schedule_occurrences/#{occurrence['id']}/work_order", params: { attempt: occurrence["attempts"] }, headers: @worker_headers, as: :json
      assert_nil Scheduling::Occurrence.find(occurrence["id"]).work_order_id, "no Work Order may be created for a cancelled schedule"
      assert_response :unprocessable_content
    end

    # Defect: the owner's authorization is checked only at claim time
    # (Dispatcher.owner_refusal); fire_work_order! still creates a Work Order
    # requested by an owner who lost manage rights during the lease.
    test "qa1 a Work Order is not created on behalf of an owner who lost manage rights after the claim" do
      create_schedule(work_order_template)
      assert_response :created
      travel_to T0 + 1.hour + 30.seconds
      occurrence = claim.sole

      Identity::AccessGrant.where(principal: @manager).update_all(revoked_at: Time.current)

      post "/api/v1/schedule_occurrences/#{occurrence['id']}/work_order", params: { attempt: occurrence["attempts"] }, headers: @worker_headers, as: :json
      refute WorkManagement::WorkOrder.exists?(enterprise: @enterprise, requester_principal_id: @manager.id),
             "a former manager must not request Work Orders through a schedule"
    end

    # Defect: Schedule#validate_cron samples only the next 12 run times
    # (CronExpression#min_interval_seconds), so an expression with 12 runs
    # five minutes apart followed by a run one minute later passes the
    # five-minute rate limit when created just before the hour.
    test "qa1 cron schedules firing more often than every five minutes are rejected regardless of creation time" do
      travel_to Time.utc(2026, 12, 1, 6, 57, 0)
      create_schedule(company_key: "software", name: "Sneaky radar", trigger_kind: "cron",
                      cron_expression: "0,5,10,15,20,25,30,35,40,45,50,55,56 * * * *", timezone: "UTC",
                      target_kind: "technology_radar_scan", target: { repository_key: "aeos" }, budget_limit_usd: "0")
      runs = Scheduling::CronExpression.parse("0,5,10,15,20,25,30,35,40,45,50,55,56 * * * *", "UTC").upcoming(Time.current, 13)
      assert_equal 60, (runs[12] - runs[11]).to_i, "precondition: 07:55 and 07:56 are one minute apart"
      assert_response :unprocessable_content
    end
  end
end
