require "test_helper"

module Scheduling
  class CronExpressionTest < ActiveSupport::TestCase
    def runs(expression, zone, from, count = 3)
      CronExpression.parse(expression, zone).upcoming(from, count).map { _1.utc.iso8601 }
    end

    test "evaluates fields, lists, ranges, steps and names in the schedule's time zone" do
      from = Time.utc(2026, 12, 1, 7, 0) # Tuesday
      assert_equal %w[2026-12-01T07:15:00Z 2026-12-01T07:30:00Z 2026-12-01T07:45:00Z], runs("*/15 * * * *", "UTC", from)
      assert_equal %w[2026-12-01T08:00:00Z 2026-12-02T08:00:00Z], runs("0 9 * * *", "Europe/Berlin", from, 2)
      assert_equal %w[2026-12-04T22:30:00Z 2026-12-07T22:30:00Z], runs("30 17 * * MON-FRI", "America/New_York", Time.utc(2026, 12, 4, 12), 2)
      assert_equal %w[2026-12-07T08:00:00Z 2026-12-14T08:00:00Z], runs("0 9 * * 1", "Europe/Berlin", from, 2)
      assert_equal %w[2027-01-01T00:00:00Z], runs("@yearly", "UTC", from, 1)
      assert_equal %w[2026-12-06T00:00:00Z], runs("0 0 * * 7", "UTC", from, 1), "7 is Sunday"
      assert_equal %w[2027-02-01T00:00:00Z 2027-03-01T00:00:00Z], runs("0 0 1 feb,mar *", "UTC", from, 2)
    end

    test "day-of-month and day-of-week match either when both are restricted (Vixie cron)" do
      # The 15th or any Sunday.
      assert_equal %w[2026-12-06T00:00:00Z 2026-12-13T00:00:00Z 2026-12-15T00:00:00Z], runs("0 0 15 * SUN", "UTC", Time.utc(2026, 12, 1))
    end

    test "local times skipped by daylight saving run after the jump; repeated local times run once" do
      # America/New_York springs forward on 2027-03-14 at 02:00 -> 03:00.
      spring = runs("30 2 * * *", "America/New_York", Time.utc(2027, 3, 13, 12), 3)
      assert_equal "2027-03-14T07:30:00Z", spring[0], "02:30 does not exist; runs at 03:30 EDT"
      assert_equal "2027-03-15T06:30:00Z", spring[1]
      # Falls back on 2026-11-01 at 02:00 -> 01:00: 01:30 happens twice but runs once.
      fall = runs("30 1 * * *", "America/New_York", Time.utc(2026, 10, 31, 12), 2)
      assert_equal %w[2026-11-01T05:30:00Z 2026-11-02T06:30:00Z], fall
    end

    test "rejects malformed expressions and unknown zones" do
      [
        [ "* * * *", "UTC", /5 fields/ ], [ "60 * * * *", "UTC", /outside 0-59/ ], [ "0 0 L * *", "UTC", /unsupported value/ ],
        [ "0 0 * * MON#1", "UTC", /unsupported value/ ], [ "5-1 * * * *", "UTC", /reversed/ ], [ "*/0 * * * *", "UTC", /invalid step/ ],
        [ "0 0 30 2 *", "UTC", /never matches/ ], [ "0 0 * * *", "Europe/Atlantis", /unknown IANA time zone/ ], [ "0 0 * * *", "est", /unknown IANA/ ]
      ].each do |expression, zone, message|
        error = assert_raises(CronExpression::InvalidError, expression) { CronExpression.parse(expression, zone) }
        assert_match message, error.message, expression
      end
    end

    test "reports the smallest interval between runs" do
      assert_equal 60, CronExpression.parse("* * * * *", "UTC").min_interval_seconds(from: Time.utc(2026, 12, 1))
      assert_equal 300, CronExpression.parse("0,5,30 * * * *", "UTC").min_interval_seconds(from: Time.utc(2026, 12, 1))
      assert_equal 86_400, CronExpression.parse("@daily", "UTC").min_interval_seconds(from: Time.utc(2026, 12, 1))
    end
  end
end
