module Execution
  # Application service for AI connections (ADR-0022): every change is audited;
  # nothing is deleted. Health and quota reports come from people or from the
  # workflow worker's probes; configuration changes come from people only
  # (enforced by Execution::AiConnectionPolicy).
  module AiConnections
    class Error < StandardError; end

    SETTINGS = %w[display_name credential_ref capabilities model_defaults data_residency max_data_classification max_risk billing_mode pricing].freeze

    module_function

    def create!(enterprise:, principal:, actor:, attributes:)
      attrs = attributes.to_h.stringify_keys
      AiConnection.transaction do
        connection = AiConnection.new(
          enterprise:, created_by: principal,
          key: attrs["key"].to_s, provider: attrs["provider"].to_s, auth_method: attrs["auth_method"].to_s,
          **settings_from(attrs, defaults: true), **references_from(enterprise, attrs, require_company: true)
        )
        connection.save!
        audit!(connection, "ai_connection.created", actor, { provider: connection.provider, auth_method: connection.auth_method,
                                                            credential_ref: connection.credential_ref, capabilities: connection.capabilities,
                                                            cost_company_key: connection.cost_company.key,
                                                            execution_backend_key: connection.execution_backend&.key })
        connection
      end
    end

    def update!(connection:, actor:, attributes:)
      attrs = attributes.to_h.stringify_keys
      AiConnection.transaction do
        connection.lock!
        raise Error, "retired connections cannot change" if connection.status_retired?

        connection.assign_attributes(**settings_from(attrs, defaults: false), **references_from(connection.enterprise, attrs, require_company: false))
        changes = connection.changes_to_save.except("updated_at").transform_values { |(from, to)| { from:, to: } }
        connection.save!
        audit!(connection, "ai_connection.updated", actor, { changes: describe_changes(changes) }) if changes.any?
        connection
      end
    end

    def report_health!(connection:, actor:, attributes:)
      attrs = attributes.to_h.stringify_keys
      AiConnection.transaction do
        connection.lock!
        raise Error, "retired connections cannot report health" if connection.status_retired?

        previous = { health_status: connection.health_status, quota_status: connection.quota_status }
        connection.health_status = attrs["health_status"].to_s
        connection.health_detail = attrs["detail"].to_s.strip.first(500).presence
        connection.health_checked_at = Time.current
        if attrs.key?("quota_status")
          connection.quota_status = attrs["quota_status"].to_s
          connection.quota_detail = attrs["quota_detail"].to_s.strip.first(500).presence
          connection.quota_resets_at = parse_time(attrs["quota_resets_at"])
        end
        connection.save!
        current = { health_status: connection.health_status, quota_status: connection.quota_status }
        # Routine reports are kept on the row; only status changes become audit history.
        audit!(connection, "ai_connection.health_changed", actor, { previous:, current: }) if current != previous
        connection
      end
    end

    def retire!(connection:, principal:, actor:, reason:)
      text = reason.to_s.strip.first(500)
      raise Error, "a retirement reason is required" if text.blank?

      AiConnection.transaction do
        connection.lock!
        raise Error, "connection is already retired" if connection.status_retired?

        connection.update!(status: "retired", retired_at: Time.current, retired_by: principal, retirement_reason: text)
        audit!(connection, "ai_connection.retired", actor, { reason: text })
        connection
      end
    end

    def settings_from(attrs, defaults:)
      out = attrs.slice(*SETTINGS).transform_keys(&:to_sym)
      out[:display_name] = out[:display_name].to_s.strip if out.key?(:display_name)
      out[:credential_ref] = out[:credential_ref].presence if out.key?(:credential_ref)
      out[:data_residency] = out[:data_residency].presence if out.key?(:data_residency)
      out[:model_defaults] ||= {} if defaults
      out[:pricing] ||= {} if defaults
      out
    end

    def references_from(enterprise, attrs, require_company:)
      out = {}
      if attrs.key?("cost_company_key") || require_company
        company = Organizations::Company.find_by(enterprise:, key: attrs["cost_company_key"].to_s)
        raise Error, "unknown cost_company_key" unless company

        out[:cost_company] = company
      end
      if attrs.key?("execution_backend_key")
        key = attrs["execution_backend_key"].presence
        backend = key && Backend.find_by(enterprise:, key:)
        raise Error, "unknown execution_backend_key" if key && !backend

        out[:execution_backend] = backend
      end
      out
    end

    def describe_changes(changes)
      changes.to_h do |field, change|
        case field
        when "cost_company_id" then [ "cost_company_key", { from: company_key(change[:from]), to: company_key(change[:to]) } ]
        when "execution_backend_id" then [ "execution_backend_key", { from: backend_key(change[:from]), to: backend_key(change[:to]) } ]
        else [ field, change ]
        end
      end
    end

    def company_key(id) = id && Organizations::Company.find_by(id:)&.key
    def backend_key(id) = id && Backend.find_by(id:)&.key

    def parse_time(value)
      return nil if value.blank?

      Time.iso8601(value.to_s)
    rescue ArgumentError
      raise Error, "quota_resets_at must be an ISO 8601 timestamp"
    end

    def audit!(connection, action, actor, data)
      Governance::AuditEvent.record!(enterprise: connection.enterprise, action:, actor:, subject: connection, subject_key: connection.key, data:)
    end
  end
end
