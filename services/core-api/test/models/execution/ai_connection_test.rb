require "test_helper"

module Execution
  class AiConnectionTest < ActiveSupport::TestCase
    setup do
      @enterprise = build_small_enterprise
      @software = Organizations::Company.find_by!(enterprise: @enterprise, key: "software")
      @admin = create_human(@enterprise, email: "admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
    end

    def build(**attributes)
      AiConnection.new(enterprise: @enterprise, created_by: @admin, cost_company: @software, key: "conn", display_name: "Conn",
                       provider: "google", auth_method: "official_cli_login", credential_ref: "cli:gemini",
                       capabilities: %w[coding_agent_session], **attributes)
    end

    test "each auth method takes only its kind of credential reference" do
      assert build.valid?
      assert build(auth_method: "api_key_env", credential_ref: "env:GEMINI_API_KEY").valid?
      assert build(auth_method: "local_model", credential_ref: nil).valid?
      assert build(auth_method: "byor", credential_ref: nil).valid?
      assert build(auth_method: "oauth_via_official_tool", credential_ref: "keychain:aeos/google-workspace").valid?
      refute build(auth_method: "api_key_env", credential_ref: "keychain:openai").valid?
      refute build(auth_method: "official_cli_login", credential_ref: nil).valid?
      refute build(auth_method: "local_model", credential_ref: "env:OLLAMA_HOST").valid?
      refute build(auth_method: "api_key_env", credential_ref: "env:lowercase").valid?
      refute build(credential_ref: "cli:codex --api-key=x").valid?
      assert build(auth_method: "api_key_env", credential_ref: "env:AEOS_OPENAI_PRODUCTION_PRIMARY_API_KEY_2026").valid?, "long variable names are fine"
    end

    test "the database refuses non-reference credentials even when validations are skipped" do
      connection = build
      connection.save!
      { credential_ref: "AIzaSyD-abcdefghijklmnopqrstuvwxyz012345", status: "retired" }.each do |column, value|
        error = assert_raises(ActiveRecord::CheckViolation) do
          AiConnection.transaction(requires_new: true) { connection.update_columns(column => value) }
        end
        assert_match(/ai_connections_(credential_ref_is_reference|api_key_env|retirement_complete)/, error.message)
      end
    end

    test "connections are never deleted" do
      connection = build
      connection.save!
      assert_not connection.destroy
      assert AiConnection.exists?(connection.id)
    end

    test "model defaults name declared capabilities and pricing is a decimal string" do
      refute build(model_defaults: { "vision" => "gemini-3-pro" }).valid?
      refute build(model_defaults: { "coding_agent_session" => "rm -rf /" }).valid?
      assert build(model_defaults: { "coding_agent_session" => "gemini-3-pro" }).valid?
      refute build(pricing: { "input_per_mtok_usd" => 1.25 }).valid?
      refute build(pricing: { "surprise" => "1" }).valid?
      assert build(pricing: { "input_per_mtok_usd" => "1.25", "output_per_mtok_usd" => "10" }).valid?
    end
  end
end
