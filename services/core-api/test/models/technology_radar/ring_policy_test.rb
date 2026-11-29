require "test_helper"

module TechnologyRadar
  class RingPolicyTest < ActiveSupport::TestCase
    NOW = Time.utc(2026, 12, 1)

    def evaluate(current, latest, **evidence)
      RingPolicy.evaluate(current_version: current, latest_version: latest, retrieved_at: NOW, latest_released_at: NOW - 5.days,
                          latest_major_released_at: nil, current_version_published: true, deprecated: nil, **evidence)
    end

    test "version gaps compare only the components in use" do
      {
        %w[5.1.1 5.1.2] => "patch", %w[5.1.1 5.2.0] => "minor", %w[6.0.3 7.0.2] => "major", %w[5.1.2 5.1.2] => "none",
        %w[26 26.13.1] => "none", %w[26 27.0.0] => "major", %w[3.4 3.5.1] => "minor", %w[8.1.4.1 8.1.4.2] => "patch",
        %w[8.1.4.1 8.1.4.1] => "none", %w[8.1.4 8.1.4.1] => "patch", %w[5.0.0-rc.4 5.0.0] => "patch", %w[2.0.0 1.9.0] => "ahead",
        %w[v1.10.1 1.10.1] => "none", %w[latest 1.0.0] => "unknown"
      }.each do |(current, latest), gap|
        assert_equal gap, RingPolicy.version_gap(current, latest), "#{current} -> #{latest}"
      end
    end

    test "rings follow the documented rules and explain themselves" do
      assert_equal %w[adopt none], evaluate("5.1.2", "5.1.2").to_h.values_at(:ring, :version_gap)
      assert_equal "adopt", evaluate("5.1.1", "5.2.0").ring
      assert_equal "trial", evaluate("6.0.3", "7.0.2", latest_major_released_at: NOW - 45.days).ring
      recent = evaluate("19.3.1", "20.0.0", latest_major_released_at: NOW - 10.days)
      assert_equal "assess", recent.ring
      assert_match(/less than 30 days ago/, recent.rationale)
      assert_equal "assess", evaluate("19.3.1", "20.0.0", latest_released_at: nil).ring, "unknown release date"
      assert_equal "assess", evaluate("2.0.0", "1.9.0").ring
      assert_equal "assess", evaluate("nightly", "1.0.0").ring

      assert_equal "hold", evaluate("1.3.0", "1.3.0", deprecated: "use padStart").ring
      yanked = evaluate("1.2.0", "1.2.1", current_version_published: false)
      assert_equal "hold", yanked.ring
      assert_match(/no longer published/, yanked.rationale)
      stale = evaluate("0.4.0", "0.4.0", latest_released_at: NOW - 800.days)
      assert_equal "hold", stale.ring
      assert_match(/treat as unmaintained/, stale.rationale)
      assert_equal "adopt", evaluate("2.0.0", "2.0.0", current_version_published: nil).ring, "unknown publication status is not a hold"
    end
  end
end
