require "test_helper"

# Baseline integration test from the AEOS golden path: proves the app boots,
# routes and responds. Replace or extend with real behaviour tests.
class HealthCheckTest < ActionDispatch::IntegrationTest
  test "liveness probe responds" do
    get "/up"
    assert_response :ok
  end
end
