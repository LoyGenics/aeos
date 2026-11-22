module Organizations
  # A business unit with its own accountable CEO: the holding company or a
  # subsidiary. Company boundaries are also authorization boundaries.
  class Company < ApplicationRecord
    include EnterpriseScoped
    include Lifecycle

    enum :kind, { holding: "holding", subsidiary: "subsidiary" }, validate: true

    belongs_to :parent_company, class_name: "Organizations::Company", optional: true
    has_many :subsidiaries, class_name: "Organizations::Company", foreign_key: :parent_company_id, inverse_of: :parent_company
    has_many :org_units, class_name: "Organizations::OrgUnit", inverse_of: :company
    has_one :root_unit, -> { where(kind: "company_root") }, class_name: "Organizations::OrgUnit", inverse_of: :company

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :name, :short_name, presence: true
    validates :parent_company, presence: true, if: :subsidiary?
    validates :parent_company, absence: true, if: :holding?
    validate { validate_same_enterprise(:parent_company) }

    scope :ordered, -> { in_order_of(:kind, %w[holding subsidiary]).order(:number, :name) }

    def ceo_position
      root_unit&.head_position
    end
  end
end
