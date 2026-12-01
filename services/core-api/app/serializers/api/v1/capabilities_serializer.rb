module Api
  module V1
    # JSON for agent capability profiles, skills, evidence, assessments,
    # packages and transfers (ADR-0029).
    module CapabilitiesSerializer
      module_function

      def skill(skill)
        latest_passed = skill.latest_passed_assessment
        proficiency = skill.proficiency
        # pass_rate of the latest assessment when it passed (proficiency is derived only from that).
        proficiency = proficiency.merge("pass_rate" => proficiency["assessment_id"] ? latest_passed.pass_rate : nil)
        {
          id: skill.id,
          agent: OrganizationSerializer.agent_ref(skill.agent),
          company: OrganizationSerializer.company_ref(skill.company),
          skill_key: skill.skill_key,
          skill_source: skill.skill_source,
          registry_version: skill.registry_version,
          registry_digest: skill.registry_digest,
          status: skill.status,
          status_reason: skill.status_reason,
          origin: skill.origin,
          proficiency:,
          evidence_count: skill.evidence.size,
          assessment_count: skill.assessments.size,
          environment_fingerprints: latest_passed ? Array(latest_passed.environment_fingerprints) : [],
          known_weaknesses: skill.known_weaknesses,
          practice_work_order_key: skill.practice_assignment&.work_order&.key,
          transfer_id: skill.transfer&.id,
          transfer: skill.transfer && transfer_summary(skill.transfer),
          verified_at: time(skill.verified_at),
          created_at: time(skill.created_at),
          updated_at: time(skill.updated_at)
        }
      end

      def skill_detail(skill)
        skill(skill).merge(
          events: skill.events.map { event(_1) },
          evidence: skill.evidence.map { evidence(_1) },
          assessments: skill.assessments.map { assessment(_1) }
        )
      end

      def event(event)
        {
          id: event.id, event_type: event.event_type, from_status: event.from_status, to_status: event.to_status,
          actor_type: event.actor_type, actor_principal_id: event.actor_principal_id, reason: event.reason, data: event.data,
          occurred_at: time(event.occurred_at)
        }
      end

      def evidence(evidence)
        {
          id: evidence.id, kind: evidence.kind, purpose: evidence.purpose, work_order_id: evidence.work_order_id,
          agent_run_id: evidence.agent_run_id, episode_id: evidence.episode_id, lesson_version_id: evidence.lesson_version_id,
          data_origin: evidence.data_origin, regression_count: evidence.regression_count, facts: evidence.facts, digest: evidence.digest,
          recorded_by_principal_id: evidence.recorded_by_principal_id, recorded_at: time(evidence.recorded_at)
        }
      end

      def assessment(assessment)
        {
          id: assessment.id, skill_id: assessment.agent_skill_id, transfer_id: assessment.capability_transfer_id,
          assessor_principal_id: assessment.assessor_principal_id, passed: assessment.passed, case_count: assessment.case_count,
          passed_case_count: assessment.passed_case_count, pass_rate: assessment.pass_rate, regression_count: assessment.regression_count,
          outcome_problems: assessment.outcome_problems, environment_fingerprints: assessment.environment_fingerprints,
          acceptance_rule: assessment.acceptance_rule, cost: assessment.cost, digest: assessment.digest, assessed_at: time(assessment.assessed_at),
          cases: assessment.cases.map do |kase|
            { work_order_id: kase.work_order_id, result: kase.result, failure_codes: kase.failure_codes, regression_count: kase.regression_count,
              agent_run_ids: kase.agent_run_ids, episode_ids: kase.episode_ids }
          end
        }
      end

      # The snapshot is shown only when every skill in it belongs to a company
      # the caller can see; the digest always covers the full snapshot. The
      # reason names the skill key and status change of the skill that changed,
      # which is in this snapshot or (once revoked) only in the previous one, so
      # it is withheld when either names a company the caller cannot see.
      def profile_version(version, visible_company_ids:, previous: nil)
        withheld = invisible_companies?(version, visible_company_ids)
        reason_withheld = withheld || invisible_companies?(previous, visible_company_ids)
        {
          version: version.version, reason: reason_withheld ? nil : version.reason, digest: version.digest,
          skill_count: Array(version.snapshot["skills"]).size,
          created_by_principal_id: version.created_by_principal_id, created_at: time(version.created_at),
          snapshot_withheld: withheld, snapshot: withheld ? nil : version.snapshot
        }
      end

      def invisible_companies?(version, visible_company_ids)
        return false unless version

        (Array(version.snapshot["skills"]).map { _1["company_id"] }.uniq - visible_company_ids).any?
      end

      def package(package)
        document = package.document
        {
          id: package.id, package_id: package.package_id, digest: package.digest, origin: package.origin, scope: package.scope,
          skill_key: package.skill_key, source_skill_id: package.source_agent_skill_id, created_by_principal_id: package.created_by_principal_id,
          created_at: time(package.created_at), document:,
          lesson_count: Array(document["lessons"]).size, case_count: Array(document.dig("evaluation_suite", "cases")).size
        }
      end

      def transfer(transfer)
        {
          id: transfer.id,
          status: transfer.status,
          package: { id: transfer.package.id, digest: transfer.package_digest, origin: transfer.package.origin, scope: transfer.package.scope,
                     skill_key: transfer.package.skill_key },
          recipient_agent: OrganizationSerializer.agent_ref(transfer.recipient_agent),
          recipient_company: OrganizationSerializer.company_ref(transfer.recipient_company),
          recipient_skill_id: transfer.recipient_skill_id,
          recipient_skill_status: transfer.recipient_skill.status,
          source_kind: transfer.source_kind,
          source_company: transfer.source_company && OrganizationSerializer.company_ref(transfer.source_company),
          scope: transfer.scope,
          compatibility: transfer.compatibility,
          compatibility_class: transfer.compatibility_class,
          negative_transfer: transfer.negative_transfer,
          negative_transfer_detected_at: time(transfer.negative_transfer_detected_at),
          negative_transfer_finding: transfer.negative_transfer_finding,
          quarantine_recommended: transfer.quarantine_recommended?,
          cost: transfer.cost,
          imported_by_principal_id: transfer.imported_by_principal_id,
          decided_at: time(transfer.decided_at),
          regressed_at: time(transfer.regressed_at),
          quarantined: transfer.quarantined?,
          quarantined_at: time(transfer.quarantined_at),
          quarantine_reason: transfer.quarantine_reason,
          rolled_back_at: time(transfer.rolled_back_at),
          created_at: time(transfer.created_at)
        }
      end

      # Lessons are the recipient's context: content a cross-technology transfer
      # withholds (ADR-0034) is left out and listed under recipient_context.withheld.
      def transfer_detail(transfer)
        context = ::Capabilities::Transfers.recipient_context(transfer)
        transfer(transfer).merge(
          lessons: context["lessons"],
          recipient_context: context.slice("authority", "required_standards", "dependencies", "withheld"),
          evaluation_suite: transfer.package.document["evaluation_suite"],
          assessments: transfer.assessments.includes(:cases).order(:assessed_at, :id).map { assessment(_1) }
        )
      end

      def transfer_summary(transfer)
        {
          id: transfer.id, status: transfer.status, compatibility_class: transfer.compatibility_class,
          quarantine_recommended: transfer.quarantine_recommended?, negative_transfer_detected_at: time(transfer.negative_transfer_detected_at)
        }
      end

      # Result of POST /capability_packages/compatibility (a dry run).
      def compatibility_dry_run(source, company, evaluations)
        document = source.document
        {
          package: { package_id: document["package_id"], digest: document["digest"], skill_key: document.dig("skill", "key"), scope: document["scope"],
                     source_kind: source.kind },
          recipient_company: OrganizationSerializer.company_ref(company),
          evaluations: evaluations.map do |entry|
            { recipient_agent: OrganizationSerializer.agent_ref(entry["agent"]), outcome: entry["outcome"], skip_reason: entry["skip_reason"],
              compatibility: entry["compatibility"] }
          end
        }
      end

      def time(value) = value&.utc&.iso8601
    end
  end
end
