module Workforce
  # Applies the role catalog (aeos.role-catalog/v1): creates missing roles and
  # sets responsibilities/criticality on existing ones. Idempotent.
  class RoleCatalogImporter
    SCHEMA = "organization/role-catalog.v1.schema.json".freeze
    ATTRIBUTES = %w[title family critical description responsibilities aliases].freeze

    Result = Data.define(:created, :updated, :unchanged)

    def self.call(path:, enterprise:, actor:)
      new(path:, enterprise:, actor:).call
    end

    def initialize(path:, enterprise:, actor:)
      @path = Pathname(path)
      @enterprise = enterprise
      @actor = actor
    end

    def call
      doc = Aeos::Contracts.validate!(SCHEMA, YAML.safe_load(@path.read(encoding: "UTF-8"), aliases: false))
      counts = Hash.new(0)

      ApplicationRecord.transaction do
        existing = Role.where(enterprise: @enterprise).index_by(&:key)
        doc.fetch("roles").each do |entry|
          attrs = ATTRIBUTES.to_h { [ _1, entry.fetch(_1, _1 == "aliases" ? [] : nil) ] }
          role = existing[entry.fetch("key")]
          if role.nil?
            Role.create!(attrs.merge("enterprise" => @enterprise, "key" => entry.fetch("key"), "source" => "role_catalog"))
            counts[:created] += 1
          elsif attrs.any? { |k, v| role.public_send(k) != v }
            role.update!(attrs)
            counts[:updated] += 1
          else
            counts[:unchanged] += 1
          end
        end

        if counts[:created].positive? || counts[:updated].positive?
          Governance::AuditEvent.record!(enterprise: @enterprise, action: "workforce.role_catalog_applied", actor: @actor,
                                         subject_key: "role-catalog@#{doc.fetch('version')}", data: counts.merge(version: doc.fetch("version")))
        end
      end

      Result.new(created: counts[:created], updated: counts[:updated], unchanged: counts[:unchanged])
    end
  end
end
