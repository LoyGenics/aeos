module Experience
  # Append-only sealed pre-action impact prediction (ADR-0012).
  # Stored verbatim as JSONB with control-plane `received_at` as the timing
  # trust anchor. Corrections are new rows that set `supersedes_prediction_id`.
  class ImpactPrediction < ApplicationRecord
    self.table_name = "impact_predictions"

    include EnterpriseScoped

    belongs_to :company, class_name: "Organizations::Company", optional: true
    belongs_to :work_order, class_name: "WorkManagement::WorkOrder", optional: true
    belongs_to :agent_run, class_name: "Execution::AgentRun", inverse_of: :impact_predictions

    validates :prediction_id, presence: true, uniqueness: { scope: :enterprise_id }
    validates :risk_level, inclusion: { in: Aeos::ExperienceInvariants::RISK_ORDER }
    validates :depth, inclusion: { in: %w[light standard deep] }
    validates :digest, presence: true, format: { with: /\Asha256:[0-9a-f]{64}\z/ }
    validates :recorded_at, :received_at, :payload, :created_at, presence: true
    validate { validate_same_enterprise(:company, :work_order, :agent_run) }

    before_destroy { raise ActiveRecord::ReadOnlyRecord, "impact predictions are append-only" }

    def readonly?
      persisted? || super
    end
  end
end
