module Governance
  # Coordinates requesting and resolving approvals with independent-review
  # enforcement, audit logging, and transactional outbox event publication.
  module ApprovalResolver
    class Error < StandardError; end

    module_function

    def request!(enterprise:, subject:, kind:, actor:, company: nil, work_order: nil, author_principal: nil, independent_review_required: true)
      now = Time.current
      Approval.transaction do
        approval = Approval.create!(
          enterprise:,
          company:,
          work_order:,
          subject_type: subject.class.name,
          subject_id: subject.id,
          kind:,
          status: "pending",
          independent_review_required:,
          requested_by_principal_id: actor.principal_id,
          author_principal_id: author_principal&.id,
          requested_at: now
        )

        AuditEvent.record!(
          enterprise:,
          action: "approval.requested",
          actor:,
          subject: approval,
          subject_key: work_order&.key || subject.try(:key),
          data: { kind:, subject_type: approval.subject_type, subject_id: approval.subject_id, independent_review_required: },
          occurred_at: now
        )

        Events.publish!(
          event_type: "approval.requested",
          enterprise:,
          subject: approval,
          company_id: company&.id,
          work_order_id: work_order&.id,
          actor:,
          occurred_at: now,
          data: {
            approval_id: approval.id,
            work_order_id: work_order&.id,
            subject_type: approval.subject_type,
            subject_id: approval.subject_id,
            kind: approval.kind,
            independent_review_required: approval.independent_review_required?
          }
        )

        approval
      end
    end

    def resolve!(approval:, status:, principal:, resolution_note: nil)
      status = status.to_s
      raise Error, "status must be 'approved' or 'rejected'" unless %w[approved rejected].include?(status)
      raise Error, "principal must belong to the same enterprise" unless principal.enterprise_id == approval.enterprise_id

      actor = Actor.for_principal(principal)
      now = Time.current

      Approval.transaction do
        approval.lock!
        raise Error, "approval is already resolved (#{approval.status})" unless approval.status_pending?

        if approval.independent_review_required? && approval.author_principal_id.present? && approval.author_principal_id == principal.id
          raise Error, "independent review required: author cannot resolve their own approval"
        end

        approval.update!(
          status:,
          resolved_by_principal_id: principal.id,
          resolution_note: resolution_note.presence,
          resolved_at: now
        )

        AuditEvent.record!(
          enterprise: approval.enterprise,
          action: "approval.resolved",
          actor:,
          subject: approval,
          subject_key: approval.work_order&.key,
          data: { status:, resolution_note: approval.resolution_note },
          occurred_at: now
        )

        Events.publish!(
          event_type: "approval.resolved",
          enterprise: approval.enterprise,
          subject: approval,
          company_id: approval.company_id,
          work_order_id: approval.work_order_id,
          actor:,
          occurred_at: now,
          data: {
            approval_id: approval.id,
            work_order_id: approval.work_order_id,
            status: approval.status,
            resolved_by_principal_id: principal.id,
            resolution_note: approval.resolution_note
          }
        )

        approval
      end
    end
  end
end
