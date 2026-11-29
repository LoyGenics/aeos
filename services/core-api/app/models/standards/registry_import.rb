module Standards
  # One attempt to import a registry snapshot. Kept as evidence of which
  # registry digest was active when.
  class RegistryImport < ApplicationRecord
    include EnterpriseScoped

    enum :outcome, { applied: "applied", unchanged: "unchanged" }, prefix: true, validate: true

    belongs_to :imported_by, class_name: "Identity::Principal", foreign_key: :imported_by_principal_id, optional: true
    has_many :item_versions, class_name: "Standards::RegistryItemVersion", inverse_of: :registry_import

    validates :registry_version, :digest, presence: true
  end
end
