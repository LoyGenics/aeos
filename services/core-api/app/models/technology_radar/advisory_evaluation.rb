module TechnologyRadar
  # Derives what core-api asserts about a recorded advisory (ADR-0028), from the
  # facts the scanner reported, so every conclusion is reproducible:
  #
  #   severity     - the source database's own label (critical/high/moderate/low;
  #                  "medium" reads as moderate), else the CVSS v3 base score's
  #                  rating, else unknown
  #   range_check  - withdrawn when the source withdrew it; in_range when the
  #                  version falls inside a recorded affected interval; listed when
  #                  the source's explicit version list contains it; otherwise
  #                  not_confirmed (the source reported it but the recorded ranges
  #                  do not show the version as affected)
  #   affects_version - in_range or listed
  module AdvisoryEvaluation
    SEVERITIES = %w[critical high moderate low unknown].freeze
    SEVERITY_RANK = SEVERITIES.each_with_index.to_h.freeze
    DATABASE_LABELS = { "critical" => "critical", "high" => "high", "moderate" => "moderate", "medium" => "moderate", "low" => "low" }.freeze

    Result = Data.define(:severity, :severity_basis, :cvss_score, :cvss_vector, :range_check, :affects_version)

    module_function

    def evaluate(advisory, ecosystem:, version:)
      vector = Array(advisory["cvss"]).find { Cvss3.base_score(_1["vector"]) }&.fetch("vector")
      score = vector && Cvss3.base_score(vector)
      label = DATABASE_LABELS[advisory["database_severity"].to_s.strip.downcase]
      severity, basis = if label then [ label, "database" ]
      elsif score then [ Cvss3.rating(score), "cvss_v3" ]
      else [ "unknown", "none" ]
      end
      check = range_check(advisory, ecosystem:, version:)
      Result.new(severity, basis, score, vector, check, %w[in_range listed].include?(check))
    end

    def range_check(advisory, ecosystem:, version:)
      return "withdrawn" if advisory["withdrawn_at"].present?
      return "in_range" if Array(advisory["ranges"]).any? { in_interval?(_1, ecosystem:, version:) }
      return "listed" if advisory["version_listed"] == true

      "not_confirmed"
    end

    # introduced (inclusive; "0" or null = open) up to fixed (exclusive) or
    # last_affected (inclusive); both null = every later version. Any bound that
    # cannot be compared makes the interval unconfirmable (false).
    def in_interval?(range, ecosystem:, version:)
      introduced = range["introduced"].presence
      introduced = nil if introduced == "0"
      lower = introduced.nil? || at_least?(ecosystem, version, introduced)
      upper = if range["fixed"].present? then (cmp = VersionOrder.compare(ecosystem, version, range["fixed"])) && cmp.negative?
      elsif range["last_affected"].present? then (cmp = VersionOrder.compare(ecosystem, version, range["last_affected"])) && cmp <= 0
      else VersionOrder.compare(ecosystem, version, version).present?
      end
      lower && upper ? true : false
    end

    def at_least?(ecosystem, version, bound)
      cmp = VersionOrder.compare(ecosystem, version, bound)
      cmp.present? && cmp >= 0
    end

    def most_severe(severities)
      severities.min_by { SEVERITY_RANK.fetch(_1, SEVERITIES.size) }
    end

    private_class_method :range_check, :in_interval?, :at_least?
  end
end
