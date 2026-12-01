module WorkManagement
  # Changes a Work Order's data classification (ADR-0040). Only a person with
  # manage rights on the company (checked by the policy) changes it, only while
  # the Work Order is draft, clarifying or ready and no before_execution approval
  # was granted: the classification is part of what is approved, and every routing
  # decision of the run uses it. Later changes are refused; a different
  # classification needs a new Work Order. Each change is audited with its reason.
  module DataClassificationChange
    class Error < StandardError; end
    class Locked < Error; end

    REASON_LENGTH = 3..500

    module_function

    def change!(work_order:, data_classification:, reason:, actor:)
      target = data_classification.to_s
      unless WorkOrder::DATA_CLASSIFICATIONS.include?(target)
        raise Error, "data_classification must be one of #{WorkOrder::DATA_CLASSIFICATIONS.join(', ')}"
      end
      raise Error, "reason must be #{REASON_LENGTH.min}-#{REASON_LENGTH.max} characters" unless reason.is_a?(String) && REASON_LENGTH.cover?(reason.strip.length)

      WorkOrder.transaction do
        work_order.lock!
        if work_order.data_classification_locked?
          raise Locked, "#{work_order.key} is #{work_order.state}: its data classification is locked once execution is approved " \
                        "(create a new Work Order to run under a different classification)"
        end
        from = work_order.data_classification
        next work_order if from == target

        work_order.data_classification = target
        raise Error, work_order.errors.full_messages.to_sentence unless work_order.save

        Governance::AuditEvent.record!(
          enterprise: work_order.enterprise,
          action: "work_order.data_classification_changed",
          actor:,
          subject: work_order,
          subject_key: work_order.key,
          data: { from:, to: target, state: work_order.state, reason: reason.strip }
        )
        work_order
      end
    end
  end
end
