require "test_helper"

module Experience
  # Aeos::LessonGates is held to the same vectors as @aeos/intelligence ved.ts
  # (packages/contracts/test-vectors/lesson-gates.json), so both languages reject
  # exactly the same lesson evidence with the same problem codes (ADR-0020).
  class LessonGatesTest < ActiveSupport::TestCase
    VECTORS = JSON.parse(Rails.configuration.x.aeos.contracts_path.join("test-vectors/lesson-gates.json").read(encoding: "UTF-8"))
    GATES = Aeos::LessonGates

    def codes(problems) = problems.map(&:code).uniq.sort

    test "constants and transitions match the shared vectors" do
      constants = VECTORS.fetch("constants")
      assert_equal constants["min_held_out_cases"], GATES::MIN_HELD_OUT_CASES
      assert_equal Rational(constants.dig("min_pass_rate", "numerator"), constants.dig("min_pass_rate", "denominator")), GATES::MIN_PASS_RATE
      assert_equal Rational(constants.dig("monitor_max_regression_rate", "numerator"), constants.dig("monitor_max_regression_rate", "denominator")), GATES::MONITOR_MAX_REGRESSION_RATE
      assert_equal constants["monitor_max_consecutive_regressions"], GATES::MONITOR_MAX_CONSECUTIVE_REGRESSIONS
      assert_equal constants["monitor_min_observations"], GATES::MONITOR_MIN_OBSERVATIONS
      assert_equal constants["registry_types_by_level"], GATES::REGISTRY_TYPES_BY_LEVEL
      assert_equal constants["retrievable_statuses"], GATES::RETRIEVABLE_STATUSES
      assert_equal constants["review_default_days"], GATES::REVIEW_DEFAULT_DAYS
      assert_equal constants["review_max_days"], GATES::REVIEW_MAX_DAYS
      assert_equal VECTORS["allowed_transitions"], GATES::ALLOWED_TRANSITIONS
    end

    VECTORS.fetch("review").each do |vector|
      test "review date: #{vector['name']}" do
        assert_equal vector["expected"], GATES.review_decision(vector["facts"])
      end
    end

    VECTORS.fetch("held_out_evaluation").each do |vector|
      test "held-out evaluation: #{vector['name']}" do
        result = GATES.check_held_out_evaluation(vector["facts"])
        assert_equal vector.dig("expected", "problems"), codes(result["problems"])
        assert_equal vector.dig("expected", "outcome_problems"), codes(result["outcome_problems"])
        assert_equal vector.dig("expected", "passed"), result["passed"]
      end
    end

    VECTORS.fetch("verification").each do |vector|
      test "verification: #{vector['name']}" do
        assert_equal vector.dig("expected", "problems"), codes(GATES.check_verification(vector["facts"]))
      end
    end

    VECTORS.fetch("registry_promotion").each do |vector|
      test "registry promotion: #{vector['name']}" do
        assert_equal vector.dig("expected", "problems"), codes(GATES.check_registry_promotion(vector["facts"]))
      end
    end

    VECTORS.fetch("contradictions").each do |vector|
      test "contradictions: #{vector['name']}" do
        assert_equal vector.dig("expected", "conflicting_ids"), GATES.detect_contradictions(vector["facts"])
      end
    end

    VECTORS.fetch("outcome_observation").each do |vector|
      test "outcome observation: #{vector['name']}" do
        assert_equal vector.dig("expected", "problems"), codes(GATES.check_outcome_observation(vector["facts"]))
      end
    end

    VECTORS.fetch("monitor_decision").each do |vector|
      test "monitor decision: #{vector['name']}" do
        assert_equal vector["expected"], GATES.monitor_decision(vector["regressed"])
      end
    end

    VECTORS.fetch("usage_summary").each do |vector|
      test "usage summary: #{vector['name']}" do
        assert_equal vector["expected"], GATES.summarize_usage(vector["entries"])
      end
    end
  end
end
