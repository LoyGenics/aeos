require "test_helper"

module Experience
  # Aeos::ConsequenceChains is held to the same vectors as @aeos/contracts
  # consequence.ts (packages/contracts/test-vectors/consequence-chains.json), so
  # Ruby and TypeScript accept and reject exactly the same chains, claims and
  # outcome associations (ADR-0031).
  class ConsequenceChainsTest < ActiveSupport::TestCase
    VECTORS = JSON.parse(Rails.configuration.x.aeos.contracts_path.join("test-vectors/consequence-chains.json").read(encoding: "UTF-8"))
    CHAINS = Aeos::ConsequenceChains

    test "constants match the shared vectors" do
      constants = VECTORS.fetch("constants")
      assert_equal constants["epistemic_rank"], CHAINS::EPISTEMIC_RANK
      assert_equal constants["statuses_by_link_kind"], CHAINS::STATUSES_BY_LINK_KIND
      assert_equal constants["correlation_evidence"], CHAINS::CORRELATION_EVIDENCE.to_a.sort
    end

    VECTORS.fetch("validation").each do |vector|
      test "validation: #{vector['name']}" do
        problems = CHAINS.check(chains: vector["chains"], evidence: vector["evidence"], steps: vector["steps"], candidate_lessons: vector["candidate_lessons"])
        assert_equal vector["expected"], problems.map(&:code).uniq.sort, problems.map(&:message).join("\n")
      end
    end

    VECTORS.fetch("conflicts").each do |vector|
      test "conflict: #{vector['name']}" do
        assert_equal vector["expected"], CHAINS.claims_conflict?(vector["a"], vector["b"])
      end
    end

    VECTORS.fetch("applicability").each do |vector|
      test "applicability: #{vector['name']}" do
        expected = vector["expected"]
        actual = CHAINS.evaluate_applicability(vector["claim"], vector["episode"])
        expected.nil? ? assert_nil(actual) : assert_equal(expected, actual)
      end
    end

    VECTORS.fetch("association").each do |vector|
      test "association: #{vector['name']}" do
        facts = vector["facts"]
        assert_equal vector["expected"], CHAINS.outcome_association(
          regression_count: facts["regression_count"], outcome_status: facts["outcome_status"], applicability: facts["applicability"]
        )
      end
    end
  end
end
