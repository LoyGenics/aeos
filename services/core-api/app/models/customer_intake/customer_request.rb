module CustomerIntake
  # A request from a customer (an external requester or another subsidiary) to
  # one company, from intake to delivery (constitution 7.3; ADR-0025). The
  # receiving company owns it; the plan of Work Orders lives in versioned plans.
  class CustomerRequest < ApplicationRecord
    self.table_name = "customer_requests"

    include EnterpriseScoped

    STATES = %w[received analyzing planned in_delivery delivered declined].freeze
    PRIORITIES = %w[low normal high urgent].freeze
    ACCEPTANCE_DECISIONS = %w[accepted revision_requested].freeze
    KEY_FORMAT = /\ACR-[0-9]{4,}\z/
    MAX_LIST_ITEMS = 20
    URI_SCHEME = /\A[a-z][a-z0-9+.-]*:/i

    enum :state, STATES.index_by(&:itself), prefix: true, validate: true
    enum :priority, PRIORITIES.index_by(&:itself), prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :requesting_company, class_name: "Organizations::Company", optional: true
    belongs_to :submitted_by, class_name: "Identity::Principal", foreign_key: :submitted_by_principal_id
    belongs_to :parent_work_order, class_name: "WorkManagement::WorkOrder", optional: true
    belongs_to :delivered_by, class_name: "Identity::Principal", foreign_key: :delivered_by_principal_id, optional: true
    belongs_to :customer_acceptance_recorded_by, class_name: "Identity::Principal",
                                                 foreign_key: :customer_acceptance_recorded_by_principal_id, optional: true

    has_many :plans, class_name: "CustomerIntake::Plan", inverse_of: :customer_request
    has_many :events, class_name: "CustomerIntake::RequestEvent", inverse_of: :customer_request

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: KEY_FORMAT }
    validates :title, presence: true, length: { in: 3..200 }
    validates :requester_name, presence: true, length: { maximum: 200 }
    validates :requester_contact, :requester_organization, length: { maximum: 200 }
    validates :problem_statement, :desired_outcome, presence: true, length: { maximum: 10_000 }
    validates :idempotency_key, uniqueness: { scope: :enterprise_id }, allow_nil: true
    validates :customer_acceptance, inclusion: { in: ACCEPTANCE_DECISIONS }, allow_nil: true
    validate { validate_same_enterprise(:company, :requesting_company, :submitted_by, :parent_work_order, :delivered_by, :customer_acceptance_recorded_by) }
    validate :validate_lists
    validate :requesting_company_is_another_company

    scope :newest_first, -> { order(created_at: :desc) }

    def self.next_key(enterprise)
      max_number = where(enterprise:).pluck(:key).filter_map { |k| k[/\ACR-([0-9]+)\z/, 1]&.to_i }.max || 0
      format("CR-%04d", max_number + 1)
    end

    def current_plan
      plans.find(&:status_approved?)
    end

    def draft_plan
      plans.find(&:status_draft?)
    end

    private

    def validate_lists
      unless constraints.is_a?(Array) && constraints.size <= MAX_LIST_ITEMS && constraints.all? { _1.is_a?(String) && _1.strip.length.between?(1, 500) }
        errors.add(:constraints, "must be at most #{MAX_LIST_ITEMS} texts of 1 to 500 characters")
      end
      unless attachments.is_a?(Array) && attachments.size <= MAX_LIST_ITEMS && attachments.all? { valid_attachment?(_1) }
        errors.add(:attachments, "must be at most #{MAX_LIST_ITEMS} references with a label and an http(s) URL or document reference")
      end
    end

    # Attachments are references, never uploaded content. A reference with a URI
    # scheme must be http(s) so the UI never renders script or data links.
    def valid_attachment?(attachment)
      return false unless attachment.is_a?(Hash) && attachment.keys.sort == %w[label reference]

      label, reference = attachment.values_at("label", "reference")
      return false unless label.is_a?(String) && label.strip.length.between?(1, 200)
      return false unless reference.is_a?(String) && reference.strip.length.between?(1, 2000)

      !reference.match?(URI_SCHEME) || reference.match?(%r{\Ahttps?://\S+\z}i)
    end

    def requesting_company_is_another_company
      errors.add(:requesting_company, "must differ from the receiving company") if requesting_company_id.present? && requesting_company_id == company_id
    end
  end
end
