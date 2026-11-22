module Capabilities
  # Registry entry for something the enterprise can do. In the v0.3-derived
  # registry each department/office mandate is one provisional capability; a
  # reviewed taxonomy replaces it through the Standards & Skills work (M2).
  class Capability < ApplicationRecord
    include EnterpriseScoped

    enum :taxonomy_status, { provisional: "provisional", reviewed: "reviewed" }, prefix: :taxonomy, validate: true

    has_many :ownerships, class_name: "Capabilities::Ownership", inverse_of: :capability
    has_many :current_ownerships, -> { where(valid_to: nil) }, class_name: "Capabilities::Ownership", inverse_of: :capability

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :name, :source, presence: true
  end
end
