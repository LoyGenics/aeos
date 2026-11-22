module Standards
  # A standard, skill or golden path known to the control plane. Its versions
  # are immutable; `current_version` points at the latest released one.
  class RegistryItem < ApplicationRecord
    include EnterpriseScoped

    TYPES = %w[standard skill golden_path].freeze

    enum :item_type, TYPES.index_by(&:itself), prefix: true, validate: true

    belongs_to :current_version, class_name: "Standards::RegistryItemVersion", optional: true
    has_many :versions, class_name: "Standards::RegistryItemVersion", inverse_of: :registry_item

    validates :key, presence: true, uniqueness: { scope: [ :enterprise_id, :item_type ] }

    scope :active, -> { where(retired_at: nil) }
  end
end
