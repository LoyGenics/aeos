module Scheduling
  # Five-field cron expressions (minute hour day-of-month month day-of-week)
  # evaluated in an IANA time zone (ADR-0023). Supports `*`, lists, ranges,
  # steps, month and weekday names (0 and 7 are Sunday) and the macros @hourly,
  # @daily, @midnight, @weekly, @monthly, @yearly and @annually. Quartz extensions
  # (L, W, #, ?) and seconds are rejected.
  #
  # Like Vixie cron, when both day-of-month and day-of-week are restricted a day
  # matches if either does. Local times skipped by a daylight-saving jump run at
  # the first instant after the jump; repeated local times run once (the first).
  class CronExpression
    class InvalidError < StandardError; end

    MACROS = {
      "@yearly" => "0 0 1 1 *", "@annually" => "0 0 1 1 *", "@monthly" => "0 0 1 * *",
      "@weekly" => "0 0 * * 0", "@daily" => "0 0 * * *", "@midnight" => "0 0 * * *", "@hourly" => "0 * * * *"
    }.freeze
    MONTHS = %w[jan feb mar apr may jun jul aug sep oct nov dec].each_with_index.to_h { |name, i| [ name, i + 1 ] }.freeze
    WEEKDAYS = %w[sun mon tue wed thu fri sat].each_with_index.to_h.freeze
    FIELDS = [
      [ :minutes, 0..59, {} ], [ :hours, 0..23, {} ], [ :days, 1..31, {} ], [ :months, 1..12, MONTHS ], [ :weekdays, 0..7, WEEKDAYS ]
    ].freeze
    SEARCH_DAYS = 366 * 5

    attr_reader :source, :time_zone, :time_zone_name, :minutes, :hours, :days, :months, :weekdays

    def self.parse(expression, time_zone_name)
      new(expression, time_zone_name)
    end

    def self.time_zone!(name)
      zone = name.is_a?(String) && TZInfo::Timezone.all_identifiers.include?(name) ? ActiveSupport::TimeZone[name] : nil
      raise InvalidError, "unknown IANA time zone #{name.inspect}" unless zone

      zone
    end

    def initialize(expression, time_zone_name)
      @source = expression.to_s.strip
      @time_zone = self.class.time_zone!(time_zone_name)
      @time_zone_name = time_zone_name
      fields = (MACROS[@source.downcase] || @source).split(/\s+/)
      raise InvalidError, "cron expression must have 5 fields (minute hour day-of-month month day-of-week), got #{fields.size}" unless fields.size == 5

      FIELDS.each_with_index do |(name, range, names), index|
        instance_variable_set(:"@#{name}", parse_field(fields[index], range, names, name))
      end
      @weekdays = @weekdays.map { _1 == 7 ? 0 : _1 }.uniq.sort
      @day_restricted = fields[2] != "*"
      @weekday_restricted = fields[4] != "*"
      raise InvalidError, "cron expression never matches a calendar day" if next_after(Time.utc(2000, 1, 1)).nil?
    end

    # The first run time strictly after `time` (UTC), or nil if none within five years.
    def next_after(time)
      local = time.in_time_zone(time_zone)
      date = local.to_date
      SEARCH_DAYS.times do |offset|
        day = date + offset
        next unless day_matches?(day)

        hours.each do |hour|
          minutes.each do |minute|
            candidate = time_zone.local(day.year, day.month, day.day, hour, minute)
            return candidate.utc if candidate > time
          end
        end
      end
      nil
    end

    # Up to `count` run times after `time`.
    def upcoming(time, count)
      runs = []
      cursor = time
      count.times do
        cursor = next_after(cursor) or break
        runs << cursor
      end
      runs
    end

    # Smallest gap between consecutive runs among the next `sample` runs (seconds).
    def min_interval_seconds(from: Time.current, sample: 12)
      runs = upcoming(from, sample)
      return nil if runs.size < 2

      runs.each_cons(2).map { |a, b| (b - a).to_i }.min
    end

    private

    def day_matches?(day)
      return false unless months.include?(day.month)

      dom = days.include?(day.day)
      dow = weekdays.include?(day.wday)
      if @day_restricted && @weekday_restricted
        dom || dow
      elsif @day_restricted
        dom
      elsif @weekday_restricted
        dow
      else
        true
      end
    end

    def parse_field(text, range, names, field)
      raise InvalidError, "#{field}: empty field" if text.blank?

      values = text.split(",").flat_map do |part|
        base, step_text = part.split("/", 2)
        step = 1
        if step_text
          raise InvalidError, "#{field}: invalid step #{step_text.inspect}" unless step_text.match?(/\A[0-9]+\z/) && step_text.to_i.positive?

          step = step_text.to_i
        end
        first, last =
          if base == "*"
            [ range.first, range.last ]
          elsif base.include?("-")
            lo, hi = base.split("-", 2)
            [ value_of(lo, range, names, field), value_of(hi, range, names, field) ]
          else
            v = value_of(base, range, names, field)
            [ v, step_text ? range.last : v ]
          end
        raise InvalidError, "#{field}: range #{base} is reversed" if first > last

        (first..last).step(step).to_a
      end
      values.uniq.sort
    end

    def value_of(token, range, names, field)
      value =
        if token.match?(/\A[0-9]+\z/)
          token.to_i
        elsif names.key?(token.to_s.downcase)
          names[token.downcase]
        else
          raise InvalidError, "#{field}: unsupported value #{token.inspect}"
        end
      raise InvalidError, "#{field}: #{value} is outside #{range.first}-#{range.last}" unless range.cover?(value)

      value
    end
  end
end
