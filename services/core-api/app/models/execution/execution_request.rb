module Execution
  # A person's request to have an approved Work Order executed by AI agents.
  # A workflow worker (service principal) claims it and starts the durable
  # workflow; the request then only records what happened (ADR-0017).
  class ExecutionRequest < ApplicationRecord
    self.table_name = "execution_requests"

    include EnterpriseScoped

    STATUSES = %w[queued claimed started rejected].freeze
    AGENT_ROLES = %w[business_analyst architect engineer qa].freeze
    REPOSITORY_KEY_FORMAT = /\A[a-z0-9][a-z0-9._-]{0,62}\z/

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder"
    belongs_to :requested_by, class_name: "Identity::Principal", foreign_key: :requested_by_principal_id
    belongs_to :claimed_by, class_name: "Identity::Principal", foreign_key: :claimed_by_principal_id, optional: true

    validates :repository_key, presence: true, format: { with: REPOSITORY_KEY_FORMAT }
    validates :model, format: { with: /\A[a-z0-9][a-z0-9._-]{0,63}\z/ }, allow_nil: true
    validates :skip_experience, inclusion: { in: [ true, false ] }
    validate { validate_same_enterprise(:company, :work_order, :requested_by, :claimed_by) }
    validate :agents_cover_every_role

    scope :newest_first, -> { order(created_at: :desc) }

    private

    def agents_cover_every_role
      handles = agents.is_a?(Hash) ? agents.slice(*AGENT_ROLES) : {}
      unless AGENT_ROLES.all? { handles[_1].is_a?(String) && handles[_1].present? }
        errors.add(:agents, "must name a handle for #{AGENT_ROLES.join(', ')}")
        return
      end
      errors.add(:agents, "must be four different agents") if handles.values.uniq.size != AGENT_ROLES.size
    end
  end
end
