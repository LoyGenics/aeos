module ActionItems
  # Capability transfers pending a recipient-side assessment (ADR-0029): a pass
  # recognizes the transfer, a failure rejects it and records a negative
  # transfer. A person may instead quarantine the package or roll it back.
  module TransferAssessments
    KIND = "transfer_assessment".freeze

    module_function

    def collect(context, limit:)
      scope = context.scope(Capabilities::Transfer).status_pending_assessment
      transfers = scope.includes(:package, :recipient_agent, :recipient_company,
                                 recipient_skill: [ :agent, :company, { practice_assignment: :work_order } ])
                       .order(:created_at, :id).limit(limit).to_a
      total = context.total(scope, transfers, limit)
      return [ total, [] ] if transfers.empty?

      quarantined = SkillItems.quarantined(context, transfers)
      [ total, transfers.map { item(context, _1, quarantined) } ]
    end

    def item(context, transfer, quarantined)
      skill = transfer.recipient_skill
      company = transfer.recipient_company
      agent = transfer.recipient_agent
      Item.new(
        kind: KIND, step: "assess_transfer", subject_type: "capability_transfer", subject_id: transfer.id, subject_key: transfer.package.skill_key,
        title: "#{transfer.package.skill_key} transferred to #{agent.display_name}", company:, agent:,
        waiting_since: transfer.created_at,
        action: "Assess #{agent.display_name} on held-out work it authored after the import (agent page, Verified skills): a pass " \
                "recognizes the transfer, a failure rejects it and records a negative transfer. You may instead quarantine the package " \
                "for #{company.name} or roll the transfer back.",
        acceptance_rule: SkillItems.assessment_rule(company, after: transfer.created_at),
        evidence: [ Evidence.transfer(transfer), Evidence.package(transfer.package), Evidence.agent(agent), Evidence.skill(skill) ],
        blocker: SkillItems.quarantine_blocker(transfer, quarantined),
        ineligibility_reason: SkillItems.ineligibility(context, skill)
      )
    end
  end
end
