module Execution
  # Execution backend capability descriptor persisted per enterprise.
  # Every descriptor is strictly validated against
  # packages/contracts/schemas/execution/execution-backend.v1.schema.json so
  # denormalized query columns and descriptor JSONB never drift apart.
  class Backend < ApplicationRecord
    self.table_name = "execution_backends"

    include EnterpriseScoped

    enum :contract, { model_execution: "model_execution", agent_session: "agent_session" }, prefix: true, validate: true
    enum :availability_status, { available: "available", unavailable: "unavailable", unverified: "unverified" }, prefix: :availability, validate: true
    enum :unattended_use, { permitted: "permitted", not_permitted: "not_permitted", unverified: "unverified" }, prefix: :unattended, validate: true

    has_many :agent_runs, class_name: "Execution::AgentRun", foreign_key: :execution_backend_id, inverse_of: :execution_backend

    before_validation :sync_from_descriptor

    validates :key, presence: true, uniqueness: { scope: :enterprise_id }, format: { with: EnterpriseScoped::KEY_FORMAT }
    validates :provider, :integration, :credential_boundary, presence: true
    validate :descriptor_conforms_to_contract

    private

    def sync_from_descriptor
      return unless descriptor.is_a?(Hash) && descriptor.present?

      doc = descriptor.deep_stringify_keys
      self.descriptor = doc
      self.key = doc["key"] if doc["key"].present?
      self.contract = doc["contract"] if doc["contract"].present?
      self.provider = doc["provider"] if doc["provider"].present?
      self.integration = doc.dig("integration", "kind") if doc.dig("integration", "kind").present?
      self.availability_status = doc.dig("availability", "status") if doc.dig("availability", "status").present?
      self.unattended_use = doc.dig("terms", "unattended_use") if doc.dig("terms", "unattended_use").present?
      self.credential_boundary = doc.dig("authentication", "credential_boundary") if doc.dig("authentication", "credential_boundary").present?
    end

    def descriptor_conforms_to_contract
      self.descriptor = Aeos::Contracts.validate!("execution/execution-backend.v1.schema.json", descriptor)
    rescue Aeos::Contracts::ValidationError => error
      errors.add(:descriptor, error.message)
    end
  end
end
