require "test_helper"

module TechnologyRadar
  # ADR-0028: severity, range checks and their effect on rings are derived
  # deterministically from recorded advisory facts.
  class AdvisoryEvaluationTest < ActiveSupport::TestCase
    NOW = Time.utc(2026, 12, 1)

    def advisory(severity: nil, cvss: [], ranges: [], listed: nil, withdrawn_at: nil)
      { "id" => "GHSA-test-0001", "database_severity" => severity, "cvss" => cvss, "ranges" => ranges, "version_listed" => listed,
        "withdrawn_at" => withdrawn_at, "fixed_versions" => [] }
    end

    def range(introduced, fixed: nil, last_affected: nil, type: "SEMVER")
      { "type" => type, "introduced" => introduced, "fixed" => fixed, "last_affected" => last_affected }
    end

    test "CVSS v3 base scores follow the specification, including scope change and Roundup" do
      {
        "CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H" => 7.2,
        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L" => 5.3,
        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H" => 10.0,
        "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:L/A:N" => 3.7,
        "CVSS:3.0/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N" => 5.4,
        "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N" => 0.0
      }.each { |vector, score| assert_equal score, Cvss3.base_score(vector), vector }
      assert_nil Cvss3.base_score("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N"), "v4 is not scored"
      assert_nil Cvss3.base_score("CVSS:3.1/AV:N/AC:L"), "incomplete vectors are not scored"
      assert_equal %w[critical high moderate low], [ 9.8, 7.2, 5.3, 3.7 ].map { Cvss3.rating(_1) }
    end

    test "severity prefers the database label, then the CVSS v3 rating, else unknown" do
      high_vector = [ { "type" => "CVSS_V3", "vector" => "CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H" } ]
      labelled = AdvisoryEvaluation.evaluate(advisory(severity: "MEDIUM", cvss: high_vector), ecosystem: "npm", version: "1.0.0")
      assert_equal [ "moderate", "database", 7.2 ], [ labelled.severity, labelled.severity_basis, labelled.cvss_score ]
      scored = AdvisoryEvaluation.evaluate(advisory(cvss: high_vector), ecosystem: "npm", version: "1.0.0")
      assert_equal %w[high cvss_v3], [ scored.severity, scored.severity_basis ]
      unknown = AdvisoryEvaluation.evaluate(advisory(severity: "SEVERE", cvss: [ { "type" => "CVSS_V4", "vector" => "CVSS:4.0/AV:N" } ]), ecosystem: "npm", version: "1.0.0")
      assert_equal %w[unknown none], [ unknown.severity, unknown.severity_basis ]
    end

    test "range checks confirm the version in use from the recorded intervals or version list" do
      check = ->(ecosystem, version, **options) { AdvisoryEvaluation.evaluate(advisory(**options), ecosystem:, version:).range_check }
      assert_equal "in_range", check.("npm", "4.17.20", ranges: [ range("0", fixed: "4.17.21") ])
      assert_equal "not_confirmed", check.("npm", "4.17.21", ranges: [ range("0", fixed: "4.17.21") ]), "fixed is exclusive"
      assert_equal "in_range", check.("npm", "2.0.0", ranges: [ range("1.0.0", last_affected: "2.0.0") ]), "last_affected is inclusive"
      assert_equal "in_range", check.("npm", "9.0.0", ranges: [ range("1.0.0") ]), "no upper bound affects every later version"
      assert_equal "not_confirmed", check.("npm", "2.0.0-rc.1", ranges: [ range("2.0.0") ]), "a prerelease precedes its release"
      assert_equal "in_range", check.("rubygems", "8.1.4.1", ranges: [ range("8.1.0", fixed: "8.1.4.2", type: "ECOSYSTEM") ])
      assert_equal "not_confirmed", check.("rubygems", "3.1.8", ranges: [ range("2.0.0", fixed: "2.2.9", type: "ECOSYSTEM") ])
      assert_equal "listed", check.("rubygems", "3.1.8", ranges: [ range("2.0.0", fixed: "2.2.9", type: "ECOSYSTEM") ], listed: true)
      assert_equal "not_confirmed", check.("npm", "1.0.0", ranges: [ range("0", fixed: "not-a-version") ]), "incomparable bounds never confirm"
      assert_equal "withdrawn", check.("npm", "4.17.20", ranges: [ range("0", fixed: "4.17.21") ], withdrawn_at: "2026-11-01T00:00:00Z")
    end

    test "confirmed advisories hold the ring; unconfirmed ones ask for assessment" do
      base = { current_version: "4.17.20", latest_version: "4.17.21", retrieved_at: NOW, latest_released_at: NOW - 5.days,
               latest_major_released_at: nil, current_version_published: true, deprecated: nil }
      confirmed = { advisory_id: "GHSA-a", severity: "moderate", version: "4.17.20", range_check: "in_range", affects_version: true, fixed_versions: [ "4.17.21" ] }
      critical = confirmed.merge(advisory_id: "GHSA-b", severity: "critical")
      held = RingPolicy.evaluate(**base, advisories: [ confirmed, critical ])
      assert_equal "hold", held.ring
      assert_equal "2 security advisories affect 4.17.20 in use (most severe: critical): GHSA-b (critical), GHSA-a (moderate). " \
                   "Do not expand use. The highest of the advisories' smallest fixed versions above 4.17.20 is 4.17.21 (latest 4.17.21); " \
                   "upgrade to a fixed version.", held.rationale
      assert_match(/No fixed version above 4.17.20 is recorded/, RingPolicy.evaluate(**base, advisories: [ confirmed.merge(fixed_versions: []) ]).rationale)
      branches = [ confirmed.merge(ecosystem: "rubygems", version: "2.2.3", fixed_versions: %w[2.0.9.1 2.2.3.1 3.0.0]),
                   confirmed.merge(advisory_id: "GHSA-c", ecosystem: "rubygems", version: "2.2.3", fixed_versions: %w[2.2.8.1 3.0.9.1]),
                   confirmed.merge(advisory_id: "GHSA-d", ecosystem: "rubygems", version: "2.2.3", fixed_versions: %w[2.1.0]) ]
      rationale = RingPolicy.evaluate(**base, current_version: "2.2.3", latest_version: "3.2.9", advisories: branches).rationale
      assert_match(/smallest fixed versions above 2.2.3 is 2.2.8.1 \(latest 3.2.9\); upgrade to a fixed version. 1 have no fixed version above 2.2.3 recorded/, rationale,
                   "fixes below the version in use do not count; the remedy is the highest per-advisory minimum")

      unconfirmed = confirmed.merge(range_check: "not_confirmed", affects_version: false)
      assessed = RingPolicy.evaluate(**base, advisories: [ unconfirmed ])
      assert_equal "assess", assessed.ring
      assert_match(/recorded ranges do not confirm/, assessed.rationale)
      assert_equal "adopt", RingPolicy.evaluate(**base, advisories: [ confirmed.merge(range_check: "withdrawn", affects_version: false) ]).ring
      assert_equal "hold", RingPolicy.evaluate(**base, deprecated: "gone", advisories: [ unconfirmed ]).ring, "hold rules still win over assess"
    end

    test "version order follows SemVer precedence for npm and Gem::Version for gems" do
      assert_equal(-1, VersionOrder.compare("npm", "1.0.0-alpha", "1.0.0-alpha.1"))
      assert_equal(-1, VersionOrder.compare("npm", "1.0.0-beta.11", "1.0.0-rc.1"))
      assert_equal(-1, VersionOrder.compare("npm", "1.0.0-rc.1", "1.0.0"))
      assert_equal 0, VersionOrder.compare("npm", "v2.0", "2.0.0")
      assert_equal 1, VersionOrder.compare("rubygems", "8.1.4.1", "8.1.4")
      assert_equal(-1, VersionOrder.compare("rubygems", "1.0.0.pre", "1.0.0"))
      assert_nil VersionOrder.compare("npm", "latest", "1.0.0")
    end
  end
end
