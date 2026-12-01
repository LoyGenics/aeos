require "test_helper"
require "rake"

module Identity
  # Operator tasks used by docs/runbooks/OPERATIONS.md on a deployed core-api.
  class OperatorTasksTest < ActiveSupport::TestCase
    setup do
      Rails.application.load_tasks if Rake::Task.tasks.none? { _1.name == "aeos:tokens:revoke" }
      @enterprise = build_small_enterprise
      @admin = create_human(@enterprise, email: "ops-admin@example.test", grants: [ [ :enterprise_admin, nil ] ])
    end

    test "provision writes the worker env file to ENV_FILE with mode 0600 and never prints the token" do
      Dir.mktmpdir do |dir|
        file = File.join(dir, "nested", "workflow-worker.env")
        output = run_task("aeos:workflow_worker:provision", "ENV_FILE" => file, "CORE_API_URL" => "https://aeos.example.test")

        lines = File.readlines(file, chomp: true)
        token = lines.find { _1.start_with?("AEOS_API_TOKEN=") }.delete_prefix("AEOS_API_TOKEN=")
        assert_includes lines, "AEOS_CORE_API_URL=https://aeos.example.test"
        assert_equal 0o600, File.stat(file).mode & 0o777
        assert ApiToken.authenticate(token)&.principal&.service?
        assert_not_includes output, token
        assert_includes output, file
      end
    end

    test "re-provisioning rotates: the previous worker token stops working" do
      Dir.mktmpdir do |dir|
        file = File.join(dir, "workflow-worker.env")
        run_task("aeos:workflow_worker:provision", "ENV_FILE" => file)
        first = File.read(file)[/AEOS_API_TOKEN=(\S+)/, 1]
        run_task("aeos:workflow_worker:provision", "ENV_FILE" => file)
        second = File.read(file)[/AEOS_API_TOKEN=(\S+)/, 1]

        assert_nil ApiToken.authenticate(first)
        assert ApiToken.authenticate(second)
      end
    end

    test "an unwritable ENV_FILE fails before rotating, so the worker's current token keeps working" do
      Dir.mktmpdir do |dir|
        file = File.join(dir, "workflow-worker.env")
        run_task("aeos:workflow_worker:provision", "ENV_FILE" => file)
        current = File.read(file)[/AEOS_API_TOKEN=(\S+)/, 1]
        locked = File.join(dir, "locked")
        Dir.mkdir(locked, 0o500)

        assert_raises(Errno::EACCES) { run_task("aeos:workflow_worker:provision", "ENV_FILE" => File.join(locked, "worker.env")) }
        assert ApiToken.authenticate(current), "a failed write must not revoke the token in use"
        assert_equal 1, ApiToken.where(name: "workflow-worker").count
      ensure
        FileUtils.chmod(0o700, locked) if locked
      end
    end

    test "revoke by prefix revokes exactly that token and records an audit event with the reason" do
      kept, kept_plaintext = ApiToken.issue!(principal: @admin, name: "laptop")
      token, plaintext = ApiToken.issue!(principal: @admin, name: "ci")

      output = run_task("aeos:tokens:revoke", "PREFIX" => token.token_prefix, "REASON" => "leaked in a log")

      assert_match(/Revoked #{Regexp.escape(token.token_prefix)}/, output)
      assert_nil ApiToken.authenticate(plaintext)
      assert_equal kept, ApiToken.authenticate(kept_plaintext)
      event = Governance::AuditEvent.find_by!(enterprise: @enterprise, action: "identity.api_token_revoked", subject_id: token.id)
      assert_equal "leaked in a log", event.data["reason"]
      assert_equal "system", event.actor_type
      assert ApiToken.exists?(token.id), "revoked tokens are kept as history"
    end

    test "revoke by email and name leaves the principal's other tokens working" do
      _, laptop = ApiToken.issue!(principal: @admin, name: "laptop")
      _, ci_one = ApiToken.issue!(principal: @admin, name: "ci")
      _, ci_two = ApiToken.issue!(principal: @admin, name: "ci")

      run_task("aeos:tokens:revoke", "EMAIL" => @admin.email.upcase, "NAME" => "ci")

      assert_nil ApiToken.authenticate(ci_one)
      assert_nil ApiToken.authenticate(ci_two)
      assert ApiToken.authenticate(laptop)
    end

    test "revoke refuses when nothing matches and never reaches another enterprise" do
      other = import_blueprint(modified_blueprint { _1.fetch("enterprise")["key"] = "other" }).blueprint_import.enterprise
      outsider = create_human(other, email: "outsider@example.test")
      token, plaintext = ApiToken.issue!(principal: outsider, name: "cli")

      error = assert_raises(SystemExit) { run_task("aeos:tokens:revoke", "PREFIX" => token.token_prefix) }
      assert_equal 1, error.status
      assert ApiToken.authenticate(plaintext)
      assert_raises(SystemExit) { run_task("aeos:tokens:revoke", "PREFIX" => nil, "EMAIL" => nil, "PRINCIPAL_ID" => nil) }
    end

    private

    def run_task(name, env)
      env = { "AEOS_ENTERPRISE" => @enterprise.key, "PREFIX" => nil, "EMAIL" => nil, "PRINCIPAL_ID" => nil, "NAME" => nil, "REASON" => nil }.merge(env)
      previous = env.keys.index_with { ENV[_1] }
      env.each { |key, value| ENV[key] = value }
      task = Rake::Task[name]
      task.reenable
      out, err = capture_io { task.invoke }
      out + err
    ensure
      previous&.each { |key, value| ENV[key] = value }
    end
  end
end
