module TechnologyRadar
  # A public endpoint a person authorized radar scans of their company to fetch
  # (ADR-0023). Only HTTPS on the canonical host of each kind is accepted, so a
  # source entry can never point a scan at an arbitrary host. Retired, never
  # deleted.
  class Source < ApplicationRecord
    self.table_name = "radar_sources"

    include EnterpriseScoped

    KINDS = %w[npm_registry rubygems_api github_releases osv_advisories].freeze
    CANONICAL_HOSTS = {
      "npm_registry" => "registry.npmjs.org", "rubygems_api" => "rubygems.org", "github_releases" => "api.github.com",
      "osv_advisories" => "api.osv.dev"
    }.freeze
    # What each kind serves: release facts for one ecosystem, or security
    # advisories (ADR-0028) for the ecosystems in ADVISORY_ECOSYSTEMS.
    ECOSYSTEMS = { "npm_registry" => "npm", "rubygems_api" => "rubygems", "github_releases" => "github", "osv_advisories" => "advisories" }.freeze
    ADVISORY_ECOSYSTEMS = { "osv_advisories" => %w[npm rubygems] }.freeze
    KEY_FORMAT = /\A[a-z0-9][a-z0-9-]{0,62}\z/

    enum :kind, KINDS.index_by(&:itself), validate: true
    enum :status, { active: "active", retired: "retired" }, prefix: true, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :authorized_by, class_name: "Identity::Principal", foreign_key: :authorized_by_principal_id
    belongs_to :retired_by, class_name: "Identity::Principal", foreign_key: :retired_by_principal_id, optional: true

    normalizes :base_url, with: ->(url) { url.to_s.strip.chomp("/") }

    validates :key, presence: true, format: { with: KEY_FORMAT }, uniqueness: { scope: %i[enterprise_id company_id] }
    validates :name, presence: true, length: { in: 3..120 }
    validates :note, length: { maximum: 500 }
    validates :authorized_at, presence: true
    validate :canonical_https_host
    validate { validate_same_enterprise(:company, :authorized_by, :retired_by) }

    scope :active_first, -> { order(Arel.sql("CASE status WHEN 'active' THEN 0 ELSE 1 END"), :created_at, :id) }

    def ecosystem = ECOSYSTEMS.fetch(kind)

    def advisory_source? = ADVISORY_ECOSYSTEMS.key?(kind)

    def serves_advisories_for?(ecosystem) = ADVISORY_ECOSYSTEMS.fetch(kind, []).include?(ecosystem)

    # True when `url` was fetched from this source (same origin, under its base path).
    def covers?(url)
      uri = URI.parse(url.to_s)
      base = URI.parse(base_url)
      uri.scheme == "https" && uri.host == base.host && uri.port == base.port && uri.userinfo.nil? &&
        (base.path.blank? || uri.path == base.path || uri.path.start_with?("#{base.path}/"))
    rescue URI::InvalidURIError
      false
    end

    private

    def canonical_https_host
      uri = URI.parse(base_url.to_s)
      expected = CANONICAL_HOSTS[kind]
      unless uri.is_a?(URI::HTTPS) && uri.host == expected && uri.userinfo.nil? && uri.query.nil? && uri.fragment.nil? && uri.port == 443
        errors.add(:base_url, "must be https://#{expected} for #{kind}")
      end
    rescue URI::InvalidURIError
      errors.add(:base_url, "is not a valid URL")
    end
  end
end
