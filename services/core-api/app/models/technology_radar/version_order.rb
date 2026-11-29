module TechnologyRadar
  # Version ordering for advisory range checks (ADR-0028): SemVer 2.0.0
  # precedence for npm, Gem::Version for RubyGems. Returns nil when a version
  # cannot be parsed, so callers treat it as "not comparable" instead of guessing.
  module VersionOrder
    SEMVER = /\Av?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\z/

    module_function

    # <=> for two versions of an ecosystem, or nil when either is not parseable.
    def compare(ecosystem, left, right)
      ecosystem == "rubygems" ? compare_gem(left, right) : compare_semver(left, right)
    end

    def compare_gem(left, right)
      return nil unless Gem::Version.correct?(left.to_s) && Gem::Version.correct?(right.to_s)

      Gem::Version.new(left.to_s) <=> Gem::Version.new(right.to_s)
    end

    def compare_semver(left, right)
      a = parse_semver(left)
      b = parse_semver(right)
      return nil unless a && b

      width = [ a[:numbers].size, b[:numbers].size ].max
      numbers = Array.new(width) { |i| a[:numbers].fetch(i, 0) } <=> Array.new(width) { |i| b[:numbers].fetch(i, 0) }
      return numbers unless numbers.zero?

      compare_prerelease(a[:prerelease], b[:prerelease])
    end

    def parse_semver(value)
      match = SEMVER.match(value.to_s.strip)
      return nil unless match

      { numbers: match.captures.first(4).compact.map(&:to_i), prerelease: match[5].to_s.split(".") }
    end

    def compare_prerelease(left, right)
      return 0 if left.empty? && right.empty?
      return 1 if left.empty?
      return -1 if right.empty?

      left.zip(right).each do |x, y|
        return 1 if y.nil?

        numeric_x = x.match?(/\A\d+\z/)
        numeric_y = y.match?(/\A\d+\z/)
        order = if numeric_x && numeric_y then x.to_i <=> y.to_i
        elsif numeric_x != numeric_y then numeric_x ? -1 : 1
        else x <=> y
        end
        return order unless order.zero?
      end
      left.size <=> right.size
    end

    private_class_method :compare_gem, :compare_semver, :parse_semver, :compare_prerelease
  end
end
