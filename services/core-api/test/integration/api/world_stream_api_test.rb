require "test_helper"

module Api
  class WorldStreamApiTest < ActionDispatch::IntegrationTest
    STREAM_SETTINGS = %i[max_duration poll_interval full_refresh_interval heartbeat_interval reconnect_delay_ms].freeze

    setup do
      @saved_settings = STREAM_SETTINGS.index_with { V1::WorldStreamsController.public_send(_1) }
      V1::WorldStreamsController.max_duration = 0.3
      V1::WorldStreamsController.poll_interval = 0.05
      V1::WorldStreamsController.full_refresh_interval = 30
      V1::WorldStreamsController.heartbeat_interval = 15
      V1::WorldStreamsController.reconnect_delay_ms = 3_000

      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
    end

    teardown do
      @saved_settings.each { |name, value| V1::WorldStreamsController.public_send("#{name}=", value) }
    end

    test "rejects anonymous, unauthorized and invalid stream requests like the REST projection" do
      get "/api/v1/world/stream"
      assert_response :unauthorized
      get "/api/v1/world/stream", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/world/stream", params: { staleness_threshold_seconds: 1 }, headers: @viewer_headers
      assert_response :unprocessable_content
      get "/api/v1/world/stream", params: { staleness_threshold_seconds: "soon" }, headers: @viewer_headers
      assert_response :unprocessable_content
    end

    test "first event carries exactly the REST projection and unchanged state is not re-sent" do
      get "/api/v1/world/projection", headers: @viewer_headers
      assert_response :ok
      rest = json["data"]

      get "/api/v1/world/stream", headers: @viewer_headers
      assert_response :ok
      assert_equal "text/event-stream", response.media_type
      assert_includes response.headers["Cache-Control"], "no-cache"
      assert_includes response.body, "retry: 3000"

      events = projection_events(response.body)
      assert_equal 1, events.size, "an unchanged projection must be sent once per connection"
      streamed = events.first.fetch("data")
      assert_equal rest.except("projected_at"), streamed.except("projected_at")
      assert streamed["agents"].all? { _1["operational_state"] == "no_activity_recorded" && _1["visual_state"] == "idle" }
    end

    test "streams recorded activity only, with the outbox cursor as the event id" do
      actor = Governance::Actor.for_principal(@admin)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
      work_order, = WorkManagement::Lifecycle.create!(
        enterprise: @enterprise, company: @software, requester_principal: @admin,
        attributes: { title: "Streamed run" }, actor:
      )
      run = Execution::RunOrchestrator.start!(
        enterprise: @enterprise, work_order:, agent:, execution_backend: backend,
        actor:, standards_lock_digest: SAMPLE_LOCK_DIGEST
      )

      get "/api/v1/world/stream", headers: @viewer_headers
      assert_response :ok
      ids = response.body.scan(/^id: (.+)$/).flatten
      projection = projection_events(response.body).first.fetch("data")
      assert_equal [ projection["stream_cursor"] ], ids

      states = projection["agents"].index_by { _1["agent_id"] }
      assert_equal "running", states.fetch(agent.id)["operational_state"]
      assert_equal run.id, states.fetch(agent.id)["active_execution_id"]
      others = projection["agents"].reject { _1["agent_id"] == agent.id }
      assert others.all? { _1["operational_state"] == "no_activity_recorded" }
    end

    test "sends a new event when the projection changes and heartbeats while idle" do
      V1::WorldStreamsController.full_refresh_interval = 0
      V1::WorldStreamsController.heartbeat_interval = 0.1
      builder = World::ProjectionBuilder.singleton_class
      original = World::ProjectionBuilder.method(:build_projection)
      calls = 0
      builder.send(:define_method, :build_projection) do |**kwargs|
        calls += 1
        # From the third build on, a different staleness threshold changes the document.
        original.call(**kwargs, staleness_threshold_seconds: calls >= 3 ? 300 : 120)
      end

      begin
        get "/api/v1/world/stream", headers: @viewer_headers
      ensure
        builder.send(:define_method, :build_projection, original.to_proc)
      end

      assert_response :ok
      thresholds = projection_events(response.body).map { _1.dig("data", "staleness_threshold_seconds") }
      assert_operator calls, :>=, 3
      assert_equal [ 120, 300 ], thresholds
      assert_includes response.body, ": heartbeat"
    end

    private

    def projection_events(body)
      body.split("\n\n").filter_map do |chunk|
        lines = chunk.lines.map(&:chomp)
        next unless lines.include?("event: projection")

        JSON.parse(lines.filter_map { _1.delete_prefix("data: ") if _1.start_with?("data: ") }.join("\n"))
      end
    end
  end
end
