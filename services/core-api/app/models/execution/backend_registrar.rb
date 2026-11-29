module Execution
  # Registers or updates execution-backend.v1 descriptors (operator path, e.g.
  # descriptors produced by the workflow worker's honest CLI probe). Updates
  # keep the row and its runs; the audit event records what changed.
  module BackendRegistrar
    module_function

    def register!(enterprise:, descriptor:, actor:)
      Backend.transaction do
        doc = descriptor.to_h.deep_stringify_keys
        backend = Backend.lock.find_or_initialize_by(enterprise:, key: doc["key"].to_s)
        previous = backend.persisted? ? { availability_status: backend.availability_status, unattended_use: backend.unattended_use } : nil
        backend.descriptor = doc
        changed = backend.new_record? || backend.changed?
        backend.save!

        if changed
          Governance::AuditEvent.record!(
            enterprise:,
            action: previous ? "execution_backend.updated" : "execution_backend.registered",
            actor:,
            subject: backend,
            subject_key: backend.key,
            data: { contract: backend.contract, provider: backend.provider, availability_status: backend.availability_status,
                    unattended_use: backend.unattended_use, previous: }.compact
          )
        end
        backend
      end
    end
  end
end
