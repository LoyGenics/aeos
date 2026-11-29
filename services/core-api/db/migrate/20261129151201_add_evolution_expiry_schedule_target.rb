# Scheduled expiry sweep (ADR-0024 and ADR-0023 amendments): schedules may
# target the deterministic core-api operation `evolution_expire_temporary`.
class AddEvolutionExpiryScheduleTarget < ActiveRecord::Migration[8.1]
  def up
    remove_check_constraint :schedules, name: "schedules_target_kind_check"
    add_check_constraint :schedules, "target_kind IN ('work_order_template','technology_radar_scan','evolution_expire_temporary')",
                         name: "schedules_target_kind_check"
  end

  def down
    remove_check_constraint :schedules, name: "schedules_target_kind_check"
    add_check_constraint :schedules, "target_kind IN ('work_order_template','technology_radar_scan')", name: "schedules_target_kind_check"
  end
end
