module Standards
  # Immutable released content of a registry item at one version.
  class RegistryItemVersion < ApplicationRecord
    include EnterpriseScoped

    belongs_to :registry_item, class_name: "Standards::RegistryItem", inverse_of: :versions
    belongs_to :registry_import, class_name: "Standards::RegistryImport", inverse_of: :item_versions

    validates :version, :digest, :status, :content, presence: true

    def readonly?
      persisted? || super
    end
  end
end
