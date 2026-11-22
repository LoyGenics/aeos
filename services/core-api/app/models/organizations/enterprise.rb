module Organizations
  # Tenant root. Every other record in the Control Plane belongs to exactly one
  # enterprise; authorization never crosses enterprise boundaries.
  class Enterprise < ApplicationRecord
    has_many :companies, class_name: "Organizations::Company", inverse_of: :enterprise
    has_many :org_units, class_name: "Organizations::OrgUnit", inverse_of: :enterprise
    has_many :blueprint_imports, class_name: "Organizations::BlueprintImport", inverse_of: :enterprise
    has_many :principals, class_name: "Identity::Principal", inverse_of: :enterprise

    validates :key, presence: true, uniqueness: true, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :name, presence: true

    def holding
      companies.find_by(kind: "holding")
    end

    def latest_applied_import
      blueprint_imports.where(outcome: "applied").order(created_at: :desc).first
    end
  end
end
