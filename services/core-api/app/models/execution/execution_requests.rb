module Execution
  # Application service for execution requests: create (a person), claim,
  # start and reject (the workflow worker). Every change is audited.
  module ExecutionRequests
    class Error < StandardError; end

    EXECUTABLE_STATES = %w[approved queued].freeze

    module_function

    # skip_experience: run without prior experience (memory "none", ADR-0019); the
    # worker passes it to the workflow. Experiment arms stay a research decision.
    def request!(work_order:, principal:, repository_key:, agents:, model:, actor:, skip_experience: false)
      raise Error, "work order #{work_order.key} is #{work_order.state}; it must be approved before execution" unless EXECUTABLE_STATES.include?(work_order.state)

      handles = (agents.respond_to?(:to_h) ? agents.to_h : {}).stringify_keys.slice(*ExecutionRequest::AGENT_ROLES)
      known = Workforce::Agent.where(enterprise: work_order.enterprise, handle: handles.values).pluck(:handle)
      unknown = handles.values.compact - known
      raise Error, "unknown agent handle(s): #{unknown.join(', ')}" if unknown.any?

      practice = Academy::PracticeAssignment.for_work_order(work_order)
      if practice && (practice.learner.handle != handles["engineer"] || !practice.learner_eligible?)
        raise Error, "an Academy practice Work Order must use its active, same-company learner as engineer"
      end

      ExecutionRequest.transaction do
        # Reserves the Work Order's USD limit against the company's monthly budget
        # under a company row lock, or raises Finance::CompanyBudgets::Exceeded (ADR-0037).
        committed = Finance::CompanyBudgets.reserve!(work_order:)
        request = ExecutionRequest.create!(
          enterprise: work_order.enterprise, company: work_order.company, work_order:, requested_by: principal,
          repository_key: repository_key.to_s.strip, agents: handles, model: model.presence, skip_experience: skip_experience == true,
          budget_committed_usd: committed
        )
        audit!(request, "execution_request.created", actor,
               { repository_key: request.repository_key, agents: handles, model: request.model, skip_experience: request.skip_experience,
                 budget_committed_usd: Finance::CompanyBudgets.decimal(committed) })
        request
      end
    rescue ActiveRecord::RecordNotUnique
      raise Error, "work order #{work_order.key} already has an active execution request"
    end

    def claim!(request:, principal:, actor:)
      transition!(request, from: %w[queued], actor:, action: "execution_request.claimed") do
        request.update!(status: "claimed", claimed_by: principal, claimed_at: Time.current, workflow_id: "execution-request-#{request.id}")
      end
    end

    def start!(request:, principal:, actor:)
      transition!(request, from: %w[claimed], actor:, action: "execution_request.started") do
        raise Error, "only the claiming worker can start this request" unless request.claimed_by_principal_id == principal.id

        request.update!(status: "started", started_at: Time.current)
      end
    end

    def reject!(request:, reason:, actor:)
      transition!(request, from: %w[queued claimed], actor:, action: "execution_request.rejected", data: { reason: reason.to_s.first(500) }) do
        request.update!(status: "rejected", status_reason: reason.to_s.first(500))
      end
    end

    def transition!(request, from:, actor:, action:, data: {})
      ExecutionRequest.transaction do
        request.lock!
        raise Error, "execution request is #{request.status}; expected #{from.join(' or ')}" unless from.include?(request.status)

        yield
        audit!(request, action, actor, data)
        request
      end
    end

    def audit!(request, action, actor, data)
      Governance::AuditEvent.record!(enterprise: request.enterprise, action:, actor:, subject: request,
                                     subject_key: request.work_order.key, data: data.merge(work_order_id: request.work_order_id))
    end
    private_class_method :transition!, :audit!
  end
end
