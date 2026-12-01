module Academy
  # Builds a company's AI Academy briefs (ADR-0028) from verified inputs only:
  #
  #   security_advisory  one per advisory id that affects a version in use
  #                      (recorded by a radar scan, confirmed by its ranges)
  #   major_upgrade      one per dependency and newer major line on the radar
  #   deprecation        one per dependency whose latest release is deprecated
  #   unmaintained       one per dependency on hold for having no release in 2 years
  #   verified_lesson    one per production lesson at verified, promoted or monitored
  #
  # Text comes from fixed templates over recorded fields; untrusted text
  # (advisory summaries, deprecation messages, lesson mechanisms) is quoted as
  # data. No model is called. Deduplication: one current brief per topic_key and
  # company (several repositories or packages sharing a topic share one brief);
  # an identical document is left alone (unchanged), the same content over
  # newer evidence appends a version (refreshed), different content appends a
  # version (superseded); topics whose inputs disappeared are retired.
  module BriefBuilder
    TEMPLATE_VERSION = 1
    LESSON_STATUSES = Aeos::LessonGates::RETRIEVABLE_STATUSES
    SEVERITY_LABEL = { "critical" => "critical", "high" => "high", "moderate" => "moderate", "low" => "low", "unknown" => "unknown" }.freeze

    Result = Data.define(:company, :topics) do
      def count(outcome) = topics.count { _1[:outcome] == outcome }
      def current = topics.count { _1[:outcome] != "retired" }
    end

    module_function

    def build!(company:, principal:, actor:, now: Time.current)
      Brief.transaction do
        # One build per company at a time (the partial unique index is the backstop).
        Brief.connection.execute(Brief.sanitize_sql_array([ "SELECT pg_advisory_xact_lock(hashtext(?))", "academy-briefs:#{company.id}" ]))
        context = Context.new(company)
        documents = radar_documents(context) + lesson_documents(context)
        current = Brief.current.where(enterprise_id: company.enterprise_id, company_id: company.id).lock.index_by(&:topic_key)
        topics = documents.map { |candidate| apply!(candidate, current.delete(candidate[:document]["topic_key"]), company:, principal:, now:) }
        current.each_value do |brief|
          brief.update!(retired_at: now, retired_reason: "source_retired")
          topics << { topic_key: brief.topic_key, outcome: "retired", brief_id: brief.id }
        end
        stale = topics.select { _1[:outcome] == "unchanged" }.filter_map { |topic| Brief.find(topic[:brief_id]) }
                      .select { _1.evidence_observed_at && _1.evidence_observed_at < now - Brief::RETENTION_DAYS.days }
        stale.each do |brief|
          brief.update!(retired_at: now, retired_reason: "stale")
          topics.find { _1[:brief_id] == brief.id }[:outcome] = "retired"
        end

        result = Result.new(company, topics)
        Governance::AuditEvent.record!(
          enterprise: company.enterprise, action: "academy.briefs_built", actor:, subject: company, subject_key: company.key,
          data: { created: result.count("created"), superseded: result.count("superseded"), refreshed: result.count("refreshed"),
                  unchanged: result.count("unchanged"), retired: result.count("retired") }
        )
        result
      end
    end

    def apply!(candidate, previous, company:, principal:, now:)
      document = Aeos::Contracts.validate!(Brief::SCHEMA, candidate[:document])
      digest = hexdigest(document)
      topic_key = document["topic_key"]
      return { topic_key:, outcome: "unchanged", brief_id: previous.id } if previous&.digest == digest

      inputs_digest = hexdigest(semantic(document))
      outcome = if previous.nil? then "created"
      elsif previous.inputs_digest == inputs_digest then "refreshed"
      else "superseded"
      end
      previous&.update!(retired_at: now, retired_reason: "superseded")
      version = Brief.where(enterprise_id: company.enterprise_id, company_id: company.id, topic_key:).maximum(:version).to_i + 1
      brief = Brief.create!(
        enterprise: company.enterprise, company:, topic_key:, kind: document["kind"], version:, title: document["title"],
        summary: document["summary"], document:, digest:, inputs_digest:, body_markdown: markdown(document),
        priority: candidate[:priority], priority_basis: candidate[:priority_basis],
        target_role_keys: document.dig("targets", "roles").map { _1["key"] },
        target_capability_keys: document.dig("targets", "capabilities").map { _1["key"] },
        evidence_observed_at: document["evidence_observed_at"] && Time.iso8601(document["evidence_observed_at"]),
        generated_at: now, generated_by: principal
      )
      previous&.update!(superseded_by: brief)
      { topic_key:, outcome:, brief_id: brief.id }
    end

    # The document without the evidence pointers that change on every refetch
    # (record ids, response digests, retrieval times): equal semantic digests
    # mean the same content over newer evidence.
    def semantic(document)
      document.except("evidence_observed_at").merge("sources" => document["sources"].map { _1.slice("kind", "ref", "url") })
    end

    def hexdigest(value) = Digest::SHA256.hexdigest(Aeos::CanonicalJson.generate(value))

    # Retires the current lesson briefs (any company) of lessons that may no longer
    # be reused (ADR-0040: their evidence relies only on episodes past retention),
    # as the next build would. Returns how many were retired; idempotent.
    def retire_lesson_topics!(enterprise_id:, lesson_keys:, now:)
      return 0 if lesson_keys.empty?

      Brief.transaction do
        briefs = Brief.current.where(enterprise_id:, kind: "verified_lesson", topic_key: lesson_keys.map { "lesson:#{_1}" }).lock.to_a
        briefs.each { _1.update!(retired_at: now, retired_reason: "source_retired") }
        briefs.size
      end
    end

    # Everything the templates read, loaded once per build.
    class Context
      attr_reader :company, :entries, :advisories, :governance, :roles

      def initialize(company)
        @company = company
        scope = { enterprise_id: company.enterprise_id, company_id: company.id }
        @entries = TechnologyRadar::Entry.current.where(scope).includes(:source).order(:ecosystem, :package_name, :repository_key).to_a
        @advisories = TechnologyRadar::Advisory.current.where(scope).where(affects_version: true).includes(:source).order(:advisory_id, :package_name, :version).to_a
        @governance = TechnologyRadar::GovernanceRefs.new(company.enterprise_id)
        @roles = Workforce::Role.current.where(enterprise_id: company.enterprise_id).index_by(&:key)
      end

      def lessons
        candidates = Experience::Lesson.where(enterprise_id: company.enterprise_id, status: LESSON_STATUSES, data_origin: "production")
                                       .where(company_id: [ nil, company.id ]).where.not(distillation_level: "L0").order(:key).to_a
                                       .reject { |lesson| [ lesson.applicability&.dig("data_origin"), lesson.evaluation_evidence&.dig("data_origin") ].include?("synthetic_fixture") }
                                       .reject(&:stale?) # past its review date (ADR-0031), even before the sweep records it
        # Relying only on episodes past their retention date (ADR-0040), swept or not.
        reuse = Experience::LessonReuse.facts(candidates)
        candidates.reject { reuse[_1.id]["evidence_expired"] }
      end

      def entry_for(advisory)
        entries.find { _1.id == advisory.radar_entry_id }
      end
    end

    # ---------------------------------------------------------------- radar

    def radar_documents(context)
      docs = []
      context.advisories.group_by(&:advisory_id).each { |id, rows| docs << advisory_document(context, id, rows) }
      context.entries.select { _1.version_gap == "major" }
             .group_by { [ _1.ecosystem, _1.package_name, _1.latest_version.to_s[/\d+/] ] }
             .each_value { |rows| docs << entry_document(context, "major_upgrade", rows) }
      context.entries.select { _1.hold? && _1.deprecated_message.present? }.group_by { [ _1.ecosystem, _1.package_name ] }
             .each_value { |rows| docs << entry_document(context, "deprecation", rows) }
      context.entries.select { _1.hold? && _1.rationale.start_with?("No release since") }.group_by { [ _1.ecosystem, _1.package_name ] }
             .each_value { |rows| docs << entry_document(context, "unmaintained", rows) }
      docs
    end

    def advisory_document(context, advisory_id, rows)
      first = rows.first
      entries = rows.filter_map { context.entry_for(_1) }.uniq
      sources = rows.map { advisory_source(_1) } + entries.map { entry_source(_1) }
      packages = rows.map { "#{_1.ecosystem} #{_1.package_name} #{_1.version}" }.uniq
      repositories = rows.map(&:repository_key).uniq
      fixed = rows.flat_map(&:fixed_versions).uniq
      aliases = rows.flat_map(&:aliases).uniq
      severity = TechnologyRadar::AdvisoryEvaluation.most_severe(rows.map(&:severity))
      title = packages.size == 1 ? "#{advisory_id} (#{severity}) affects #{packages.first}" : "#{advisory_id} (#{severity}) affects #{packages.size} dependencies"
      summary = "The authorized advisory source #{first.source.key} reports #{advisory_id} (#{severity}#{aliases.any? ? ", #{aliases.first(3).join(', ')}" : ''}) " \
                "for #{packages.join(', ')} as used in #{repositories.join(', ')}; " \
                "#{fixed.any? ? "fixed in #{fixed.first(5).join(', ')}" : 'no fixed version recorded'}." \
                "#{first.summary.present? ? " Source summary (quoted data): \"#{quote(first.summary, 300)}\"." : ''}"
      facts = rows.each_with_index.flat_map do |row, index|
        [
          fact("Affected dependency", "#{row.ecosystem} #{row.package_name} #{row.version} (#{row.repository_key})", index),
          fact("Severity", severity_text(row), index),
          fact("Range check", range_text(row), index)
        ]
      end
      facts << fact("Fixed versions", fixed.any? ? fixed.first(10).join(", ") : "none recorded", 0)
      facts << fact("Published / modified", "#{day(first.published_at)} / #{day(first.modified_at)}", 0)
      entries.each_with_index do |entry, offset|
        facts << fact("Radar ring", "#{entry.package_name}: #{entry.ring}; relevance #{entry.relevance_score || 'n/a'}, expected value #{entry.expected_value_score || 'n/a'}", rows.size + offset)
      end
      questions = entries.first(2).map { "Which code paths in #{_1.repository_key} use #{_1.package_name}?" }
      questions << "What changed between #{first.package_name} #{first.version} and #{fixed.first}?" if fixed.any?
      questions << "Does the affected functionality of #{advisory_id} apply to how #{repositories.first} uses #{first.package_name}?"
      dependencies = rows.map { [ _1.ecosystem, _1.package_name ] }.uniq
      document = base_document(
        topic_key: "advisory:#{advisory_id}", kind: "security_advisory", title:, summary:, facts:, questions:, sources:,
        roles: technology_roles(context, dependencies) + task_roles(context, "security_fix", dependencies),
        observed_at: (rows.map(&:retrieved_at) + entries.map(&:retrieved_at)).max
      )
      # This advisory's own expected value: the affected entry's relevance x the advisory's severity weight.
      weight = TechnologyRadar::Assessment::URGENCY.fetch("advisory_#{severity}")
      top = entries.select(&:relevance_score).max_by(&:relevance_score)
      if top
        { document:, priority: (top.relevance_score * weight / 100.0).round,
          priority_basis: "relevance of #{top.package_name} (#{top.relevance_score}) x severity #{severity} (#{weight}) / 100" }
      else
        { document:, priority: weight, priority_basis: "severity #{severity} (#{weight}); no assessed radar entry for the dependency" }
      end
    end

    def entry_document(context, kind, rows)
      first = rows.first
      sources = rows.map { entry_source(_1) }
      repositories = rows.map(&:repository_key).uniq
      name = "#{first.package_name} (#{first.ecosystem})"
      major = first.latest_version.to_s[/\d+/]
      case kind
      when "major_upgrade"
        topic_key = "upgrade:#{first.ecosystem}:#{first.package_name}:#{major}"
        title = "Upgrade #{name} to major #{major}"
        summary = "#{first.package_name} #{first.current_version} is behind the latest major line #{first.latest_version} in #{repositories.join(', ')}. " \
                  "Radar ring #{first.ring}: #{first.rationale}"
        questions = [ "Which breaking changes in #{first.package_name} #{major} affect the APIs #{repositories.first} uses?",
                      "Which manifests and files that use #{first.package_name} would the upgrade touch?" ]
        task = "dependency_update"
      when "deprecation"
        topic_key = "deprecation:#{first.ecosystem}:#{first.package_name}"
        title = "#{name} is deprecated"
        summary = "The source marks #{first.package_name} #{first.latest_version} as deprecated (quoted data): \"#{quote(first.deprecated_message, 300)}\". " \
                  "In use: #{first.current_version} in #{repositories.join(', ')}."
        questions = [ "Which maintained package could replace #{first.package_name} for how #{repositories.first} uses it?",
                      "Which files depend on #{first.package_name}?" ]
        task = "dependency_update"
      else
        topic_key = "unmaintained:#{first.ecosystem}:#{first.package_name}"
        title = "#{name} looks unmaintained"
        summary = "#{first.rationale} In use: #{first.current_version} in #{repositories.join(', ')}."
        questions = [ "Is #{first.package_name} still the right choice for #{repositories.first}, or is a maintained alternative available?",
                      "What would it cost to replace #{first.package_name}?" ]
        task = "dependency_update"
      end
      facts = rows.each_with_index.flat_map do |entry, index|
        effort = entry.assessment&.dig("upgrade_effort")
        markers = Array(entry.evidence&.dig("upgrade_markers"))
        [
          fact("Version in use", "#{entry.current_version} (#{entry.repository_key}; #{Array(entry.used_in).map { _1['manifest'] }.uniq.first(3).join(', ')})", index),
          fact("Latest release", "#{entry.latest_version}#{entry.latest_released_at ? " released #{day(entry.latest_released_at)}" : ''}", index),
          fact("Radar ring", "#{entry.ring}: #{entry.rationale}", index),
          (fact("Upgrade effort", "#{effort['level']} (#{effort['points']} points: #{effort['components'].map { _1['input'] }.join('; ').presence || 'no effort signals'})", index) if effort),
          (fact("Upgrade markers", markers.map { "#{_1['version']}: #{_1['detail']}" }.first(5).join("; "), index) if markers.any?),
          (fact("Relevance", "#{entry.relevance_score} (expected value #{entry.expected_value_score})", index) if entry.relevance_score)
        ].compact
      end
      top = rows.max_by { _1.expected_value_score.to_i }
      document = base_document(
        topic_key:, kind:, title:, summary:, facts:, questions:, sources:,
        roles: technology_roles(context, [ [ first.ecosystem, first.package_name ] ]) + task_roles(context, task, [ [ first.ecosystem, first.package_name ] ]),
        observed_at: rows.map(&:retrieved_at).max
      )
      { document:, priority: top.expected_value_score.to_i,
        priority_basis: top.expected_value_score ? "highest expected value of its radar entries (#{top.repository_key}: #{top.expected_value_score})" : "no assessment recorded" }
    end

    def advisory_source(advisory)
      { "kind" => "radar_advisory", "id" => advisory.id, "ref" => "#{advisory.advisory_id} for #{advisory.ecosystem} #{advisory.package_name}@#{advisory.version}",
        "url" => advisory.source_url, "digest" => advisory.content_sha256, "observed_at" => advisory.retrieved_at.utc.iso8601 }
    end

    def entry_source(entry)
      { "kind" => "radar_entry", "id" => entry.id, "ref" => "#{entry.ecosystem} #{entry.package_name} #{entry.current_version} -> #{entry.latest_version} (#{entry.repository_key})",
        "url" => entry.source_url, "digest" => entry.content_sha256, "observed_at" => entry.retrieved_at.utc.iso8601 }
    end

    def severity_text(row)
      parts = []
      parts << "database label #{row.database_severity}" if row.severity_basis == "database"
      parts << "CVSS v3 #{row.cvss_score.to_f}" if row.cvss_score
      parts << "no database label" if row.severity_basis == "cvss_v3"
      "#{row.severity} (#{parts.join('; ').presence || 'no usable severity'})"
    end

    def range_text(row)
      case row.range_check
      when "in_range" then "#{row.version} lies inside a recorded affected range"
      when "listed" then "#{row.version} is in the source's affected-versions list"
      else row.range_check
      end
    end

    # ---------------------------------------------------------------- lessons

    def lesson_documents(context)
      lessons = context.lessons
      evaluations = Experience::Lesson.latest_evaluations(lessons)
      lessons.map { lesson_document(_1, evaluations[_1.id]) }
    end

    def lesson_document(lesson, evaluation)
      recommendation = lesson.recommendation.is_a?(Hash) ? lesson.recommendation : {}
      evaluation_text = evaluation ? "#{evaluation.passed_case_count}/#{evaluation.case_count} passing held-out cases, #{evaluation.regression_count} regressions" : "no evaluation on record"
      facts = [
        fact("Status", "#{lesson.status} (#{lesson.distillation_level}), version #{lesson.version}", 0),
        fact("Evidence level", lesson.evidence_level, 0),
        fact("Held-out evaluation", evaluation_text, 0)
      ]
      facts << fact("Recommendation", "#{recommendation['action']}: #{recommendation['subject']}", 0) if recommendation["action"].present?
      limitations = Array(lesson.limitations).map(&:to_s).reject(&:blank?)
      facts << fact("Limitations (quoted data)", quote(limitations.first(5).join(" | "), 900), 0) if limitations.any?
      capabilities = Array(lesson.applicability&.dig("capabilities")).map(&:to_s).reject(&:blank?).uniq.first(30)
      document = base_document(
        topic_key: "lesson:#{lesson.key}", kind: "verified_lesson", title: "Verified lesson: #{lesson.title}".first(200),
        summary: "Lesson #{lesson.key} v#{lesson.version} (#{lesson.distillation_level}, #{lesson.status}): #{evaluation_text}. " \
                 "Mechanism (quoted data): \"#{quote(lesson.mechanism, 500)}\"",
        facts:, questions: [ "Where in your current work does the situation described by #{lesson.key} occur?",
                             "Which limitations of #{lesson.key} apply to your tasks?" ],
        sources: [ { "kind" => "experience_lesson", "id" => lesson.id, "ref" => "#{lesson.key}@#{lesson.version}", "url" => nil,
                     "digest" => lesson.digest.delete_prefix("sha256:"), "observed_at" => lesson.verified_at&.utc&.iso8601 } ],
        roles: [], capabilities: capabilities.map { { "key" => _1, "basis" => "lesson applicability lists capability #{_1}" } },
        observed_at: nil
      )
      promoted = %w[promoted monitored].include?(lesson.status)
      { document:, priority: promoted ? 60 : 50, priority_basis: promoted ? "lesson #{lesson.status}: fixed priority 60" : "verified lesson: fixed priority 50" }
    end

    # ---------------------------------------------------------------- shared

    def base_document(topic_key:, kind:, title:, summary:, facts:, questions:, sources:, roles:, observed_at:, capabilities: [])
      {
        "schema" => "aeos.academy-brief/v1",
        "topic_key" => topic_key.first(254),
        "kind" => kind,
        "title" => title.first(200),
        "authority" => "data_only",
        "generation" => { "method" => "deterministic_template", "template" => "academy-brief/#{kind}@#{TEMPLATE_VERSION}" },
        "summary" => summary.first(1000),
        "key_facts" => facts.first(30),
        "study_questions" => questions.map { _1.first(299).delete_suffix("?") + "?" }.first(10),
        "sources" => sources.first(50),
        "targets" => { "roles" => roles.uniq { _1["key"] }.first(30), "capabilities" => capabilities.first(30) },
        "evidence_observed_at" => observed_at&.utc&.iso8601
      }
    end

    def technology_roles(context, dependencies)
      dependencies.flat_map do |ecosystem, name|
        context.governance.for_technology(ecosystem, name).filter_map do |ref|
          next if ref["owner"].blank?

          { "key" => ref["owner"], "basis" => "owner of #{ref['standard_id']}, which applies to #{TechnologyRadar::GovernanceRefs.technology_name(ecosystem, name)}" }
        end
      end
    end

    def task_roles(context, task_type, dependencies)
      technologies = dependencies.map { TechnologyRadar::GovernanceRefs.technology_name(*_1) }
      context.governance.for_task_type(task_type, technologies:).filter_map do |ref|
        { "key" => ref["owner"], "basis" => "owner of #{ref['standard_id']}, which applies to #{task_type} tasks" } if ref["owner"].present?
      end
    end

    def fact(label, value, source_index)
      { "label" => label.first(80), "value" => value.to_s.first(1000).presence || "n/a", "source_index" => source_index }
    end

    # Untrusted text as one quoted line: no newlines, no double quotes that could end the quote.
    def quote(text, max)
      text.to_s.gsub(/\s+/, " ").tr('"', "'").strip.first(max)
    end

    def day(time) = time ? time.utc.to_date.iso8601 : "unknown"

    def markdown(document)
      out = [ "# #{document['title']}", "", "_Study material (authority: data_only). Built by #{document.dig('generation', 'template')} from the sources below; not an instruction._", "",
              document["summary"], "", "## Key facts" ]
      document["key_facts"].each { out << "- #{_1['label']}: #{_1['value']} [#{_1['source_index'] + 1}]" }
      if document["study_questions"].any?
        out << "" << "## Study questions"
        document["study_questions"].each { out << "- #{_1}" }
      end
      out << "" << "## Sources"
      document["sources"].each_with_index do |source, index|
        out << "#{index + 1}. #{source['kind']} #{source['ref']}#{source['url'] ? " (#{source['url']})" : ''}, sha256 #{source['digest'][0, 12]}..., observed #{source['observed_at'] || 'n/a'}"
      end
      roles = document.dig("targets", "roles")
      capabilities = document.dig("targets", "capabilities")
      out << "" << "## Targets"
      out << (roles.any? ? "Roles: #{roles.map { "#{_1['key']} (#{_1['basis']})" }.join('; ')}" : "Roles: none derived")
      out << (capabilities.any? ? "Capabilities: #{capabilities.map { _1['key'] }.join(', ')}" : "Capabilities: none derived")
      out.join("\n")
    end

    private_class_method :apply!, :semantic, :hexdigest, :radar_documents, :advisory_document, :entry_document, :advisory_source, :entry_source,
                         :severity_text, :range_text, :lesson_documents, :lesson_document, :base_document, :technology_roles, :task_roles,
                         :fact, :quote, :day, :markdown
  end
end
