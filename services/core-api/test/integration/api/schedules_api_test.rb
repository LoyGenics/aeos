require "test_helper"

module Api
  class SchedulesApiTest < ActionDispatch::IntegrationTest
    T0 = Time.utc(2026, 12, 1, 7, 0, 0) # Tuesday; 08:00 Europe/Berlin

    setup do
      travel_to T0
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "mgr@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      other_worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker 2", company_keys: [ "software" ],
                                                             token_name: "workflow-worker", actor: system_actor)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "mgr").last)
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @worker_headers = bearer(worker.plaintext)
      @other_worker_headers = bearer(other_worker.plaintext)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
    end

    teardown { travel_back }

    def radar_body(**overrides)
      { company_key: "software", name: "Weekly technology radar", trigger_kind: "cron", cron_expression: "0 9 * * 1",
        timezone: "Europe/Berlin", target_kind: "technology_radar_scan", target: { repository_key: "aeos" }, budget_limit_usd: "0" }.merge(overrides)
    end

    def work_order_body(**overrides)
      { company_key: "software", name: "Daily dependency review", trigger_kind: "cron", cron_expression: "0 9 * * *",
        timezone: "Europe/Berlin", target_kind: "work_order_template",
        target: { title: "Review dependencies {{date}}", risk: { classification: "low" }, budget: { limit: "20" } },
        budget_limit_usd: "100.00", budget_period: "month", notify_on: %w[succeeded failed skipped] }.merge(overrides)
    end

    def create_schedule(body, headers: @manager_headers)
      post "/api/v1/schedules", params: body, headers:, as: :json
      json["data"]
    end

    def claim(headers: @worker_headers, **body)
      post "/api/v1/schedule_occurrences/claim", params: body, headers:, as: :json
      assert_response :ok
      json["data"]
    end

    def fire(occurrence, attempt: occurrence["attempts"], headers: @worker_headers)
      post "/api/v1/schedule_occurrences/#{occurrence['id']}/work_order", params: { attempt: }, headers:, as: :json
    end

    def report_failure(occurrence, error: "registry timeout", attempt: occurrence["attempts"], headers: @worker_headers)
      post "/api/v1/schedule_occurrences/#{occurrence['id']}/fail", params: { attempt:, error: }, headers:, as: :json
    end

    def occurrence_record(id) = Scheduling::Occurrence.find(id)

    def outbox(event_type) = Governance::OutboxEvent.where(enterprise: @enterprise, event_type:).order(:occurred_at)

    test "people with manage rights create validated schedules; others are refused" do
      post "/api/v1/schedules", params: radar_body, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      create_schedule(radar_body, headers: @viewer_headers)
      assert_response :forbidden
      create_schedule(radar_body, headers: @worker_headers)
      assert_response :forbidden, "services never schedule work"
      create_schedule(radar_body(company_key: "nope"))
      assert_response :unprocessable_content

      {
        { cron_expression: "61 * * * *" } => /outside 0-59/,
        { cron_expression: "* * * * *" } => /more often than every 5 minutes/,
        { cron_expression: "0 9 * * MON#2" } => /unsupported value/,
        { cron_expression: "0 0 31 2 *" } => /never matches/,
        { timezone: "Mars/Olympus" } => /unknown IANA time zone/,
        { budget_limit_usd: "lots" } => /amount in USD/,
        { target: { repository_key: "../etc" } } => /repository_key/
      }.each do |overrides, message|
        create_schedule(radar_body(**overrides))
        assert_response :unprocessable_content, overrides.inspect
        assert_match message, json["detail"], overrides.inspect
      end
      create_schedule(work_order_body(budget_limit_usd: "10"))
      assert_response :unprocessable_content
      assert_match(/cannot cover one occurrence/, json["detail"])
      create_schedule(work_order_body(trigger_kind: "once", cron_expression: nil, run_at: (T0 - 1.hour).iso8601))
      assert_response :unprocessable_content
      assert_match(/must be in the future/, json["detail"])
      create_schedule(work_order_body(trigger_kind: "event", cron_expression: nil, event_type: "work_order.created"))
      assert_response :unprocessable_content
      assert_match(/Event type must be one of/, json["detail"])

      schedule = create_schedule(radar_body)
      assert_response :created
      assert_equal %w[active cron technology_radar_scan skip], schedule.values_at("status", "trigger_kind", "target_kind", "overlap_policy")
      # Monday 09:00 in Berlin is 08:00 UTC in winter and 07:00 UTC in summer.
      assert_equal "2026-12-07T08:00:00Z", schedule["next_run_at"]
      assert_equal %w[2026-12-07T08:00:00Z 2026-12-14T08:00:00Z], schedule["upcoming_runs"].first(2)
      assert_equal({ "pending" => 0, "claimed" => 0, "succeeded" => 0, "failed" => 0, "skipped" => 0, "cancelled" => 0 }, schedule["occurrence_counts"])
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "schedule.created", subject_id: schedule["id"])

      get "/api/v1/schedules"
      assert_response :unauthorized
      get "/api/v1/schedules", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/schedules", params: { company: "software", status: "active" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ schedule["id"] ], json["data"].map { _1["id"] }
      get "/api/v1/schedules", params: { status: "paused" }, headers: @viewer_headers
      assert_equal [], json["data"]

      get "/api/v1/schedules/#{schedule['id']}"
      assert_response :unauthorized
      get "/api/v1/schedules/#{schedule['id']}", headers: @nobody_headers
      assert_response :not_found, "existence is not revealed"
      get "/api/v1/schedules/#{schedule['id']}", headers: @viewer_headers
      assert_response :ok
      assert_equal "Weekly technology radar", json.dig("data", "name")
    end

    test "pause, resume, cancel and run now are audited and limited to managers" do
      schedule = create_schedule(radar_body(cron_expression: "0 * * * *", timezone: "UTC"))
      id = schedule["id"]
      %w[pause resume cancel run_now].each do |action|
        post "/api/v1/schedules/#{id}/#{action}", headers: @anon_post_headers, as: :json
        assert_response :unauthorized, action
        post "/api/v1/schedules/#{id}/#{action}", headers: @viewer_headers, as: :json
        assert_response :forbidden, action
        post "/api/v1/schedules/#{SecureRandom.uuid}/#{action}", headers: @manager_headers, as: :json
        assert_response :not_found, action
      end

      post "/api/v1/schedules/#{id}/resume", headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post "/api/v1/schedules/#{id}/pause", headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "paused", json.dig("data", "status")
      post "/api/v1/schedules/#{id}/run_now", headers: @manager_headers, as: :json
      assert_response :unprocessable_content, "paused schedules do not run"

      travel_to T0 + 3.hours + 10.minutes
      assert_equal [], claim, "paused schedules materialize nothing"
      post "/api/v1/schedules/#{id}/resume", headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal "2026-12-01T11:00:00Z", json.dig("data", "next_run_at"), "missed run times are not backfilled after resume"

      post "/api/v1/schedules/#{id}/run_now", headers: @manager_headers, as: :json
      assert_response :created
      manual = json["data"]
      assert_equal %w[manual pending], manual.values_at("trigger", "status")
      assert_match(/\Amanual:/, manual["occurrence_key"])

      post "/api/v1/schedules/#{id}/cancel", params: { reason: "Replaced by a daily scan" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal [ "cancelled", "Replaced by a daily scan", nil ], json["data"].values_at("status", "status_reason", "next_run_at")
      assert_equal "cancelled", occurrence_record(manual["id"]).status, "pending occurrences are cancelled with the schedule"
      post "/api/v1/schedules/#{id}/pause", headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post "/api/v1/schedules/#{id}/cancel", headers: @manager_headers, as: :json
      assert_response :unprocessable_content, "cancelled is terminal"
      %w[schedule.paused schedule.resumed schedule.occurrence_requested schedule.cancelled schedule.occurrence_cancelled].each do |action|
        assert Governance::AuditEvent.exists?(enterprise: @enterprise, action:), action
      end

      get "/api/v1/schedules/#{id}/occurrences"
      assert_response :unauthorized
      get "/api/v1/schedules/#{id}/occurrences", headers: @nobody_headers
      assert_response :not_found
      get "/api/v1/schedules/#{id}/occurrences", params: { per_page: 10 }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ manual["id"] ], json["data"].map { _1["id"] }
      assert_equal({ "page" => 1, "per_page" => 10, "total" => 1 }, json["meta"])
    end

    test "a due run time fires exactly once and its Work Order still needs a person or a standing policy" do
      schedule = create_schedule(work_order_body)
      assert_equal "2026-12-01T08:00:00Z", schedule["next_run_at"]

      post "/api/v1/schedule_occurrences/claim", headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post "/api/v1/schedule_occurrences/claim", headers: @manager_headers, as: :json
      assert_response :forbidden, "only workflow workers claim"
      post "/api/v1/schedule_occurrences/claim", params: { limit: 0 }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content
      assert_equal [], claim, "nothing is due yet"

      travel_to Time.utc(2026, 12, 1, 8, 0, 30)
      claimed = claim(lease_seconds: 300)
      assert_equal 1, claimed.size
      occurrence = claimed.first
      assert_equal [ "at:2026-12-01T08:00:00Z", "schedule", "claimed", 1, "20.00", "work_order_template" ],
                   occurrence.values_at("occurrence_key", "trigger", "status", "attempts", "committed_cost_usd", "target_kind")
      assert_equal [], claim, "a leased occurrence is never handed out twice"

      post "/api/v1/schedule_occurrences/#{occurrence['id']}/work_order", params: { attempt: 1 }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      fire(occurrence, headers: @manager_headers)
      assert_response :forbidden
      post "/api/v1/schedule_occurrences/#{SecureRandom.uuid}/work_order", params: { attempt: 1 }, headers: @worker_headers, as: :json
      assert_response :not_found
      fire(occurrence, attempt: 2)
      assert_response :unprocessable_content
      assert_match(/attempt 2 is stale/, json["detail"])
      fire(occurrence, headers: @other_worker_headers)
      assert_response :unprocessable_content
      assert_match(/leased by another worker/, json["detail"])

      fire(occurrence)
      assert_response :ok
      assert_equal "succeeded", json.dig("data", "status")
      work_order = WorkManagement::WorkOrder.find_by!(enterprise: @enterprise, key: json.dig("data", "work_order_key"))
      assert_equal [ "Review dependencies 2026-12-01", "ready", @manager.id ], [ work_order.title, work_order.state, work_order.requester_principal_id ]
      assert_equal "schedule:#{schedule['id']}:at:2026-12-01T08:00:00Z", work_order.idempotency_key
      assert_equal [ "pending" ], work_order.approvals.where(kind: "before_execution").pluck(:status), "scheduled work never bypasses approval"
      fire(occurrence)
      assert_response :unprocessable_content, "a fired occurrence cannot create a second Work Order"
      assert_equal 1, WorkManagement::WorkOrder.where(enterprise: @enterprise).count

      finished = outbox("schedule.occurrence_finished").last.envelope["data"]
      assert_equal [ "succeeded", work_order.id ], finished.values_at("status", "work_order_id")
      assert_equal "occurrence_succeeded", outbox("schedule.notification_raised").last.envelope.dig("data", "kind")
      assert_equal @manager.id, outbox("schedule.notification_raised").last.envelope.dig("data", "recipient_principal_id")

      get "/api/v1/schedules/#{schedule['id']}", headers: @viewer_headers
      assert_equal [ "20.00", "2026-12-02T08:00:00Z" ], json["data"].values_at("budget_committed_usd", "next_run_at")
      assert_equal 1, json.dig("data", "occurrence_counts", "succeeded")

      # A standing approval policy of another person approves the next scheduled Work Order.
      Governance::StandingApprovalPolicies.create!(company: @software, principal: @admin, expires_in_days: 30, note: "scheduled reviews",
                                                   actor: Governance::Actor.for_principal(@admin))
      travel_to Time.utc(2026, 12, 2, 8, 1, 0)
      second = claim.first
      fire(second)
      assert_response :ok
      assert_equal "approved", WorkManagement::WorkOrder.find_by!(enterprise: @enterprise, key: json.dig("data", "work_order_key")).state
    end

    test "failed attempts are retried with exponential backoff and expired leases count as attempts" do
      schedule = create_schedule(radar_body(max_attempts: 2, retry_backoff_seconds: 60))
      post "/api/v1/schedules/#{schedule['id']}/run_now", headers: @manager_headers, as: :json
      occurrence = claim(lease_seconds: 60).first
      assert_equal 1, occurrence["attempts"]

      post "/api/v1/schedule_occurrences/#{occurrence['id']}/fail", params: { attempt: 1, error: "x" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      report_failure(occurrence, headers: @manager_headers)
      assert_response :forbidden
      post "/api/v1/schedule_occurrences/#{SecureRandom.uuid}/fail", params: { attempt: 1, error: "x" }, headers: @worker_headers, as: :json
      assert_response :not_found
      report_failure(occurrence, error: " ")
      assert_response :unprocessable_content

      report_failure(occurrence, error: "registry.npmjs.org timed out")
      assert_response :ok
      assert_equal [ "pending", (T0 + 60.seconds).utc.iso8601 ], json["data"].values_at("status", "next_attempt_at")
      assert_match(/Attempt 1 failed: registry.npmjs.org timed out/, json.dig("data", "last_error"))
      report_failure(occurrence)
      assert_response :unprocessable_content, "attempt 1 was already reported"
      assert_equal [], claim, "backoff has not elapsed"

      travel_to T0 + 61.seconds
      retried = claim(lease_seconds: 60).first
      assert_equal [ occurrence["id"], 2 ], retried.values_at("id", "attempts")

      travel_to T0 + 61.seconds + 61.seconds
      assert_equal [], claim
      record = occurrence_record(occurrence["id"])
      assert_equal "failed", record.status
      assert_match(/Lease expired: attempt 2 .* No attempts left \(2\/2\)/, record.last_error)
      notification = outbox("schedule.notification_raised").last.envelope["data"]
      assert_equal %w[occurrence_failed error], notification.values_at("kind", "level")
      report_failure(retried)
      assert_response :unprocessable_content
    end

    test "overlap policies skip, queue or allow a run while the previous one is in flight" do
      ids = %w[skip queue allow].index_with do |policy|
        create_schedule(radar_body(name: "Radar #{policy}", cron_expression: "*/5 * * * *", timezone: "UTC", overlap_policy: policy, max_attempts: 1))["id"]
      end
      travel_to T0 + 5.minutes + 10.seconds
      first = claim(lease_seconds: 3600)
      assert_equal ids.values.sort, first.map { _1["schedule_id"] }.sort

      travel_to T0 + 10.minutes + 10.seconds
      second = claim(lease_seconds: 3600)
      assert_equal [ ids["allow"] ], second.map { _1["schedule_id"] }, "allow runs side by side"
      skipped = Scheduling::Occurrence.find_by!(schedule_id: ids["skip"], occurrence_key: "at:2026-12-01T07:10:00Z")
      assert_equal "skipped", skipped.status
      assert_match(/Overlap policy skip/, skipped.skip_reason)
      queued = Scheduling::Occurrence.find_by!(schedule_id: ids["queue"], occurrence_key: "at:2026-12-01T07:10:00Z")
      assert_equal "pending", queued.status, "queue waits for the running occurrence"

      running = first.find { _1["schedule_id"] == ids["queue"] }
      report_failure(running, error: "first run failed")
      assert_response :ok
      queued_claim = claim(lease_seconds: 3600)
      assert_includes queued_claim.map { _1["id"] }, queued.id, "the queued occurrence runs once the previous one is done"
    end

    test "occurrences that would exceed the schedule budget are skipped and the owner is notified" do
      schedule = create_schedule(work_order_body(trigger_kind: "cron", cron_expression: "0 0 1 1 *", overlap_policy: "allow",
                                                 target: { title: "Quarterly review", budget: { limit: "30" } },
                                                 budget_limit_usd: "50", budget_period: "day", notify_on: []))
      2.times { post "/api/v1/schedules/#{schedule['id']}/run_now", headers: @manager_headers, as: :json }
      claimed = claim
      assert_equal 1, claimed.size
      skipped = Scheduling::Occurrence.where(schedule_id: schedule["id"], status: "skipped").sole
      assert_match(/Budget exhausted: 30.0 of 50.0 USD committed this day/, skipped.skip_reason)
      assert_equal "budget_exhausted", outbox("schedule.notification_raised").last.envelope.dig("data", "kind"),
                   "budget exhaustion always notifies, whatever notify_on says"
    end

    test "event-triggered schedules fire once per matching event and never on their own Work Orders" do
      actor = Governance::Actor.for_principal(@manager)
      before, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                                  attributes: { title: "Before the schedule" }, actor:)
      WorkManagement::Lifecycle.transition!(work_order: before, event: "mark_ready", actor:)

      travel_to T0 + 1.minute
      schedule = create_schedule(work_order_body(trigger_kind: "event", cron_expression: nil, event_type: "work_order.state_changed",
                                                 event_filter: { to_state: "ready" }, overlap_policy: "allow",
                                                 target: { title: "Prepare the release notes", budget: { limit: "5" } }))
      assert_response :created
      assert_equal [ nil, [] ], [ schedule["next_run_at"], schedule["upcoming_runs"] ]

      travel_to T0 + 2.minutes
      triggering, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @manager,
                                                      attributes: { title: "Ship invoices v2" }, actor:)
      WorkManagement::Lifecycle.transition!(work_order: triggering, event: "start_clarification", actor:)
      WorkManagement::Lifecycle.transition!(work_order: triggering, event: "mark_ready", actor:)
      event = outbox("work_order.state_changed").select { _1.envelope.dig("data", "work_order_id") == triggering.id && _1.envelope.dig("data", "to_state") == "ready" }.sole

      travel_to T0 + 3.minutes
      claimed = claim
      assert_equal 1, claimed.size, "only the matching event after the schedule was created"
      assert_equal [ "event", "event:#{event.id}", event.id ], claimed.first.values_at("trigger", "occurrence_key", "trigger_event_id")
      fire(claimed.first)
      assert_response :ok
      created = WorkManagement::WorkOrder.find_by!(enterprise: @enterprise, key: json.dig("data", "work_order_key"))
      assert_equal "ready", created.state

      travel_to T0 + 4.minutes
      assert_equal [], claim, "the schedule's own Work Order becoming ready does not trigger it again"
      assert_equal 1, Scheduling::Occurrence.where(schedule_id: schedule["id"]).count
    end

    test "a one-time schedule completes after its occurrence and missed cron runs fire once with a notification" do
      once = create_schedule(work_order_body(name: "One-off audit", trigger_kind: "once", cron_expression: nil, run_at: (T0 + 30.minutes).iso8601))
      assert_equal [ (T0 + 30.minutes).iso8601 ], once["upcoming_runs"]
      hourly = create_schedule(radar_body(name: "Hourly radar", cron_expression: "0 * * * *", timezone: "UTC"))

      travel_to T0 + 5.hours + 1.minute
      claimed = claim
      assert_equal 2, claimed.size
      radar = claimed.find { _1["schedule_id"] == hourly["id"] }
      assert_equal "at:2026-12-01T12:00:00Z", radar["occurrence_key"], "only the latest missed run time fires"
      missed = outbox("schedule.notification_raised").map { _1.envelope["data"] }.find { _1["kind"] == "runs_missed" }
      assert_match(/4 run time\(s\) between 2026-12-01T08:00:00Z and 2026-12-01T12:00:00Z/, missed["message"])

      fire(claimed.find { _1["schedule_id"] == once["id"] })
      assert_response :ok
      get "/api/v1/schedules/#{once['id']}", headers: @viewer_headers
      assert_equal [ "completed", nil, [] ], json["data"].values_at("status", "next_run_at", "upcoming_runs")
    end

    test "occurrences are skipped when the schedule owner can no longer manage the company" do
      schedule = create_schedule(radar_body)
      post "/api/v1/schedules/#{schedule['id']}/run_now", headers: @manager_headers, as: :json
      @manager.active_grants.each { _1.update!(revoked_at: Time.current) }

      assert_equal [], claim
      skipped = Scheduling::Occurrence.where(schedule_id: schedule["id"]).sole
      assert_equal "skipped", skipped.status
      assert_match(/can no longer manage/, skipped.skip_reason)
      assert_equal "owner_unauthorized", outbox("schedule.notification_raised").last.envelope.dig("data", "kind")
    end
  end
end
