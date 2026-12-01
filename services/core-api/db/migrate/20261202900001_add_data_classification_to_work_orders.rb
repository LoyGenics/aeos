# Data classification of a Work Order (ADR-0040): the highest sensitivity of the
# data its execution may handle. Every routing decision for its model calls uses
# it against an AI connection's classification ceiling, and its episodes take it.
# Existing rows were routed as `internal` (the fixed value before this change).
class AddDataClassificationToWorkOrders < ActiveRecord::Migration[8.1]
  def change
    add_column :work_orders, :data_classification, :string, null: false, default: "internal"
    add_check_constraint :work_orders, "data_classification IN ('internal', 'confidential', 'restricted')",
                         name: "work_orders_data_classification_check"
  end
end
