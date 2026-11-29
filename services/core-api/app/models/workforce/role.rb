module Workforce
  # Catalog entry for a job role. Roles describe responsibilities; positions are
  # concrete seats that reference a role; agents occupy positions.
  class Role < ApplicationRecord
    include EnterpriseScoped

    enum :source, { blueprint: "blueprint", role_catalog: "role_catalog", org_change: "org_change" }, prefix: true, validate: true

    has_many :positions, class_name: "Workforce::Position", inverse_of: :role

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :title, presence: true

    scope :critical, -> { where(critical: true) }
    scope :current, -> { where(retired_at: nil) }

    # Role keys whose positions count as coverage for this role (the role itself
    # plus catalog-declared equivalents).
    def coverage_keys
      [ key, *aliases ].uniq
    end
  end
end
