module Organizations
  # A node in a company's organization tree: the company root (led by the CEO),
  # executive domains and offices (holding), departments, and teams.
  class OrgUnit < ApplicationRecord
    include EnterpriseScoped
    include Lifecycle

    KINDS = %w[company_root executive_domain office department team temporary_team].freeze
    MAX_DEPTH = 8 # guards ancestor walks against corrupted cycles

    enum :kind, KINDS.index_by(&:itself), validate: true

    belongs_to :company, class_name: "Organizations::Company", inverse_of: :org_units
    belongs_to :parent, class_name: "Organizations::OrgUnit", optional: true, inverse_of: :children
    belongs_to :head_position, class_name: "Workforce::Position", optional: true
    has_many :children, class_name: "Organizations::OrgUnit", foreign_key: :parent_id, inverse_of: :parent
    has_many :positions, class_name: "Workforce::Position", inverse_of: :org_unit
    has_many :capability_ownerships, class_name: "Capabilities::Ownership", inverse_of: :org_unit

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :name, presence: true
    validates :parent, presence: true, unless: :company_root?
    validates :parent, absence: true, if: :company_root?
    validate { validate_same_enterprise(:company, :parent, :head_position) }
    validate :parent_in_same_company
    validate :head_position_in_unit_or_ancestor

    scope :ordered, -> { order(:sort_order, :name) }

    # Root-first chain of ancestors (excluding self).
    def ancestors
      chain = []
      node = parent
      while node && chain.size < MAX_DEPTH
        chain.unshift(node)
        node = node.parent
      end
      chain
    end

    private

    def parent_in_same_company
      return if parent.nil? || parent.company_id == company_id

      errors.add(:parent, "must belong to the same company")
    end

    # A unit is led by one of its own positions, or by a position higher in the
    # tree (e.g. the Group CEO directly leads the Executive & Strategy domain).
    def head_position_in_unit_or_ancestor
      return if head_position.nil?
      return if head_position.org_unit_id == id || ancestors.any? { |unit| unit.id == head_position.org_unit_id }

      errors.add(:head_position, "must be a position in this unit or one of its ancestors")
    end
  end
end
