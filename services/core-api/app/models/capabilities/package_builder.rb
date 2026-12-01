module Capabilities
  # Exports a verified or operational agent skill as an
  # aeos.capability-package/v1 document (ADR-0029). Only a person exports; the
  # package carries verified lesson content as data_only, the standards and
  # dependencies the skill was verified with, evaluation-suite descriptors
  # (case ids and acceptance criteria — never oracles or transcripts) and
  # provenance. Content that looks like a credential or personal data is refused.
  module PackageBuilder
    ACCEPTANCE = {
      "min_held_out_cases" => Aeos::CapabilityGates::MIN_HELD_OUT_CASES,
      "min_pass_rate" => Aeos::CapabilityGates::MIN_PASS_RATE.to_s,
      "max_regressions" => Aeos::CapabilityGates::MAX_REGRESSIONS,
      "assessor" => "independent_human"
    }.freeze
    # A skill verified under the cross-technology acceptance (ADR-0034) says so.
    CROSS_TECHNOLOGY_ACCEPTANCE = ACCEPTANCE.merge(
      "min_held_out_cases" => Aeos::CapabilityGates::CROSS_TECHNOLOGY_MIN_CASES,
      "min_pass_rate" => Aeos::CapabilityGates::CROSS_TECHNOLOGY_MIN_PASS_RATE.to_s
    ).freeze

    module_function

    def export!(skill:, principal:, scope:)
      actor = Governance::Actor.for_principal(principal)
      now = Time.current.utc.change(usec: 0)
      AgentSkill.transaction do
        skill.lock!
        passed = skill.latest_passed_assessment
        problems = Aeos::CapabilityGates.check_export(status: skill.status, exporter_kind: principal.kind, scope: scope.to_s, passed_assessment: passed)
        raise SkillManager.gate_error("export rejected", problems) if problems.any?

        withheld = []
        withheld_cases = []
        document = build(skill, passed, principal:, scope: scope.to_s, now:, withheld:, withheld_cases:)
        screened = ContentScreen.problems(document, "package")
        if screened.any?
          codes = screened.map { |code, _| code == "secret.detected" ? "export.secret_detected" : "export.private_data" }.uniq
          raise SkillManager::Error.new("export rejected: #{screened.map(&:last).join('; ')}", problems: codes)
        end
        document = Aeos::Contracts.validate!(Package::SCHEMA, document)

        package = Package.create!(enterprise_id: skill.enterprise_id, package_id: document["package_id"], digest: document["digest"], origin: "exported",
                                  scope: document["scope"], skill_key: skill.skill_key, source_agent_skill: skill, document:,
                                  created_by_principal: principal, created_at: now)
        Governance::Events.publish!(
          event_type: "capability_package.exported", enterprise: skill.enterprise, subject: package, actor:, company_id: skill.company_id,
          data: { package_record_id: package.id, package_id: package.package_id, digest: package.digest, skill_id: skill.id,
                  skill_key: skill.skill_key, scope: package.scope }
        )
        # Lessons left out for data rights (ADR-0040) are recorded with the export.
        SkillManager.audit!(skill, "capabilities.package_exported", actor, now, package_record_id: package.id, digest: package.digest, scope: package.scope,
                                                                                 withheld_lessons: withheld, withheld_cases:)
        package
      end
    end

    def build(skill, passed, principal:, scope:, now:, withheld: [], withheld_cases: [])
      assessments = skill.assessments.select(&:passed)
      case_runs = Execution::AgentRun.where(enterprise_id: skill.enterprise_id, id: passed.cases.flat_map(&:agent_run_ids)).to_a
      lesson_entries = lessons(skill, today: Experience::Episode.today(now), withheld:)
      document = {
        "schema" => "aeos.capability-package/v1",
        "package_id" => SecureRandom.uuid_v7,
        "exported_at" => now.iso8601,
        "authority" => "data_only",
        "scope" => scope,
        "skill" => skill_section(skill),
        "lessons" => lesson_entries.map(&:first),
        "required_standards" => {
          "standards_lock_digests" => Array(passed.environment_fingerprints).filter_map { _1["standards_lock_digest"] }.uniq.sort,
          "registry_refs" => lesson_entries.filter_map(&:last).uniq.sort_by { [ _1["item_type"], _1["key"], _1["version"] ] }
        },
        "evaluation_suite" => {
          "acceptance" => passed.acceptance_rule == "cross_technology" ? CROSS_TECHNOLOGY_ACCEPTANCE : ACCEPTANCE,
          "cases" => passed.cases.includes(:work_order).map do |kase|
            # Requirement text of a confidential or restricted Work Order never leaves in a
            # package (ADR-0040, QA4-CP-3): the case keeps its id, its criteria are withheld.
            classification = kase.work_order.data_classification
            if classification == "internal"
              { "case_id" => kase.id, "acceptance_criteria" => SkillFacts.acceptance_criteria(kase.work_order) }
            else
              withheld_cases << { "case_id" => kase.id, "reason" => "data_classification:#{classification}" }
              { "case_id" => kase.id, "acceptance_criteria" => [] }
            end
          end
        },
        "dependencies" => {
          "tools" => Array(passed.environment_fingerprints).flat_map { _1["tools"] }.uniq.sort,
          "runtimes" => SkillFacts.runtimes(case_runs),
          "registry_items" => skill.source_registry_skill? ? [ registry_ref(skill.registry_item_version) ] : []
        },
        "compatibility" => { "environments" => Array(passed.environment_fingerprints) },
        "provenance" => {
          "source_enterprise_id" => skill.enterprise_id,
          "source_company_key" => skill.company.key,
          "source_department_key" => department_key(skill),
          "source_agent_handle" => skill.agent.handle,
          "source_skill_id" => skill.id,
          "source_origin" => skill.origin,
          "assessment_ids" => assessments.map(&:id).sort,
          "evidence_digests" => skill.evidence.map(&:digest).uniq.sort,
          "exported_by_principal_id" => principal.id,
          "practice_cost" => SkillFacts.cost(skill.enterprise_id, skill.evidence.select { _1.purpose == "practice" }.filter_map(&:agent_run_id))
        }
      }
      document.merge("digest" => Package.digest_of(document))
    end

    def skill_section(skill)
      if skill.source_registry_skill?
        version = skill.registry_item_version
        { "key" => skill.skill_key, "source" => "registry_skill", "version" => version.version, "registry_digest" => version.digest,
          "title" => version.content.dig("manifest", "title") }
      else
        { "key" => skill.skill_key, "source" => "capability", "version" => nil, "registry_digest" => nil, "title" => skill.capability.name }
      end
    end

    # [[package lesson entry, registry ref or nil], …] for lesson-version
    # evidence whose lesson is still verified, promoted or monitored, not past
    # its review date, and whose source episodes may leave (ADR-0040: none past
    # its retention date, each production episode with a person's reuse consent).
    # Lessons left out for data rights are appended to `withheld`.
    def lessons(skill, today: Experience::Episode.today, withheld: [])
      versions = skill.evidence.select { _1.kind == "lesson_version" }.filter_map(&:lesson_version_id)
      Experience::LessonVersion.where(enterprise_id: skill.enterprise_id, id: versions).includes(:lesson, registry_item_version: :registry_item)
                               .order(:lesson_id, :version).filter_map do |version|
        lesson = version.lesson
        # Stale lessons (past their review date, ADR-0031) are never exported, swept or not.
        next unless Aeos::LessonGates::RETRIEVABLE_STATUSES.include?(lesson.status) && !lesson.stale? && version.distillation_level != "L0"

        if (refusal = Experience::LessonReuse.export_refusal(lesson, today:))
          withheld << { "lesson_key" => lesson.key, "version" => version.version, "reason" => refusal }
          next
        end

        content = lesson_content(version)
        entry = {
          "lesson_key" => lesson.key, "version" => version.version, "distillation_level" => version.distillation_level,
          "status_at_export" => lesson.status, "source_digest" => version.digest, "authority" => "data_only",
          "content" => content, "content_digest" => Aeos::CanonicalJson.digest(content)
        }
        [ entry, version.registry_item_version && registry_ref(version.registry_item_version) ]
      end
    end

    # The exported content of a lesson version; its canonical digest is the
    # package lesson's content_digest.
    def lesson_content(version)
      document = version.document
      {
        "title" => document["title"], "mechanism" => document["mechanism"], "applicability" => document["applicability"] || {},
        "limitations" => Array(document["limitations"]), "recommendation" => document["recommendation"]
      }
    end

    def registry_ref(version)
      { "item_type" => version.registry_item.item_type, "key" => version.registry_item.key, "version" => version.version, "digest" => version.digest }
    end

    def department_key(skill)
      Workforce::PositionAssignment.current.where(enterprise_id: skill.enterprise_id, agent_id: skill.agent_id)
                                   .joins(position: :org_unit).where(org_units: { company_id: skill.company_id })
                                   .order(primary: :desc, started_at: :asc).pick("org_units.key")
    end
  end
end
