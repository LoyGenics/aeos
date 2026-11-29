require "test_helper"

module Api
  class AiConnectionsApiTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
      @manager = create_human(@enterprise, email: "manager@example.test", grants: [ [ :company_manager, "software" ] ])
      @viewer = create_human(@enterprise, email: "viewer@example.test", grants: [ [ :viewer, "software" ] ])
      @nobody = create_human(@enterprise, email: "nobody@example.test")
      worker = Identity::ServiceProvisioner.provision!(enterprise: @enterprise, display_name: "Worker", company_keys: [ "software" ],
                                                       token_name: "workflow-worker", actor: system_actor)
      @admin_headers = bearer(Identity::ApiToken.issue!(principal: @admin, name: "admin").last)
      @manager_headers = bearer(Identity::ApiToken.issue!(principal: @manager, name: "manager").last)
      @viewer_headers = bearer(Identity::ApiToken.issue!(principal: @viewer, name: "viewer").last)
      @nobody_headers = bearer(Identity::ApiToken.issue!(principal: @nobody, name: "nobody").last)
      @worker_headers = bearer(worker.plaintext)
      @anon_post_headers = { "X-CSRF-Token" => csrf_token }
      @backend = Execution::Backend.create!(enterprise: @enterprise, descriptor: build_backend_descriptor)
    end

    def connection_body(**overrides)
      {
        key: "openai-api-primary", display_name: "OpenAI API (primary key)", provider: "openai", auth_method: "api_key_env",
        credential_ref: "env:OPENAI_API_KEY", capabilities: %w[structured_text vision], cost_company_key: "software",
        execution_backend_key: @backend.key, model_defaults: { structured_text: "gpt-5.1" }, data_residency: "us",
        max_data_classification: "confidential", max_risk: "medium", billing_mode: "metered_api",
        pricing: { input_per_mtok_usd: "1.25", output_per_mtok_usd: "10" }
      }.merge(overrides)
    end

    def create_connection(headers: @manager_headers, **overrides)
      post "/api/v1/ai_connections", params: connection_body(**overrides), headers:, as: :json
    end

    test "managers create connections that hold credential references, never secrets" do
      create_connection(headers: @anon_post_headers)
      assert_response :unauthorized
      create_connection(headers: @viewer_headers)
      assert_response :forbidden
      create_connection(headers: @worker_headers)
      assert_response :forbidden, "services never configure connections"
      create_connection(cost_company_key: "nope")
      assert_response :unprocessable_content
      create_connection(cost_company_key: "media")
      assert_response :forbidden, "a software manager cannot attribute cost to media"
      create_connection(credential_ref: "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789ABCD")
      assert_response :unprocessable_content
      assert_match(/reference/, json["detail"])
      create_connection(credential_ref: "keychain:sk-ant-api03-abcdefghijklmnopqrstuvwxyz", auth_method: "oauth_via_official_tool")
      assert_response :unprocessable_content
      assert_match(/looks like a secret/, json["detail"])
      create_connection(credential_ref: "cli:codex")
      assert_response :unprocessable_content, "an API key connection must name an environment variable"
      create_connection(capabilities: %w[telepathy])
      assert_response :unprocessable_content
      create_connection(execution_backend_key: "not-registered")
      assert_response :unprocessable_content

      create_connection
      assert_response :created
      data = json["data"]
      assert_equal [ "openai-api-primary", "env:OPENAI_API_KEY", "active", "unknown", "deterministic-local-runner" ],
                   data.values_at("key", "credential_ref", "status", "health_status", "execution_backend_key")
      assert_equal({ "window_days" => 90, "completed" => 0, "unsuccessful" => 0 }, data["backend_performance"])
      assert_equal({ "input_per_mtok_usd" => "1.25", "output_per_mtok_usd" => "10" }, data["pricing"])
      event = Governance::AuditEvent.find_by!(enterprise: @enterprise, action: "ai_connection.created")
      assert_equal "env:OPENAI_API_KEY", event.data["credential_ref"]

      create_connection
      assert_response :unprocessable_content, "keys are unique per enterprise"

      create_connection(key: "codex-chatgpt-login", provider: "openai", auth_method: "official_cli_login", credential_ref: "cli:codex",
                        capabilities: %w[coding_agent_session structured_text], model_defaults: {}, billing_mode: "subscription", pricing: {},
                        execution_backend_key: nil, headers: @admin_headers)
      assert_response :created
      assert_nil json.dig("data", "backend_performance")
    end

    test "connections are listed and shown only for visible companies" do
      create_connection
      Execution::AiConnections.create!(enterprise: @enterprise, principal: @admin, actor: system_actor,
                                       attributes: connection_body(key: "media-elevenlabs", provider: "elevenlabs", credential_ref: "env:ELEVENLABS_API_KEY",
                                                                   capabilities: %w[speech_synthesis], model_defaults: {}, cost_company_key: "media",
                                                                   execution_backend_key: nil))

      get "/api/v1/ai_connections"
      assert_response :unauthorized
      get "/api/v1/ai_connections", headers: @nobody_headers
      assert_response :forbidden
      get "/api/v1/ai_connections", headers: @viewer_headers
      assert_response :ok
      assert_equal [ "openai-api-primary" ], json["data"].map { _1["key"] }
      get "/api/v1/ai_connections", headers: @admin_headers, params: { status: "active" }
      assert_response :ok
      assert_equal %w[media-elevenlabs openai-api-primary], json["data"].map { _1["key"] }

      get "/api/v1/ai_connections/openai-api-primary"
      assert_response :unauthorized
      get "/api/v1/ai_connections/openai-api-primary", headers: @viewer_headers
      assert_response :ok
      assert_equal "software", json.dig("data", "cost_company", "key")
      get "/api/v1/ai_connections/media-elevenlabs", headers: @viewer_headers
      assert_response :not_found
    end

    test "recorded runs on the bound backend show up as backend performance" do
      create_connection
      wo, = WorkManagement::Lifecycle.create!(enterprise: @enterprise, company: @software, requester_principal: @admin,
                                              attributes: { title: "Performance", risk: { "classification" => "low" } }, actor: system_actor)
      agent = Workforce::Agent.find_by!(enterprise: @enterprise, handle: "software.product.business-analyst")
      run = Execution::RunOrchestrator.start!(enterprise: @enterprise, work_order: wo, agent:, execution_backend: @backend,
                                              actor: system_actor, standards_lock_digest: SAMPLE_LOCK_DIGEST)
      Execution::RunOrchestrator.complete!(agent_run: run, status: "completed", execution_metadata: build_execution_metadata(agent_run: run), actor: system_actor)

      get "/api/v1/ai_connections/openai-api-primary", headers: @viewer_headers
      assert_response :ok
      assert_equal({ "window_days" => 90, "completed" => 1, "unsuccessful" => 0 }, json.dig("data", "backend_performance"))
    end

    test "people who manage the cost company change settings; key and auth method stay fixed" do
      create_connection
      path = "/api/v1/ai_connections/openai-api-primary"

      patch path, params: { display_name: "x" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      patch path, params: { display_name: "x" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      patch path, params: { display_name: "x" }, headers: @worker_headers, as: :json
      assert_response :forbidden
      patch "/api/v1/ai_connections/missing", params: { display_name: "x" }, headers: @manager_headers, as: :json
      assert_response :not_found
      patch path, params: { model_defaults: { embedding: "text-embedding-3" } }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content, "a model default needs a declared capability"
      patch path, params: { cost_company_key: "media" }, headers: @manager_headers, as: :json
      assert_response :forbidden

      patch path, params: { display_name: "OpenAI API", capabilities: %w[structured_text vision embedding], auth_method: "byor",
                            credential_ref: "env:OPENAI_API_KEY_ROTATED", max_risk: "high" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal [ "OpenAI API", "api_key_env", "env:OPENAI_API_KEY_ROTATED", "high" ],
                   json["data"].values_at("display_name", "auth_method", "credential_ref", "max_risk")
      event = Governance::AuditEvent.where(enterprise: @enterprise, action: "ai_connection.updated").last
      assert_equal({ "from" => "env:OPENAI_API_KEY", "to" => "env:OPENAI_API_KEY_ROTATED" }, event.data.dig("changes", "credential_ref"))
    end

    test "the workflow worker reports health and quota; only status changes become audit history" do
      create_connection
      path = "/api/v1/ai_connections/openai-api-primary/health"

      post path, params: { health_status: "healthy" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post path, params: { health_status: "healthy" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/ai_connections/missing/health", params: { health_status: "healthy" }, headers: @worker_headers, as: :json
      assert_response :not_found
      post path, params: { health_status: "fantastic" }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content

      post path, params: { health_status: "healthy", detail: "probe ok", quota_status: "limited", quota_detail: "80% of monthly budget",
                           quota_resets_at: "2026-12-01T00:00:00Z" }, headers: @worker_headers, as: :json
      assert_response :ok
      assert_equal [ "healthy", "probe ok", "limited", "2026-12-01T00:00:00Z" ], json["data"].values_at("health_status", "health_detail", "quota_status", "quota_resets_at")
      post path, params: { health_status: "healthy", detail: "probe ok again" }, headers: @worker_headers, as: :json
      assert_response :ok
      assert_equal "limited", json.dig("data", "quota_status"), "quota stays when not reported"
      assert_equal 1, Governance::AuditEvent.where(enterprise: @enterprise, action: "ai_connection.health_changed").count
    end

    test "connections are retired with a reason, kept, and frozen afterwards" do
      create_connection
      path = "/api/v1/ai_connections/openai-api-primary/retire"

      post path, params: { reason: "rotated" }, headers: @anon_post_headers, as: :json
      assert_response :unauthorized
      post path, params: { reason: "rotated" }, headers: @viewer_headers, as: :json
      assert_response :forbidden
      post "/api/v1/ai_connections/missing/retire", params: { reason: "rotated" }, headers: @manager_headers, as: :json
      assert_response :not_found
      post path, params: { reason: " " }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content

      post path, params: { reason: "Key rotated into a new connection" }, headers: @manager_headers, as: :json
      assert_response :ok
      assert_equal [ "retired", "Key rotated into a new connection", @manager.id ], json["data"].values_at("status", "retirement_reason", "retired_by_principal_id")

      post path, params: { reason: "again" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      patch "/api/v1/ai_connections/openai-api-primary", params: { display_name: "zombie" }, headers: @manager_headers, as: :json
      assert_response :unprocessable_content
      post "/api/v1/ai_connections/openai-api-primary/health", params: { health_status: "healthy" }, headers: @worker_headers, as: :json
      assert_response :unprocessable_content

      get "/api/v1/ai_connections", params: { status: "retired" }, headers: @viewer_headers
      assert_response :ok
      assert_equal [ "openai-api-primary" ], json["data"].map { _1["key"] }
      assert Governance::AuditEvent.exists?(enterprise: @enterprise, action: "ai_connection.retired")
    end
  end
end
