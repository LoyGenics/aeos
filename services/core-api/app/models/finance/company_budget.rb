module Finance
  # One version of a company's monthly USD budget (ADR-0037). Append-only: a
  # change is a new row, so the history of who set which limit and why is kept.
  # The newest row is the company's current budget; a NULL limit clears it.
  class CompanyBudget < ApplicationRecord
    self.table_name = "company_budgets"

    include EnterpriseScoped

    MAX_LIMIT = BigDecimal("9999999999.99")

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :set_by, class_name: "Identity::Principal", foreign_key: :set_by_principal_id

    validates :reason, presence: true, length: { maximum: 2000 }
    validates :monthly_limit_usd, numericality: { greater_than_or_equal_to: 0, less_than_or_equal_to: MAX_LIMIT }, allow_nil: true
    validate { validate_same_enterprise(:company, :set_by) }

    scope :newest_first, -> { order(created_at: :desc, id: :desc) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "company budgets are append-only" }

    def readonly?
      persisted? || super
    end

    # The newest version per company, keyed by company id.
    def self.current_by_company_id(company_ids)
      where(company_id: company_ids).select("DISTINCT ON (company_id) company_budgets.*")
                                    .order(:company_id, created_at: :desc, id: :desc).index_by(&:company_id)
    end
  end
end
