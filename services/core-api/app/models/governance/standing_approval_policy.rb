module Governance
  # A person's bounded, revocable pre-authorization of before-execution approvals
  # for low-risk Work Orders of one company (ADR-0018). It never approves work
  # requested by its own author when independent review is required, never work
  # touching high-impact risk domains, and stops applying when its author loses
  # the right to approve for that company.
  class StandingApprovalPolicy < ApplicationRecord
    self.table_name = "standing_approval_policies"

    include EnterpriseScoped

    MAX_DAYS = 90
    HIGH_IMPACT_DOMAINS = %w[security financial legal health privacy].freeze

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :created_by, class_name: "Identity::Principal", foreign_key: :created_by_principal_id
    belongs_to :revoked_by, class_name: "Identity::Principal", foreign_key: :revoked_by_principal_id, optional: true

    validates :approval_kind, inclusion: { in: %w[before_execution] }
    validates :max_risk, inclusion: { in: %w[low] }
    validates :expires_at, presence: true
    validate :bounded_lifetime
    validate { validate_same_enterprise(:company, :created_by, :revoked_by) }

    scope :active, ->(now = Time.current) { where(revoked_at: nil).where("expires_at > ?", now) }

    def active?(now = Time.current)
      revoked_at.nil? && expires_at > now
    end

    # Why this policy may not approve the given approval (nil when it may).
    def refusal_reason(approval)
      work_order = approval.work_order
      return "not a before-execution approval of a work order" unless approval.kind == approval_kind && work_order
      return "policy is not active" unless active?
      return "different company" unless work_order.company_id == company_id
      return "work order is #{work_order.risk_classification} risk" unless work_order.risk_classification == max_risk

      domains = Array((work_order.risk || {})["domains"]).map(&:to_s)
      return "high-impact risk domain (#{(domains & HIGH_IMPACT_DOMAINS).join(', ')})" if (domains & HIGH_IMPACT_DOMAINS).any?
      if approval.independent_review_required? && approval.author_principal_id == created_by_principal_id
        return "independent review: the policy author requested this work order"
      end
      return "policy author is not active" unless created_by.status_active?
      return "policy author can no longer approve for this company" unless Governance::ApprovalPolicy.new(created_by, approval).resolve?

      nil
    end

    private

    def bounded_lifetime
      return if expires_at.blank?

      reference = created_at || Time.current
      errors.add(:expires_at, "must be in the future") if expires_at <= Time.current
      errors.add(:expires_at, "must be at most #{MAX_DAYS} days after creation") if expires_at > reference + MAX_DAYS.days
    end
  end
end
