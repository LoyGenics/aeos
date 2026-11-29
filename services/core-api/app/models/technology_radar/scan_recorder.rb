module TechnologyRadar
  # Records an aeos.technology-radar-scan/v1 document (ADR-0023): validates it
  # against the contract, accepts observations only from the company's active
  # authorized sources (URL under the source's base, fetched inside the scan
  # window), derives rings with RingPolicy, supersedes previous entries, retires
  # entries of removed or long-unrefreshed dependencies and stores the report.
  # A scan naming a schedule occurrence completes it in the same transaction and
  # is recorded at most once per occurrence.
  #
  # ADR-0028: advisory checks from an authorized advisory source are verified
  # the same way (declared dependency, version in use, URL under the source,
  # inside the scan window), recorded as advisories with the severity and range
  # check AdvisoryEvaluation derives, and feed the ring; each entry gets an
  # Assessment (relevance, urgency, expected value, upgrade effort). After a
  # recorded scan the company's Academy briefs are rebuilt.
  module ScanRecorder
    class Error < StandardError; end

    SCHEMA = "radar/technology-radar-scan.v1.schema.json".freeze
    CLOCK_SKEW = 5.minutes

    Result = Data.define(:scan, :created)

    module_function

    def record!(company:, principal:, document:, actor:, now: Time.current)
      doc = Aeos::Contracts.validate!(SCHEMA, document)
      started_at = Time.iso8601(doc["started_at"])
      finished_at = Time.iso8601(doc["finished_at"])
      raise Error, "finished_at is before started_at" if finished_at < started_at
      raise Error, "finished_at is in the future" if finished_at > now + CLOCK_SKEW

      occurrence_id = doc["schedule_occurrence_id"]
      if occurrence_id && (existing = Scan.find_by(enterprise_id: company.enterprise_id, schedule_occurrence_id: occurrence_id))
        # A replay is answered only within the scan's own company; the caller is
        # authorized for `company`, never for another company's scan (ADR-0004).
        raise Error, "schedule occurrence belongs to another company" unless existing.company_id == company.id

        return Result.new(existing, false)
      end

      result = Scan.transaction do
        occurrence = occurrence_id && leased_occurrence!(occurrence_id, company:, principal:, doc:)
        dependencies = index_dependencies!(doc)
        observations = verified_observations!(doc, company:, dependencies:, started_at:, finished_at:)
        checks = verified_advisory_checks!(doc, company:, dependencies:, started_at:, finished_at:)
        status = scan_status(dependencies, observations, doc["errors"])

        scan = Scan.create!(
          enterprise: company.enterprise, company:, repository_key: doc["repository_key"], recorded_by: principal, status:,
          schedule_occurrence: status == "failed" ? nil : occurrence, started_at:, finished_at:,
          dependencies_found: dependencies.size, errors_count: doc["errors"].size, document_sha256: Aeos::CanonicalJson.digest(doc)
        )
        # A scan that observed nothing changes nothing: it is kept as history only.
        entries, retired, advisories, advisories_retired =
          if scan.status_failed?
            [ [], Hash.new(0), [], Hash.new(0) ]
          else
            apply_entries!(scan, company:, dependencies:, observations:, checks:, now:)
          end
        ring_counts = Entry::RINGS.index_with { |ring| entries.count { _1.ring == ring } }
        report = build_report(scan, doc, entries, ring_counts, retired, observations, occurrence)
        report.merge!(advisory_report(doc, checks, advisories, advisories_retired), "assessment" => assessment_report(entries))
        scan.update!(entries_recorded: entries.size, advisories_recorded: advisories.size, ring_counts:, report:,
                     report_markdown: markdown(scan, report, entries))

        Governance::AuditEvent.record!(enterprise: company.enterprise, action: "technology_radar.scan_recorded", actor:, subject: scan,
                                       subject_key: "#{company.key}/#{scan.repository_key}",
                                       data: { status:, entries_recorded: entries.size, errors_count: scan.errors_count, ring_counts:,
                                               schedule_occurrence_id: occurrence&.id })
        Governance::Events.publish!(
          event_type: "technology_radar.scan_recorded", enterprise: company.enterprise, subject: scan, company_id: company.id, actor:,
          data: { scan_id: scan.id, repository_key: scan.repository_key, status:, dependencies_found: scan.dependencies_found,
                  entries_recorded: entries.size, errors_count: scan.errors_count, ring_counts: }
        )
        complete_occurrence!(occurrence, scan, actor:, now:) if occurrence
        Result.new(scan, true)
      end
      rebuild_academy(company, principal:, actor:, now:) unless result.scan.status_failed?
      result
    end

    # Academy briefs follow radar changes (ADR-0028). Runs after the scan has
    # committed: a builder problem never loses a recorded scan, it is logged and
    # the next build (scan or manual) catches up.
    def rebuild_academy(company, principal:, actor:, now:)
      Academy::BriefBuilder.build!(company:, principal:, actor:, now:)
    rescue StandardError => error
      Rails.logger.error({ event: "academy.build_failed", company_key: company.key, error_class: error.class.name, message: error.message.first(300) }.to_json)
      nil
    end

    def leased_occurrence!(occurrence_id, company:, principal:, doc:)
      occurrence = Scheduling::Occurrence.lock.find_by(id: occurrence_id, enterprise_id: company.enterprise_id)
      raise Error, "unknown schedule occurrence #{occurrence_id}" unless occurrence
      raise Error, "schedule occurrence belongs to another company" unless occurrence.company_id == company.id

      Scheduling::Dispatcher.verify_lease!(occurrence, principal:, attempt: doc["occurrence_attempt"])
      schedule = occurrence.schedule
      raise Error, "schedule target is #{schedule.target_kind}, not a technology radar scan" unless schedule.target_technology_radar_scan?
      unless schedule.target["repository_key"] == doc["repository_key"]
        raise Error, "repository_key #{doc['repository_key']} differs from the schedule target #{schedule.target['repository_key']}"
      end
      occurrence
    rescue Scheduling::Dispatcher::Error => error
      raise Error, error.message
    end

    def index_dependencies!(doc)
      dependencies = doc["dependencies"].index_by { [ _1["ecosystem"], _1["name"] ] }
      raise Error, "dependencies must be unique per ecosystem and name" unless dependencies.size == doc["dependencies"].size

      dependencies
    end

    # Every observation must be about a declared dependency, come from an active
    # authorized source of the same ecosystem, name a URL under that source and
    # have been retrieved during the scan.
    def verified_observations!(doc, company:, dependencies:, started_at:, finished_at:)
      sources = Source.where(enterprise_id: company.enterprise_id, company_id: company.id, status: "active").index_by(&:key)
      seen = Set.new
      doc["observations"].map do |observation|
        key = [ observation["ecosystem"], observation["name"] ]
        label = key.join(":")
        dependency = dependencies[key] or raise Error, "observation #{label} has no declared dependency"
        raise Error, "duplicate observation for #{label}" unless seen.add?(key)

        source = sources[observation["source_key"]]
        raise Error, "observation #{label}: #{observation['source_key']} is not an active authorized source of #{company.key}" unless source
        raise Error, "observation #{label}: source #{source.key} serves #{source.ecosystem}, not #{observation['ecosystem']}" unless source.ecosystem == observation["ecosystem"]
        raise Error, "observation #{label}: #{observation['source_url']} is not under #{source.base_url}" unless source.covers?(observation["source_url"])

        retrieved_at = Time.iso8601(observation["retrieved_at"])
        unless retrieved_at.between?(started_at - CLOCK_SKEW, finished_at + CLOCK_SKEW)
          raise Error, "observation #{label}: retrieved_at #{observation['retrieved_at']} is outside the scan window"
        end
        { dependency:, observation:, source:, retrieved_at: }
      end
    end

    # Every advisory check must be about a declared dependency at a version it
    # uses (current or locked), come from an active authorized advisory source
    # serving that ecosystem, name a URL under the source and fall inside the scan.
    def verified_advisory_checks!(doc, company:, dependencies:, started_at:, finished_at:)
      sources = Source.where(enterprise_id: company.enterprise_id, company_id: company.id, status: "active").index_by(&:key)
      seen = Set.new
      Array(doc["advisory_checks"]).map do |check|
        key = [ check["ecosystem"], check["name"] ]
        label = "#{key.join(':')}@#{check['version']}"
        dependency = dependencies[key] or raise Error, "advisory check #{label} has no declared dependency"
        raise Error, "duplicate advisory check for #{label}" unless seen.add?([ *key, check["version"] ])

        versions = [ dependency["current_version"], *Array(dependency["locked_versions"]) ]
        raise Error, "advisory check #{label}: #{check['version']} is not a version the repository uses (#{versions.join(', ')})" unless versions.include?(check["version"])

        source = sources[check["source_key"]]
        raise Error, "advisory check #{label}: #{check['source_key']} is not an active authorized source of #{company.key}" unless source
        raise Error, "advisory check #{label}: source #{source.key} does not serve #{check['ecosystem']} advisories" unless source.serves_advisories_for?(check["ecosystem"])
        raise Error, "advisory check #{label}: #{check['source_url']} is not under #{source.base_url}" unless source.covers?(check["source_url"])

        retrieved_at = Time.iso8601(check["retrieved_at"])
        unless retrieved_at.between?(started_at - CLOCK_SKEW, finished_at + CLOCK_SKEW)
          raise Error, "advisory check #{label}: retrieved_at #{check['retrieved_at']} is outside the scan window"
        end
        ids = check["advisories"].map { _1["id"] }
        raise Error, "advisory check #{label}: duplicate advisory ids" unless ids.uniq.size == ids.size

        evaluated = check["advisories"].map do |advisory|
          derived = AdvisoryEvaluation.evaluate(advisory, ecosystem: check["ecosystem"], version: check["version"])
          { advisory_id: advisory["id"], severity: derived.severity, version: check["version"], ecosystem: check["ecosystem"], range_check: derived.range_check,
            affects_version: derived.affects_version, fixed_versions: advisory["fixed_versions"], derived:, raw: advisory }
        end
        { key:, check:, source:, retrieved_at:, evaluated: }
      end
    end

    def scan_status(dependencies, observations, errors)
      return "failed" if observations.empty? && (dependencies.any? || errors.any?)

      errors.any? ? "partial" : "completed"
    end

    def apply_entries!(scan, company:, dependencies:, observations:, checks:, now:)
      scope = { enterprise_id: company.enterprise_id, company_id: company.id, repository_key: scan.repository_key }
      current = Entry.current.where(scope).lock.index_by { [ _1.ecosystem, _1.package_name ] }
      retired = Hash.new(0)
      checks_by_dependency = checks.group_by { _1[:key] }
      governance = GovernanceRefs.new(company.enterprise_id)

      entries = observations.map do |item|
        observation = item[:observation]
        dependency = item[:dependency]
        key = [ observation["ecosystem"], observation["name"] ]
        previous = current[key]
        if previous
          previous.update!(retired_at: now, retired_reason: "superseded")
          retired["superseded"] += 1
        end
        refs = governance.for_technology(*key)
        entry = Entry.create!(entry_attributes(scan, company, item, dependency, observation, checks_by_dependency.fetch(key, []), refs))
        previous&.update!(superseded_by: entry)
        entry
      end

      current.each do |key, entry|
        next if entry.retired_at

        if !dependencies.key?(key)
          entry.update!(retired_at: now, retired_reason: "dependency_removed")
          retired["dependency_removed"] += 1
        elsif entry.retrieved_at < now - Entry::RETENTION_DAYS.days
          entry.update!(retired_at: now, retired_reason: "stale")
          retired["stale"] += 1
        end
      end
      advisories, advisories_retired = apply_advisories!(scan, company:, scope:, dependencies:, checks:, entries:, now:)
      [ entries, retired, advisories, advisories_retired ]
    end

    def entry_attributes(scan, company, item, dependency, observation, checks, governance_refs)
      time = ->(value) { value && Time.iso8601(value) }
      evaluated = checks.flat_map { _1[:evaluated] }
      result = RingPolicy.evaluate(
        current_version: dependency["current_version"], latest_version: observation["latest_version"],
        retrieved_at: item[:retrieved_at], latest_released_at: time.(observation["latest_released_at"]),
        latest_major_released_at: time.(observation["latest_major_released_at"]),
        current_released_at: time.(observation["current_released_at"]),
        current_version_published: observation["current_version_published"], deprecated: observation["deprecated"],
        advisories: evaluated
      )
      assessment = Assessment.evaluate(dependency:, observation:, ring: result, advisories: evaluated,
                                       governance_refs: governance_refs.map { _1.slice("standard_id", "version", "range") })
      {
        enterprise: company.enterprise, company:, scan:, source: item[:source], repository_key: scan.repository_key,
        ecosystem: observation["ecosystem"], package_name: observation["name"], current_version: dependency["current_version"],
        latest_version: observation["latest_version"], current_released_at: time.(observation["current_released_at"]),
        latest_released_at: time.(observation["latest_released_at"]), version_gap: result.version_gap, ring: result.ring,
        rationale: result.rationale, deprecated_message: observation["deprecated"], used_in: dependency["used_in"],
        source_url: observation["source_url"], retrieved_at: item[:retrieved_at], content_sha256: observation["content_sha256"],
        evidence: observation.slice("http_status", "latest_major_released_at", "current_version_published", "source_key", "upgrade_markers"),
        locked_versions: Array(dependency["locked_versions"]), advisory_check: advisory_check_summary(checks),
        assessment:, relevance_score: assessment.dig("relevance", "score"), expected_value_score: assessment.dig("expected_value", "score"),
        upgrade_effort: assessment.dig("upgrade_effort", "level")
      }
    end

    # What was asked of the advisory source for this dependency in this scan;
    # nil means "not checked" (no advisory source or the query failed), never "no advisories".
    def advisory_check_summary(checks)
      return nil if checks.empty?

      {
        "source_key" => checks.first[:source].key,
        "versions_checked" => checks.map { _1[:check]["version"] },
        "retrieved_at" => checks.map { _1[:retrieved_at] }.max.utc.iso8601,
        "advisories_found" => checks.sum { _1[:evaluated].size },
        "queries" => checks.map do |item|
          item[:check].slice("version", "source_url", "request_sha256", "content_sha256", "http_status").merge("advisories" => item[:evaluated].size)
        end
      }
    end

    # Records every advisory returned by a successful check and keeps one
    # current row per (dependency, version, advisory): a repeat supersedes the
    # previous row; advisories a successful re-check no longer returns for that
    # dependency are resolved; removed dependencies and rows not refreshed for
    # the retention window retire. Dependencies whose check failed keep their
    # previous advisories until they go stale.
    def apply_advisories!(scan, company:, scope:, dependencies:, checks:, entries:, now:)
      current = Advisory.current.where(scope).lock.index_by { [ _1.ecosystem, _1.package_name, _1.version, _1.advisory_id ] }
      entries_by_key = entries.index_by { [ _1.ecosystem, _1.package_name ] }
      retired = Hash.new(0)
      reported = Set.new

      advisories = checks.flat_map do |item|
        check = item[:check]
        item[:evaluated].map do |evaluated|
          key = [ check["ecosystem"], check["name"], check["version"], evaluated[:advisory_id] ]
          reported << key
          previous = current[key]
          if previous
            previous.update!(retired_at: now, retired_reason: "superseded")
            retired["superseded"] += 1
          end
          advisory = Advisory.create!(advisory_attributes(scan, company, item, evaluated, entries_by_key[item[:key]]))
          previous&.update!(superseded_by: advisory)
          advisory
        end
      end

      checked = checks.map { _1[:key] }.to_set
      current.each do |key, advisory|
        next if advisory.retired_at || reported.include?(key)

        reason = if !dependencies.key?(key.first(2)) then "dependency_removed"
        elsif checked.include?(key.first(2)) then "resolved"
        elsif advisory.retrieved_at < now - Entry::RETENTION_DAYS.days then "stale"
        end
        next unless reason

        advisory.update!(retired_at: now, retired_reason: reason)
        retired[reason] += 1
      end
      [ advisories, retired ]
    end

    def advisory_attributes(scan, company, item, evaluated, entry)
      check = item[:check]
      raw = evaluated[:raw]
      derived = evaluated[:derived]
      time = ->(value) { value && Time.iso8601(value) }
      {
        enterprise: company.enterprise, company:, scan:, source: item[:source], entry:, repository_key: scan.repository_key,
        ecosystem: check["ecosystem"], package_name: check["name"], version: check["version"], advisory_id: raw["id"],
        aliases: raw["aliases"], summary: raw["summary"], severity: derived.severity, severity_basis: derived.severity_basis,
        cvss_score: derived.cvss_score, cvss_vector: derived.cvss_vector, database_severity: raw["database_severity"],
        affected_ranges: raw["ranges"], fixed_versions: raw["fixed_versions"], range_check: derived.range_check,
        affects_version: derived.affects_version, published_at: time.(raw["published_at"]), modified_at: time.(raw["modified_at"]),
        withdrawn_at: time.(raw["withdrawn_at"]), references: raw["references"], advisory_url: raw["url"],
        source_url: check["source_url"], request_sha256: check["request_sha256"], retrieved_at: item[:retrieved_at],
        content_sha256: check["content_sha256"]
      }
    end

    def advisory_report(doc, checks, advisories, retired)
      confirmed = advisories.select(&:affects_version)
      ecosystems = %w[npm rubygems]
      {
        "advisories" => {
          "checks" => checks.size,
          "dependencies_checked" => checks.map { _1[:key] }.uniq.size,
          "dependencies_eligible" => doc["dependencies"].count { ecosystems.include?(_1["ecosystem"]) },
          "errors" => doc["errors"].count { _1["check"] == "advisory" },
          "recorded" => advisories.size,
          "confirmed" => AdvisoryEvaluation::SEVERITIES.index_with { |sev| confirmed.count { _1.severity == sev } },
          "not_confirmed" => advisories.count { _1.range_check == "not_confirmed" },
          "withdrawn" => advisories.count { _1.range_check == "withdrawn" },
          "affected" => confirmed.sort_by { [ AdvisoryEvaluation::SEVERITY_RANK.fetch(_1.severity), _1.package_name, _1.advisory_id ] }.map do |advisory|
            { "advisory_id" => advisory.advisory_id, "ecosystem" => advisory.ecosystem, "name" => advisory.package_name,
              "version" => advisory.version, "severity" => advisory.severity, "fixed_versions" => advisory.fixed_versions,
              "url" => advisory.advisory_url }
          end,
          "retired" => %w[superseded resolved dependency_removed stale].index_with { retired[_1] }
        }
      }
    end

    def assessment_report(entries)
      top = entries.sort_by { [ -_1.expected_value_score.to_i, _1.ecosystem, _1.package_name ] }.first(10)
      {
        "formula" => Assessment::FORMULA,
        "top_expected_value" => top.map do |entry|
          { "ecosystem" => entry.ecosystem, "name" => entry.package_name, "ring" => entry.ring, "relevance" => entry.relevance_score,
            "expected_value" => entry.expected_value_score, "upgrade_effort" => entry.upgrade_effort,
            "urgency_basis" => entry.assessment&.dig("urgency", "basis") }
        end,
        "effort_counts" => Assessment::EFFORT_LEVELS.index_with { |level| entries.count { _1.upgrade_effort == level } }
      }
    end

    def complete_occurrence!(occurrence, scan, actor:, now:)
      occurrence.update!(radar_scan: scan, result: { "radar_scan_id" => scan.id, "scan_status" => scan.status,
                                                     "entries_recorded" => scan.entries_recorded, "errors_count" => scan.errors_count })
      if scan.status_failed?
        Scheduling::Dispatcher.retry_or_fail!(occurrence, actor:, now:,
                                                          error: "Radar scan #{scan.id} fetched no observations (#{scan.errors_count} errors).")
      else
        Scheduling::Dispatcher.finish!(occurrence, status: "succeeded", actor:, now:)
      end
    end

    def build_report(scan, doc, entries, ring_counts, retired, observations, occurrence)
      by_ecosystem = Entry::ECOSYSTEMS.index_with do |ecosystem|
        {
          "dependencies" => doc["dependencies"].count { _1["ecosystem"] == ecosystem },
          "observations" => doc["observations"].count { _1["ecosystem"] == ecosystem },
          "errors" => doc["errors"].count { _1["ecosystem"] == ecosystem }
        }
      end
      summarize = ->(entry) do
        { "ecosystem" => entry.ecosystem, "name" => entry.package_name, "current_version" => entry.current_version,
          "latest_version" => entry.latest_version, "version_gap" => entry.version_gap, "ring" => entry.ring, "rationale" => entry.rationale }
      end
      {
        "schema" => "aeos.technology-radar-report/v1",
        "repository_key" => scan.repository_key,
        "scan_status" => scan.status,
        "started_at" => scan.started_at.utc.iso8601,
        "finished_at" => scan.finished_at.utc.iso8601,
        "dependencies_found" => scan.dependencies_found,
        "entries_recorded" => entries.size,
        "ring_counts" => ring_counts,
        "version_gaps" => Entry::GAPS.index_with { |gap| entries.count { _1.version_gap == gap } },
        "by_ecosystem" => by_ecosystem,
        "hold" => entries.select(&:hold?).map(&summarize),
        "trial" => entries.select(&:trial?).map(&summarize),
        "assess" => entries.select(&:assess?).map(&summarize),
        "errors" => doc["errors"].map { _1.slice("ecosystem", "name", "source_key", "source_url", "http_status", "message", "check") },
        "retired" => { "superseded" => retired["superseded"], "dependency_removed" => retired["dependency_removed"], "stale" => retired["stale"] },
        "sources" => observations.group_by { _1[:source] }.map do |source, items|
          { "key" => source.key, "kind" => source.kind, "base_url" => source.base_url, "observations" => items.size }
        end,
        "thresholds" => RingPolicy.thresholds,
        "schedule_occurrence_id" => occurrence&.id,
        "occurrence_attempt" => doc["occurrence_attempt"],
        "document_sha256" => scan.document_sha256
      }
    end

    def markdown(scan, report, entries)
      line = ->(item) { "- #{item['ecosystem']} `#{item['name']}` #{item['current_version']} -> #{item['latest_version']}: #{item['rationale']}" }
      rings = report["ring_counts"]
      out = []
      out << "# Technology Radar: #{scan.repository_key}"
      out << ""
      out << "Scan #{scan.id} (#{scan.status}), #{report['started_at']} to #{report['finished_at']}."
      out << "#{report['dependencies_found']} dependencies, #{entries.size} entries from fetched responses, #{scan.errors_count} fetch errors."
      out << "Rings: adopt #{rings['adopt']}, trial #{rings['trial']}, assess #{rings['assess']}, hold #{rings['hold']}."
      %w[hold trial assess].each do |ring|
        next if report[ring].empty?

        out << ""
        out << "## #{ring.capitalize}"
        report[ring].each { out << line.(_1) }
      end
      adopt_updates = entries.select { _1.adopt? && _1.version_gap != "none" }
      unless adopt_updates.empty?
        out << ""
        out << "## Adopt with updates available"
        adopt_updates.each { |entry| out << "- #{entry.ecosystem} `#{entry.package_name}` #{entry.current_version} -> #{entry.latest_version} (#{entry.version_gap})" }
      end
      advisories = report["advisories"]
      if advisories && advisories["checks"].positive?
        confirmed = advisories["confirmed"]
        out << ""
        out << "## Security advisories"
        out << "#{advisories['checks']} advisory queries for #{advisories['dependencies_checked']} of #{advisories['dependencies_eligible']} npm/RubyGems " \
               "dependencies (#{advisories['errors']} failed): #{advisories['recorded']} advisories recorded; affecting the versions in use: " \
               "critical #{confirmed['critical']}, high #{confirmed['high']}, moderate #{confirmed['moderate']}, low #{confirmed['low']}, " \
               "unknown #{confirmed['unknown']}; #{advisories['not_confirmed']} not confirmed by their ranges, #{advisories['withdrawn']} withdrawn."
        advisories["affected"].each do |item|
          fixed = item["fixed_versions"].any? ? "fixed in #{item['fixed_versions'].first(3).join(', ')}" : "no fixed version recorded"
          out << "- #{item['severity']} #{item['advisory_id']}: #{item['ecosystem']} `#{item['name']}` #{item['version']} (#{fixed}) #{item['url']}"
        end
      end
      top = report.dig("assessment", "top_expected_value").to_a.select { _1["expected_value"].to_i.positive? }
      unless top.empty?
        out << ""
        out << "## Highest expected value (relevance x urgency / 100)"
        top.each do |item|
          out << "- #{item['ecosystem']} `#{item['name']}`: expected value #{item['expected_value']}, relevance #{item['relevance']}, " \
                 "effort #{item['upgrade_effort']} (#{item['urgency_basis']})"
        end
      end
      unless report["errors"].empty?
        out << ""
        out << "## Fetch errors (a failed release fetch records no entry; a failed advisory query leaves the dependency unchecked)"
        report["errors"].each { |error| out << "- #{error['ecosystem']} `#{error['name']}` (#{error['check'] || 'release'}): #{error['message']}" }
      end
      retired = report["retired"]
      out << ""
      out << "Retired: #{retired['superseded']} superseded, #{retired['dependency_removed']} removed from the repository, #{retired['stale']} stale."
      report["sources"].each { |source| out << "Source #{source['key']} (#{source['base_url']}): #{source['observations']} observations." }
      thresholds = report["thresholds"]
      out << "Rules: hold when a recorded advisory affects the version in use, deprecated, unpublished or no release in #{thresholds['unmaintained_days']} days; trial a new major after " \
             "#{thresholds['major_settling_days']} days, assess before; entries are fresh for #{thresholds['fresh_days']} days and retired " \
             "after #{thresholds['retention_days']} days without a refresh."
      out.join("\n")
    end

    private_class_method :leased_occurrence!, :index_dependencies!, :verified_observations!, :verified_advisory_checks!,
                         :scan_status, :apply_entries!, :entry_attributes, :advisory_check_summary, :apply_advisories!,
                         :advisory_attributes, :advisory_report, :assessment_report, :complete_occurrence!, :build_report, :markdown,
                         :rebuild_academy
  end
end
