require "test_helper"

module Api
  class SessionsTest < ActionDispatch::IntegrationTest
    setup do
      @enterprise = build_small_enterprise
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
    end

    test "protected endpoints require authentication" do
      get "/api/v1/enterprise"
      assert_response :unauthorized
      assert_equal "application/problem+json", response.media_type
      assert_equal "urn:aeos:problem:authentication-required", json["type"]
    end

    test "sign-in requires a CSRF token" do
      post "/api/v1/session", params: { email: @admin.email, password: TEST_PASSWORD }, as: :json
      assert_response :forbidden
      assert_equal "urn:aeos:problem:csrf-token-invalid", json["type"]
    end

    test "cross-origin sign-in is rejected even with a token" do
      token = csrf_token
      post "/api/v1/session", params: { email: @admin.email, password: TEST_PASSWORD }, as: :json,
                              headers: { "X-CSRF-Token" => token, "Origin" => "https://attacker.example" }
      assert_response :forbidden
    end

    test "an invalid bearer header does not bypass CSRF on sign-in" do
      post "/api/v1/session", params: { email: @admin.email, password: TEST_PASSWORD }, as: :json,
                              headers: bearer("aeos_forged-token")
      assert_response :forbidden
      assert_equal "urn:aeos:problem:csrf-token-invalid", json["type"]
    end

    test "sign-in with valid credentials starts a server-side session" do
      body = sign_in(@admin.email)

      assert_equal "human", body.dig("principal", "kind")
      assert_equal [ { "role" => "enterprise_admin", "scope_type" => "enterprise", "scope_key" => "test-ent" } ], body["grants"]
      assert body["csrf_token"].present?
      assert_equal 1, Identity::Session.active.where(principal: @admin).count
      assert Governance::AuditEvent.exists?(action: "identity.session_started", actor_principal_id: @admin.id)

      get "/api/v1/session"
      assert_response :ok
      assert_equal @admin.id, json.dig("principal", "id")
    end

    test "sign-in rejects wrong passwords and non-human principals" do
      post "/api/v1/session", params: { email: @admin.email, password: "wrong-password-123" }, headers: { "X-CSRF-Token" => csrf_token }, as: :json
      assert_response :unauthorized
      assert_equal "urn:aeos:problem:invalid-credentials", json["type"]

      post "/api/v1/session", params: { email: "", password: "" }, headers: { "X-CSRF-Token" => csrf_token }, as: :json
      assert_response :unprocessable_content
    end

    test "the session is reset on sign-in, so pre-login CSRF tokens stop working" do
      stale = csrf_token
      sign_in(@admin.email)

      delete "/api/v1/session", headers: { "X-CSRF-Token" => stale }
      assert_response :forbidden
    end

    test "sign-out revokes the server-side session" do
      body = sign_in(@admin.email)
      delete "/api/v1/session", headers: { "X-CSRF-Token" => body["csrf_token"] }
      assert_response :no_content
      assert Identity::Session.where(principal: @admin).all? { _1.revoked_at.present? }

      get "/api/v1/session"
      assert_response :unauthorized
    end

    test "expired or revoked sessions are rejected" do
      sign_in(@admin.email)
      Identity::Session.where(principal: @admin).update_all(expires_at: 1.minute.ago)

      get "/api/v1/enterprise"
      assert_response :unauthorized
    end

    test "disabled principals cannot use existing sessions" do
      sign_in(@admin.email)
      @admin.update!(status: "disabled")

      get "/api/v1/enterprise"
      assert_response :unauthorized
    end

    test "bearer tokens authenticate without cookies or CSRF and can be revoked" do
      token, plaintext = Identity::ApiToken.issue!(principal: @admin, name: "ci")

      get "/api/v1/enterprise", headers: bearer(plaintext)
      assert_response :ok
      assert token.reload.last_used_at.present?
      assert_not_equal plaintext, token.token_digest, "only the digest is stored"

      token.revoke!
      get "/api/v1/enterprise", headers: bearer(plaintext)
      assert_response :unauthorized

      get "/api/v1/enterprise", headers: bearer("aeos_not-a-real-token")
      assert_response :unauthorized
    end

    test "sign-in is rate limited" do
      token = csrf_token
      10.times do
        post "/api/v1/session", params: { email: @admin.email, password: "wrong-password-123" }, headers: { "X-CSRF-Token" => token }, as: :json
        assert_response :unauthorized
      end
      post "/api/v1/session", params: { email: @admin.email, password: "wrong-password-123" }, headers: { "X-CSRF-Token" => token }, as: :json
      assert_response :too_many_requests
      assert_equal "urn:aeos:problem:rate-limited", json["type"]
      assert_equal "180", response.headers["Retry-After"]
    end
  end
end
