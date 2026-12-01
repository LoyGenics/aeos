# Optional idempotency key on POST /work_orders/:key/transitions (ADR-0037):
# a replay with the same key and body returns the stored transition; reuse
# with a different body is refused.
class AddIdempotencyToWorkOrderTransitions < ActiveRecord::Migration[8.1]
  def change
    add_column :work_order_transitions, :idempotency_key, :string, limit: 128
    add_column :work_order_transitions, :request_digest, :string, limit: 64
    add_index :work_order_transitions, [ :work_order_id, :idempotency_key ], unique: true, where: "idempotency_key IS NOT NULL",
              name: "index_work_order_transitions_on_idempotency_key"
    add_check_constraint :work_order_transitions,
                         "(idempotency_key IS NULL) = (request_digest IS NULL) AND (request_digest IS NULL OR request_digest ~ '^[a-f0-9]{64}$')",
                         name: "work_order_transitions_idempotency_digest"
  end
end
