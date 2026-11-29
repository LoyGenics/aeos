module TechnologyRadar
  # Application service for the authorized source registry (ADR-0023): people
  # with manage rights authorize and retire sources; every change is audited.
  module Sources
    class Error < StandardError; end

    module_function

    def authorize!(company:, principal:, attributes:, actor:, now: Time.current)
      attrs = attributes.to_h.stringify_keys.slice("key", "name", "kind", "base_url", "note")
      Source.transaction do
        source = Source.create!(attrs.merge(enterprise: company.enterprise, company:, authorized_by: principal, authorized_at: now, status: "active"))
        audit!(source, "technology_radar.source_authorized", actor, { kind: source.kind, base_url: source.base_url })
        source
      end
    end

    def retire!(source:, principal:, actor:, now: Time.current)
      Source.transaction do
        source.lock!
        raise Error, "source #{source.key} is already retired" if source.status_retired?

        source.update!(status: "retired", retired_at: now, retired_by: principal)
        audit!(source, "technology_radar.source_retired", actor, { kind: source.kind, base_url: source.base_url })
        source
      end
    end

    def audit!(source, action, actor, data)
      Governance::AuditEvent.record!(enterprise: source.enterprise, action:, actor:, subject: source,
                                     subject_key: "#{source.company.key}/#{source.key}", data:)
    end
    private_class_method :audit!
  end
end
