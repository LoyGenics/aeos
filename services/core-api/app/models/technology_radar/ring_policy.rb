module TechnologyRadar
  # Deterministic ring assignment from fetched evidence (ADR-0023). The scanner
  # only reports facts; the ring and its rationale are derived here so every
  # entry is reproducible from its stored evidence.
  #
  #   hold   - a recorded security advisory affects the version in use (ADR-0028:
  #            confirmed by its ranges or version list, not withdrawn), the latest
  #            release is deprecated, the version in use is no longer published
  #            (yanked/unpublished), or nothing was released for 2 years
  #   assess - an advisory source reported advisories its own ranges do not
  #            confirm for the version in use, a newer major line appeared less
  #            than 30 days ago (or its date is unknown), the version in use is
  #            ahead of the latest stable release, or the versions cannot be compared
  #   trial  - a newer major line has been available for 30 days or more
  #   adopt  - in use on the latest major line (at most minor or patch releases behind)
  module RingPolicy
    UNMAINTAINED_DAYS = 730
    MAJOR_SETTLING_DAYS = 30

    Result = Data.define(:version_gap, :ring, :rationale)

    module_function

    def thresholds
      { "unmaintained_days" => UNMAINTAINED_DAYS, "major_settling_days" => MAJOR_SETTLING_DAYS,
        "fresh_days" => Entry::FRESH_DAYS, "retention_days" => Entry::RETENTION_DAYS }
    end

    # Compares only the components the version in use specifies, so a runtime
    # pinned to a major line ("26") is current on any 26.x release.
    def version_gap(current, latest)
      cur = parse(current)
      lat = parse(latest)
      return "unknown" unless cur && lat

      cur.each_with_index do |part, index|
        latest_part = lat[index] || 0
        next if part == latest_part
        return "ahead" if part > latest_part

        return %w[major minor patch][index] || "patch"
      end
      return "none" if cur.size < 3
      return "patch" if lat.drop(cur.size).any?(&:positive?)
      return "none" if prerelease?(current) == prerelease?(latest)

      prerelease?(current) ? "patch" : "ahead"
    end

    # `advisories`: [{ advisory_id:, severity:, version:, range_check:, affects_version:, fixed_versions: }]
    # as derived by AdvisoryEvaluation for the versions of this dependency that were checked.
    def evaluate(current_version:, latest_version:, retrieved_at:, latest_released_at:, latest_major_released_at:,
                 current_version_published:, deprecated:, current_released_at: nil, advisories: [])
      gap = version_gap(current_version, latest_version)
      behind = current_released_at && latest_released_at ? " (#{current_version} released #{day(current_released_at)})" : ""

      confirmed = advisories.select { _1[:affects_version] }
      return Result.new(gap, "hold", advisory_hold_rationale(confirmed, latest_version)) if confirmed.any?

      if deprecated.present?
        return Result.new(gap, "hold", "The source marks #{latest_version} as deprecated: #{deprecated.to_s.first(300)}. Do not expand use; plan a replacement.")
      end
      if current_version_published == false
        return Result.new(gap, "hold", "#{current_version} is no longer published by the source (unpublished or yanked). Move to #{latest_version}.")
      end
      if latest_released_at && latest_released_at < retrieved_at - UNMAINTAINED_DAYS.days
        return Result.new(gap, "hold", "No release since #{day(latest_released_at)} (over #{UNMAINTAINED_DAYS / 365} years); treat as unmaintained.")
      end

      unconfirmed = advisories.select { _1[:range_check] == "not_confirmed" }
      if unconfirmed.any?
        ids = unconfirmed.map { _1[:advisory_id] }.uniq
        return Result.new(gap, "assess", "The advisory source reported #{ids.size} #{ids.size == 1 ? 'advisory' : 'advisories'} " \
                                         "(#{ids.first(5).join(', ')}#{', ...' if ids.size > 5}) for #{unconfirmed.map { _1[:version] }.uniq.join(', ')} " \
                                         "that the recorded ranges do not confirm; review them before relying on this version.")
      end

      case gap
      when "unknown"
        Result.new(gap, "assess", "Versions #{current_version} and #{latest_version} cannot be compared; review manually.")
      when "ahead"
        Result.new(gap, "assess", "In use #{current_version} is newer than the latest stable release #{latest_version}; confirm it is intended.")
      when "major"
        settled_since = latest_major_released_at || latest_released_at
        if settled_since.nil?
          Result.new(gap, "assess", "Major #{major(latest_version)} is available (#{latest_version}) but its release date is unknown; assess before upgrading.")
        elsif settled_since > retrieved_at - MAJOR_SETTLING_DAYS.days
          Result.new(gap, "assess", "Major #{major(latest_version)} first released #{day(settled_since)}, less than #{MAJOR_SETTLING_DAYS} days ago; " \
                                    "assess it before trying the upgrade from #{current_version}.")
        else
          Result.new(gap, "trial", "Major #{major(latest_version)} has been available since #{day(settled_since)} (latest #{latest_version}); " \
                                   "trial the upgrade from #{current_version}#{behind}.")
        end
      when "none"
        Result.new(gap, "adopt", "In use #{current_version} is the latest release line (#{latest_version}).")
      else
        Result.new(gap, "adopt", "On the latest major line; #{gap} update available #{current_version} -> #{latest_version}#{behind}.")
      end
    end

    def advisory_hold_rationale(confirmed, latest_version)
      ordered = confirmed.sort_by { [ AdvisoryEvaluation::SEVERITY_RANK.fetch(_1[:severity], 9), _1[:advisory_id] ] }.uniq { _1[:advisory_id] }
      listed = ordered.first(3).map { "#{_1[:advisory_id]} (#{_1[:severity]})" }.join(", ")
      more = ordered.size > 3 ? " and #{ordered.size - 3} more" : ""
      versions = confirmed.map { _1[:version] }.uniq.join(", ")
      "#{ordered.size} security #{ordered.size == 1 ? 'advisory affects' : 'advisories affect'} #{versions} " \
        "in use (most severe: #{ordered.first[:severity]}): #{listed}#{more}. Do not expand use. #{advisory_remedy(ordered, versions, latest_version)}"
    end

    # Per advisory, the smallest recorded fixed version above the version in use;
    # the highest of those is the lowest version the records say fixes them all.
    def advisory_remedy(advisories, versions, latest_version)
      order = ->(ecosystem) { ->(a, b) { VersionOrder.compare(ecosystem, a, b) || 0 } }
      smallest = advisories.map do |advisory|
        ecosystem = advisory[:ecosystem] || "npm"
        above = Array(advisory[:fixed_versions]).select { (VersionOrder.compare(ecosystem, _1, advisory[:version]) || 0).positive? }
        [ ecosystem, above.min(&order.(ecosystem)) ]
      end
      fixes = smallest.filter_map(&:last)
      return "No fixed version above #{versions} is recorded; assess mitigation or replacement." if fixes.empty?

      target = fixes.max(&order.(smallest.first.first))
      unfixed = smallest.count { _1.last.nil? }
      text = "The highest of the advisories' smallest fixed versions above #{versions} is #{target} (latest #{latest_version}); upgrade to a fixed version."
      unfixed.positive? ? "#{text} #{unfixed} have no fixed version above #{versions} recorded; assess mitigation for those." : text
    end

    def parse(version)
      numeric = version.to_s.strip.sub(/\A[vV]/, "")[/\A\d+(?:\.\d+)*/]
      numeric&.split(".")&.map(&:to_i)
    end

    def prerelease?(version)
      version.to_s.strip.sub(/\A[vV]/, "").sub(/\A\d+(?:\.\d+)*/, "").match?(/\A[-.]?[A-Za-z]/)
    end

    def major(version) = parse(version)&.first

    def day(time) = time.utc.to_date.iso8601

    private_class_method :advisory_hold_rationale, :advisory_remedy, :parse, :prerelease?, :major, :day
  end
end
