module TechnologyRadar
  # Relevance, urgency, expected value and upgrade effort of a radar entry
  # (Constitution §13.2, ADR-0028). A pure function of recorded facts: how the
  # repository uses the dependency (manifests, importing files, runtime or
  # development scope, governance standards that name it), what the sources
  # said (advisories, deprecation, version gap) and upgrade markers from release
  # metadata. Every component reports its input and points; nothing is estimated
  # by a model.
  #
  #   relevance      = 100 x sum(points) / sum(max_points) over measured factors
  #   urgency        = strongest signal (advisory severity, deprecation, gap ...)
  #   expected value = relevance x urgency / 100
  #   upgrade effort = points from major versions behind, upgrade markers,
  #                    replacement need and breadth of use
  module Assessment
    FORMULA = "aeos.radar-assessment/v1".freeze
    EFFORT_LEVELS = %w[none low medium high unknown].freeze
    URGENCY = {
      "advisory_critical" => 100, "advisory_high" => 85, "advisory_moderate" => 65, "advisory_unknown" => 65, "advisory_low" => 40,
      "deprecated" => 70, "unpublished" => 70, "unmaintained" => 50, "major_behind" => 40, "unconfirmed_advisory" => 35,
      "not_comparable" => 20, "minor_behind" => 15, "patch_behind" => 10, "current" => 0
    }.freeze
    RUNTIME_SCOPES = %w[dependencies optionalDependencies peerDependencies runtime container_image].freeze
    DEV_GEM_GROUPS = %w[development test].freeze

    Component = ->(factor, input, points, max_points) { { "factor" => factor, "input" => input, "points" => points, "max_points" => max_points } }

    module_function

    # dependency/observation: scan document hashes; ring: RingPolicy::Result;
    # advisories: AdvisoryEvaluation-derived hashes; governance_refs: [{ "standard_id", "version", "range" }].
    def evaluate(dependency:, observation:, ring:, advisories:, governance_refs:)
      relevance = relevance(dependency, governance_refs)
      urgency = urgency(observation, ring, advisories)
      effort = effort(dependency, observation, ring, advisories)
      {
        "formula" => FORMULA,
        "relevance" => relevance,
        "urgency" => urgency,
        "expected_value" => { "score" => (relevance["score"] * urgency["score"] / 100.0).round, "rule" => "relevance x urgency / 100" },
        "upgrade_effort" => effort,
        "inputs" => inputs(dependency, observation, ring, advisories, governance_refs)
      }
    end

    def relevance(dependency, governance_refs)
      manifests = Array(dependency["used_in"]).map { _1["manifest"] }.uniq
      usage = dependency["usage"]
      files = usage&.fetch("importing_files", nil)
      scope_class, scope_input = scope_class(dependency)
      components = [
        Component.("manifests", "#{manifests.size} manifest(s): #{manifests.first(3).join(', ')}#{manifests.size > 3 ? ', ...' : ''}", [ manifests.size, 5 ].min * 6, 30),
        if files.nil?
          Component.("importing_files", usage ? "not measured for #{dependency['ecosystem']} (not imported from source files)" : "not reported by the scanner", 0, 0)
        else
          Component.("importing_files", "#{files} source file(s) import it", [ files, 20 ].min, 20)
        end,
        case scope_class
        when "runtime" then Component.("scope", scope_input, 30, 30)
        when "tooling" then Component.("scope", scope_input, 20, 30)
        when "development" then Component.("scope", scope_input, 10, 30)
        else Component.("scope", scope_input, 0, 0)
        end,
        Component.("governance", governance_refs.empty? ? "no active standard names it" : "#{governance_refs.size} standard(s): #{governance_refs.map { _1['standard_id'] }.join(', ')}",
                   [ governance_refs.size, 4 ].min * 5, 20)
      ]
      max = components.sum { _1["max_points"] }
      { "score" => max.zero? ? 0 : (100.0 * components.sum { _1["points"] } / max).round, "components" => components }
    end

    # runtime: shipped or loaded at run time; tooling: package manager pin;
    # development: dev/test only; unknown: the scanner did not report enough.
    def scope_class(dependency)
      scopes = Array(dependency["used_in"]).map { _1["scope"] }.uniq
      groups = Array(dependency.dig("usage", "groups"))
      if dependency["ecosystem"] == "rubygems"
        return [ "unknown", "Gemfile groups not reported" ] if groups.empty?
        return [ "development", "Gemfile groups #{groups.join(', ')} only" ] if (groups - DEV_GEM_GROUPS).empty?

        return [ "runtime", "Gemfile group(s) #{groups.join(', ')}" ]
      end
      return [ "runtime", "declared in #{(scopes & RUNTIME_SCOPES).join(', ')}" ] if scopes.intersect?(RUNTIME_SCOPES)
      return [ "tooling", "package manager pin" ] if scopes.include?("packageManager")
      return [ "development", "declared in #{scopes.join(', ')} only" ] if scopes.any?

      [ "unknown", "no scope reported" ]
    end

    def urgency(observation, ring, advisories)
      confirmed = advisories.select { _1[:affects_version] }
      signals = []
      if confirmed.any?
        worst = AdvisoryEvaluation.most_severe(confirmed.map { _1[:severity] })
        signals << [ "advisory_#{worst}", "#{confirmed.map { _1[:advisory_id] }.uniq.size} confirmed advisory(ies), most severe #{worst}" ]
      end
      signals << [ "unconfirmed_advisory", "advisories reported but not confirmed by their ranges" ] if advisories.any? { _1[:range_check] == "not_confirmed" }
      signals << [ "deprecated", "latest release deprecated" ] if observation["deprecated"].present?
      signals << [ "unpublished", "version in use no longer published" ] if observation["current_version_published"] == false
      signals << [ "unmaintained", ring.rationale ] if ring.ring == "hold" && ring.rationale.start_with?("No release since")
      gap_signal = { "major" => "major_behind", "minor" => "minor_behind", "patch" => "patch_behind", "none" => "current",
                     "ahead" => "not_comparable", "unknown" => "not_comparable" }.fetch(ring.version_gap)
      signals << [ gap_signal, "version gap #{ring.version_gap}" ]
      key, detail = signals.max_by { URGENCY.fetch(_1.first) }
      { "score" => URGENCY.fetch(key), "basis" => "#{key}: #{detail}" }
    end

    def effort(dependency, observation, ring, advisories)
      return { "level" => "unknown", "points" => 0, "components" => [] } if ring.version_gap == "unknown"

      components = []
      majors = majors_behind(dependency["current_version"], observation["latest_version"])
      if majors.positive?
        components << Component.("version_jump", "#{majors} major version(s) behind (#{dependency['current_version']} -> #{observation['latest_version']})",
                                 { 1 => 3, 2 => 5 }.fetch(majors, 6), 6)
      elsif ring.version_gap == "minor"
        components << Component.("version_jump", "minor update #{dependency['current_version']} -> #{observation['latest_version']}", 1, 6)
      end
      markers = Array(observation["upgrade_markers"])
      runtime_changes = markers.count { _1["kind"] == "runtime_requirement_changed" }
      module_changes = markers.count { _1["kind"] == "module_type_changed" }
      breaking = markers.count { _1["kind"] == "release_notes_breaking" }
      components << Component.("runtime_requirement", markers.find { _1["kind"] == "runtime_requirement_changed" }["detail"], 2, 2) if runtime_changes.positive?
      components << Component.("module_type", markers.find { _1["kind"] == "module_type_changed" }["detail"], 2, 2) if module_changes.positive?
      components << Component.("breaking_release_notes", "#{breaking} release note(s) mention breaking changes", [ breaking, 3 ].min, 3) if breaking.positive?
      components << Component.("replacement", "latest release is deprecated; a replacement is needed", 4, 4) if observation["deprecated"].present?
      manifests = Array(dependency["used_in"]).map { _1["manifest"] }.uniq.size
      files = dependency.dig("usage", "importing_files").to_i
      if manifests >= 3 || files >= 10
        components << Component.("breadth", "#{manifests} manifest(s), #{files} importing file(s)", 1, 1)
      end
      points = components.sum { _1["points"] }
      level = if points.zero? then ring.version_gap == "none" && advisories.none? { _1[:affects_version] } ? "none" : "low"
      elsif points <= 2 then "low"
      elsif points <= 5 then "medium"
      else "high"
      end
      { "level" => level, "points" => points, "components" => components }
    end

    def inputs(dependency, observation, ring, advisories, governance_refs)
      confirmed = advisories.select { _1[:affects_version] }
      {
        "manifests" => Array(dependency["used_in"]).map { _1["manifest"] }.uniq,
        "scopes" => Array(dependency["used_in"]).map { _1["scope"] }.uniq,
        "importing_files" => dependency.dig("usage", "importing_files"),
        "importing_files_sample" => Array(dependency.dig("usage", "importing_files_sample")),
        "gem_groups" => Array(dependency.dig("usage", "groups")),
        "governance_refs" => governance_refs,
        "version_gap" => ring.version_gap,
        "major_versions_behind" => majors_behind(dependency["current_version"], observation["latest_version"]),
        "upgrade_markers" => Array(observation["upgrade_markers"]),
        "deprecated" => observation["deprecated"].present?,
        "advisories_confirmed" => AdvisoryEvaluation::SEVERITIES.index_with { |sev| confirmed.map { _1[:advisory_id] if _1[:severity] == sev }.compact.uniq.size },
        "advisories_unconfirmed" => advisories.count { _1[:range_check] == "not_confirmed" }
      }
    end

    def majors_behind(current, latest)
      cur = current.to_s.sub(/\A[vV]/, "")[/\A\d+/]
      lat = latest.to_s.sub(/\A[vV]/, "")[/\A\d+/]
      cur && lat ? [ lat.to_i - cur.to_i, 0 ].max : 0
    end

    private_class_method :relevance, :scope_class, :urgency, :effort, :inputs, :majors_behind
  end
end
