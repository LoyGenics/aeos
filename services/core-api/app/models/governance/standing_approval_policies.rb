module Governance
  # Application service for standing approval policies (ADR-0018).
  module StandingApprovalPolicies
    class Error < StandardError; end

    module_function

    def create!(company:, principal:, expires_in_days:, note:, actor:)
      days = Integer(expires_in_days, exception: false)
      raise Error, "expires_in_days must be between 1 and #{StandingApprovalPolicy::MAX_DAYS}" unless days&.between?(1, StandingApprovalPolicy::MAX_DAYS)

      StandingApprovalPolicy.transaction do
        policy = StandingApprovalPolicy.create!(
          enterprise: company.enterprise, company:, created_by: principal,
          expires_at: days.days.from_now, note: note.to_s.strip.first(500).presence
        )
        AuditEvent.record!(enterprise: company.enterprise, action: "standing_approval_policy.created", actor:, subject: policy,
                           subject_key: company.key, data: { max_risk: policy.max_risk, approval_kind: policy.approval_kind, expires_at: policy.expires_at.iso8601 })
        policy
      end
    end

    def revoke!(policy:, principal:, actor:)
      StandingApprovalPolicy.transaction do
        policy.lock!
        raise Error, "policy is already revoked" if policy.revoked_at.present?

        policy.update!(revoked_at: Time.current, revoked_by: principal)
        AuditEvent.record!(enterprise: policy.enterprise, action: "standing_approval_policy.revoked", actor:, subject: policy,
                           subject_key: policy.company.key, data: {})
        policy
      end
    end

    # The first active policy that may approve this approval, or nil.
    def matching(approval)
      return nil unless approval.status_pending? && approval.company_id

      StandingApprovalPolicy.active.where(enterprise_id: approval.enterprise_id, company_id: approval.company_id)
                            .includes(:created_by, :company).order(:created_at)
                            .find { _1.refusal_reason(approval).nil? }
    end
  end
end
