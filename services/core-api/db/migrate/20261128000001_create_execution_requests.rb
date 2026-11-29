# A person asks for an approved Work Order to be executed by AI agents; a
# workflow worker claims the request and starts the durable workflow (ADR-0017).
class CreateExecutionRequests < ActiveRecord::Migration[8.1]
  def change
    create_table :execution_requests, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :work_order_id, null: false
      t.uuid :requested_by_principal_id, null: false
      t.string :status, null: false, default: "queued"
      t.string :repository_key, null: false
      t.jsonb :agents, null: false, default: {}
      t.string :model
      t.uuid :claimed_by_principal_id
      t.datetime :claimed_at
      t.string :workflow_id
      t.datetime :started_at
      t.text :status_reason
      t.timestamps
    end
    add_index :execution_requests, [ :id, :enterprise_id ], unique: true
    add_index :execution_requests, [ :enterprise_id, :status ]
    add_index :execution_requests, :work_order_id, unique: true, where: "status IN ('queued','claimed')",
                                                    name: "index_execution_requests_one_active_per_work_order"
    add_check_constraint :execution_requests, "status IN ('queued','claimed','started','rejected')", name: "execution_requests_status_check"
    add_check_constraint :execution_requests, "repository_key ~ '^[a-z0-9][a-z0-9._-]{0,62}$'", name: "execution_requests_repository_key_format"
    add_check_constraint :execution_requests, "status = 'queued' OR claimed_by_principal_id IS NOT NULL OR status = 'rejected'",
                         name: "execution_requests_claimed_has_claimer"
    add_foreign_key :execution_requests, :enterprises
    add_foreign_key :execution_requests, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :execution_requests, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :execution_requests, :principals, column: [ :requested_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :execution_requests, :principals, column: [ :claimed_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
