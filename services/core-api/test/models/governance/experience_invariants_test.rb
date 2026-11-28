require "test_helper"

module Governance
  # Parity suite for Aeos::ExperienceInvariants against the language-neutral
  # experience fixtures in packages/contracts (ADR-0012). Mirrors
  # packages/contracts/test/experience.test.ts so Ruby and TypeScript never
  # diverge on any invariant code.
  class ExperienceInvariantsTest < ActiveSupport::TestCase
    CONTRACTS = Rails.configuration.x.aeos.contracts_path
    EXAMPLES = CONTRACTS.join("examples")

    def self.json_files(dir)
      Dir[dir.join("*.json")].reject { |path| File.basename(path) == "expected.json" }.sort
    end

    def self.read_json(path)
      JSON.parse(File.read(path))
    end

    def codes_of(problems)
      problems.map(&:code).uniq.sort
    end

    test "valid impact-prediction.v1 fixtures satisfy all invariants" do
      files = self.class.json_files(EXAMPLES.join("impact-prediction.v1"))
      assert_not_empty files

      files.each do |file|
        prediction = self.class.read_json(file)
        assert_equal [], Aeos::ExperienceInvariants.check_prediction(prediction), File.basename(file)
        assert_equal prediction["seal"]["digest"], Aeos::ExperienceInvariants.seal_digest(prediction), File.basename(file)
      end
    end

    test "valid execution-metadata.v1 fixtures satisfy all invariants" do
      files = self.class.json_files(EXAMPLES.join("execution-metadata.v1"))
      assert_not_empty files

      files.each do |file|
        metadata = self.class.read_json(file)
        assert_equal [], Aeos::ExperienceInvariants.check_execution_metadata(metadata), File.basename(file)
      end
    end

    test "valid experience-episode.v1 fixtures satisfy all invariants" do
      predictions = self.class.json_files(EXAMPLES.join("impact-prediction.v1")).map { |path| self.class.read_json(path) }
      metadata = self.class.json_files(EXAMPLES.join("execution-metadata.v1")).map { |path| self.class.read_json(path) }
      files = self.class.json_files(EXAMPLES.join("experience-episode.v1"))
      assert_not_empty files

      files.each do |file|
        episode = self.class.read_json(file)
        assert_equal [], Aeos::ExperienceInvariants.check_episode(episode, predictions:, metadata:), File.basename(file)
        assert_equal episode["seal"]["digest"], Aeos::ExperienceInvariants.seal_digest(episode), File.basename(file)
      end
    end

    test "valid experiment-manifest.v1 fixtures have valid canonical JSON seals" do
      files = self.class.json_files(EXAMPLES.join("experiment-manifest.v1"))
      assert_not_empty files

      files.each do |file|
        manifest = self.class.read_json(file)
        assert_equal manifest["seal"]["digest"], Aeos::ExperienceInvariants.seal_digest(manifest), File.basename(file)
      end
    end

    test "scan_secrets detects all 13 credential patterns and object keys while allowing redacted values" do
      samples = {
        "anthropic_api_key" => "sk-ant-api03-1234567890abcdef",
        "openai_api_key" => "sk-proj-1234567890abcdefghij",
        "github_token" => "ghp_1234567890abcdefghijklmnopqrstuv",
        "slack_token" => "xoxb-1234567890-abcdef",
        "aws_access_key" => "AKIAIOSFODNN7EXAMPLE",
        "jwt" => "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.abcdefghijklmno",
        "bearer_token" => "Bearer abcdefghijklmnop123456==",
        "private_key" => "-----BEGIN RSA PRIVATE KEY-----",
        "url_userinfo" => "https://user:pass@example.test/repo",
        "url_token_parameter" => "https://example.test/hook?access_token=abc123",
        "credential_assignment" => "API_SECRET=supersecretvalue",
        "password_assignment" => "password=hunter2",
        "aeos_api_token" => "aeos_123456789ABCDEFGHJKLMNPQ"
      }

      assert_equal 13, Aeos::ExperienceInvariants::SECRET_PATTERNS.size
      samples.each do |name, sample|
        problems = Aeos::ExperienceInvariants.scan_secrets({ "field" => sample }, "doc")
        assert_includes codes_of(problems), "secret.detected", "expected #{name} to be detected"
        assert problems.any? { |problem| problem.message.include?(name) }, "expected message mentioning #{name}: #{problems.map(&:message)}"
      end

      key_problems = Aeos::ExperienceInvariants.scan_secrets({ "AKIAIOSFODNN7EXAMPLE" => "ok" }, "doc")
      assert_equal [ "secret.detected" ], codes_of(key_problems)
      assert_includes key_problems.first.message, "#key"

      assert_equal [], Aeos::ExperienceInvariants.scan_secrets({ "env" => "ANTHROPIC_API_KEY=[REDACTED]" }, "doc")
    end

    %w[impact-prediction.v1 execution-metadata.v1 experience-episode.v1].each do |stem|
      dir = EXAMPLES.join("invariant-violations", stem)
      expected = read_json(dir.join("expected.json"))

      test "#{stem}: expected.json lists exactly the fixture files" do
        actual_files = self.class.json_files(dir).map { |path| File.basename(path) }.sort
        assert_equal expected.keys.sort, actual_files
      end

      json_files(dir).each do |file|
        filename = File.basename(file)
        test "invariant violation #{stem}: #{filename}" do
          fixture = self.class.read_json(file)
          problems = case stem
          when "impact-prediction.v1"
            Aeos::ExperienceInvariants.check_prediction(fixture.fetch("prediction"))
          when "execution-metadata.v1"
            Aeos::ExperienceInvariants.check_execution_metadata(fixture.fetch("metadata"))
          when "experience-episode.v1"
            Aeos::ExperienceInvariants.check_episode(
              fixture.fetch("episode"),
              predictions: fixture.fetch("predictions"),
              metadata: fixture.fetch("metadata")
            )
          end

          assert_equal expected.fetch(filename).sort, codes_of(problems), problems.map(&:message).join("\n")
        end
      end
    end
  end
end
