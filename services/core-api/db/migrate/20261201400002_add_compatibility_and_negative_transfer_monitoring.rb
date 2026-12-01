# Cross-technology capability transfer and negative-transfer monitoring (ADR-0034).
#
# - capability_transfers.compatibility_class: the class the deterministic
#   compatibility evaluation assigned at import (same_technology,
#   adjacent_technology, cross_technology; incompatible packages are never
#   imported). NULL only for transfers imported before ADR-0034; the gates treat
#   them as cross_technology (fail closed).
# - capability_transfers.negative_transfer_detected_at / _finding: the latest
#   regression finding of the transfer monitor (history in agent_skill_events).
# - capability_assessments.acceptance_rule: the acceptance a held-out assessment
#   was decided under; a passed cross-technology assessment has at least 5 cases
#   and at least 9/10 of them passing (database-enforced).
# - agent_skill_events gains the transfer_regression_detected event type.
class AddCompatibilityAndNegativeTransferMonitoring < ActiveRecord::Migration[8.1]
  OLD_EVENT_TYPES = "'opened', 'evidence_recorded', 'assessed', 'transitioned', 'transfer_imported', 'transfer_decided', " \
                    "'transfer_quarantined', 'transfer_rolled_back'".freeze
  NEW_EVENT_TYPES = "#{OLD_EVENT_TYPES}, 'transfer_regression_detected'".freeze

  def change
    add_column :capability_transfers, :compatibility_class, :string
    add_column :capability_transfers, :negative_transfer_detected_at, :datetime
    add_column :capability_transfers, :negative_transfer_finding, :jsonb
    add_check_constraint :capability_transfers,
                         "compatibility_class IS NULL OR compatibility_class IN ('same_technology', 'adjacent_technology', 'cross_technology')",
                         name: "capability_transfers_compatibility_class_check"
    add_check_constraint :capability_transfers, "(negative_transfer_detected_at IS NULL) = (negative_transfer_finding IS NULL)",
                         name: "capability_transfers_negative_transfer_finding"

    add_column :capability_assessments, :acceptance_rule, :string, null: false, default: "standard"
    add_check_constraint :capability_assessments, "acceptance_rule IN ('standard', 'cross_technology')",
                         name: "capability_assessments_acceptance_rule_check"
    add_check_constraint :capability_assessments,
                         "NOT passed OR acceptance_rule <> 'cross_technology' OR (case_count >= 5 AND (passed_case_count * 10) >= (case_count * 9))",
                         name: "capability_assessments_cross_technology_pass_rule"

    reversible do |direction|
      direction.up do
        remove_check_constraint :agent_skill_events, name: "agent_skill_events_type_check"
        add_check_constraint :agent_skill_events, "event_type IN (#{NEW_EVENT_TYPES})", name: "agent_skill_events_type_check"
      end
      direction.down do
        remove_check_constraint :agent_skill_events, name: "agent_skill_events_type_check"
        add_check_constraint :agent_skill_events, "event_type IN (#{OLD_EVENT_TYPES})", name: "agent_skill_events_type_check"
      end
    end
  end
end
