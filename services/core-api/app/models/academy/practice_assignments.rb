module Academy
  module PracticeAssignments
    class Error < StandardError; end

    module_function

    def create!(brief:, principal:, learner_scope:, body:, actor:)
      attributes = practice_order_attributes(body)
      key = text!(body["idempotency_key"], "idempotency_key", 1..128)
      handle = text!(body["agent_handle"], "agent_handle", 1..)
      digest = Digest::SHA256.hexdigest([ handle, attributes ].to_json)

      brief.with_lock do
        enterprise = brief.enterprise
        existing = PracticeAssignment.find_by(enterprise:, brief:, idempotency_key: key)
        if existing
          raise Error, "idempotency_key already identifies a different request for this brief" unless existing.request_digest == digest

          next [ existing, false ]
        end

        raise Error, "Brief is not fresh" unless brief.freshness == "fresh"
        learner = learner_scope.find_by(handle:, status: "active")
        unless learner&.current_company_ids&.include?(brief.company_id)
          raise Error, "agent_handle must identify a visible active agent holding a position in the brief's company"
        end

        work_order, = WorkManagement::Lifecycle.create!(enterprise:, company: brief.company, requester_principal: principal,
                                                          attributes: attributes.merge(responsible_agent_id: learner.id), actor:)
        assignment = PracticeAssignment.create!(enterprise:, brief:, learner:, work_order:, idempotency_key: key, request_digest: digest)
        Governance::AuditEvent.record!(
          enterprise:, actor:, action: "academy.practice_assigned", subject: assignment, subject_key: work_order.key,
          data: { brief_id: brief.id, brief_version: brief.version, brief_digest: brief.digest, learner_id: learner.id, work_order_id: work_order.id }
        )
        [ assignment, true ]
      end
    end

    def practice_order_attributes(body)
      budget = body["budget"]
      unless budget.is_a?(Hash) && budget["limit"].is_a?(String) && budget["limit"].length <= 20 &&
          budget["limit"].match?(/\A[0-9]+(\.[0-9]{1,4})?\z/) && integer_in?(budget["token_limit"], 1..9_007_199_254_740_991) &&
          integer_in?(budget["max_wall_clock_minutes"], 1..1440)
        raise Error, "budget must specify a USD limit, token limit and wall clock limit within the supported ranges"
      end
      criteria = body["acceptance_criteria"]
      unless criteria.is_a?(Array) && (1..20).cover?(criteria.size)
        raise Error, "acceptance_criteria must contain between 1 and 20 statements"
      end

      {
        title: text!(body["title"], "title", 3..200),
        description: text!(body["objective"], "objective", 1..4000),
        acceptance_criteria: criteria.map.with_index(1) do |statement, index|
          { id: "AC-#{index}", statement: text!(statement, "acceptance_criteria", 1..1000) }
        end,
        budget: { currency: "USD", limit: budget["limit"], token_limit: budget["token_limit"], max_wall_clock_minutes: budget["max_wall_clock_minutes"] }
      }
    end

    def text!(value, field, range)
      unless value.is_a?(String) && value.present? && range.cover?(value.length)
        raise Error, "#{field} does not meet its required text length"
      end

      value
    end

    def integer_in?(value, range)
      value.is_a?(Integer) && range.cover?(value)
    end

    private_class_method :practice_order_attributes, :text!, :integer_in?
  end
end
