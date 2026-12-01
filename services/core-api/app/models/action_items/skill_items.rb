module ActionItems
  # Shared rules and eligibility for held-out skill and transfer assessments
  # (ADR-0029). The thresholds come from Aeos::CapabilityGates and the excluded
  # principals from Capabilities::SkillFacts, which Capabilities::SkillManager
  # uses when the assessment is recorded.
  module SkillItems
    module_function

    def assessment_rule(company, after: nil)
      rate = Aeos::CapabilityGates::MIN_PASS_RATE
      work = after ? "that the recipient authored, and that were decided, after the import (#{after.utc.iso8601})" : "that the agent authored"
      "Held-out assessment on decided (accepted, delivered, rejected or failed) Work Orders of #{company.name} #{work}, distinct from " \
        "its practice, earlier evidence and earlier assessment cases, production data only: at least #{rate.numerator} of " \
        "#{rate.denominator} held-out cases pass (pass rate at least #{LessonItems.percent(rate)}) with zero regressions. The assessor " \
        "must be a person who did not assign the practice, open the skill, or import or export its package. Agents and services " \
        "never assess (ADR-0029)."
    end

    def ineligibility(context, skill)
      principal = context.principal
      return Eligibility.not_person(principal, "assess a skill") unless principal.human?
      return Eligibility.no_manage(skill.company) unless context.policy(skill).assess?
      return unless Capabilities::SkillFacts.excluded_principal_ids(skill).include?(principal.id)

      "assessor not independent: you #{involvement(skill, principal.id).to_sentence}; an independent person must assess it"
    end

    def involvement(skill, principal_id)
      roles = []
      roles << "opened this skill" if skill.opened_by_principal_id == principal_id
      roles << "assigned its practice" if skill.practice_assignment&.work_order&.requester_principal_id == principal_id
      if (transfer = skill.transfer)
        roles << "imported its package" if transfer.imported_by_principal_id == principal_id
        exporters = [ transfer.package.created_by_principal_id, transfer.package.document.dig("provenance", "exported_by_principal_id") ]
        roles << "exported or created its package" if exporters.include?(principal_id)
      end
      roles.presence || [ "took part in its practice, opening or transfer" ]
    end

    # [recipient_company_id, package_digest] pairs quarantined in the given transfers' companies (one query).
    def quarantined(context, transfers)
      return Set.new if transfers.empty?

      Capabilities::Transfer.where(enterprise_id: context.enterprise_id, recipient_company_id: transfers.map(&:recipient_company_id).uniq)
                            .where.not(quarantined_at: nil).distinct.pluck(:recipient_company_id, :package_digest).to_set
    end

    def quarantine_blocker(transfer, quarantined)
      return unless transfer
      return unless transfer.quarantined? || quarantined.include?([ transfer.recipient_company_id, transfer.package_digest ])

      "the package it came from is quarantined for #{transfer.recipient_company.name}"
    end
  end
end
