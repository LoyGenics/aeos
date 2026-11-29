require "test_helper"

module Governance
  # The same JSON Schemas are evaluated by Ajv (TypeScript) and json_schemer
  # (Ruby). Every example in packages/contracts must be classified identically
  # by both, or a producer in one language could emit what a consumer in the
  # other rejects. The TypeScript side is covered by packages/contracts tests.
  class ContractCompatibilityTest < ActiveSupport::TestCase
    CONTRACTS = Rails.configuration.x.aeos.contracts_path

    def self.schema_for(stem)
      Dir[CONTRACTS.join("schemas/**/#{stem}.schema.json")].first&.delete_prefix("#{CONTRACTS.join('schemas')}/")
    end

    NON_SCHEMA_DIRS = %w[invalid invariant-violations].freeze

    def self.example_files(dir)
      Dir[File.join(dir, "*.json")].reject { File.basename(_1) == "expected.json" }
    end

    Dir[CONTRACTS.join("examples/*")].select { File.directory?(_1) && !NON_SCHEMA_DIRS.include?(File.basename(_1)) }.each do |dir|
      stem = File.basename(dir)
      test "valid #{stem} examples pass in Ruby" do
        schema = Aeos::Contracts.schema(self.class.schema_for(stem))
        self.class.example_files(dir).each do |file|
          errors = schema.validate(JSON.parse(File.read(file))).map { _1["error"] }
          assert_empty errors, "#{stem}/#{File.basename(file)}"
        end
      end
    end

    Dir[CONTRACTS.join("examples/invalid/*")].each do |dir|
      stem = File.basename(dir)
      test "invalid #{stem} examples are rejected in Ruby" do
        schema = Aeos::Contracts.schema(self.class.schema_for(stem))
        self.class.example_files(dir).each do |file|
          assert_not schema.valid?(JSON.parse(File.read(file))), "#{stem}/#{File.basename(file)} should be invalid"
        end
      end
    end

    # Invariant-violation cases must be schema-valid in Ruby too (only the
    # cross-record invariants fail). The Ruby port of the invariants
    # (Milestone 3) will assert the expected codes from expected.json.
    Dir[CONTRACTS.join("examples/invariant-violations/*")].each do |dir|
      stem = File.basename(dir)
      key = { "impact-prediction.v1" => "prediction", "execution-metadata.v1" => "metadata", "experience-episode.v1" => "episode" }.fetch(stem)
      test "invariant-violation #{stem} cases are schema-valid in Ruby" do
        schema = Aeos::Contracts.schema(self.class.schema_for(stem))
        self.class.example_files(dir).each do |file|
          errors = schema.validate(JSON.parse(File.read(file)).fetch(key)).map { _1["error"] }
          assert_empty errors, "#{stem}/#{File.basename(file)}"
        end
      end
    end
  end
end
