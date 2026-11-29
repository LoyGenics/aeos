ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"
require "openapi_first"

# Every request made through Rails.application in integration tests is
# validated against the OpenAPI contract (request and response). Undeclared
# responses or shape mismatches fail the test that produced them.
OpenapiFirst::Test.setup do |test|
  test.register(Rails.configuration.x.aeos.contracts_path.join("openapi/core-api.v1.yaml").to_s)
  test.observe(Rails.application)
  test.coverage_reporter = OpenapiFirst::Test::Coverage::TerminalReporter
  test.minimum_coverage = Integer(ENV.fetch("OPENAPI_MIN_COVERAGE", "100"))
end

Dir[File.join(__dir__, "support/**/*.rb")].each { |f| require f }

# Tests build their data through the real importers and run in transactions.
# Start from empty tables even if something (e.g. the seed step of bin/ci)
# left rows behind, so assertions on absolute counts stay meaningful.
ActiveRecord::Base.connection_pool.with_connection do |connection|
  connection.truncate_tables(*(connection.tables - %w[schema_migrations ar_internal_metadata]))
end

module ActiveSupport
  class TestCase
    # openapi_first's coverage tracker runs in-process; keep tests serial until
    # the suite is large enough to justify parallel workers.
    parallelize(workers: 1)

    include AeosTestData
    include AeosContractFixtures
    include AeosEvolutionHelpers
  end
end

module ActionDispatch
  class IntegrationTest
    include AeosApiHelpers

    setup { Rails.cache.clear }
  end
end
