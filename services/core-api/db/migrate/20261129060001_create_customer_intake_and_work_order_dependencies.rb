# Enterprise operations lifecycle (ADR-0025): customer requests, their versioned
# plans of Work Orders, an append-only request ledger, and explicit dependency
# edges between Work Orders. Nothing here is ever deleted: plans are superseded,
# dependency edges are retired, and every request change is a ledger row.
class CreateCustomerIntakeAndWorkOrderDependencies < ActiveRecord::Migration[8.1]
  REQUEST_STATES = %w[received analyzing planned in_delivery delivered declined].freeze

  def change
    create_table :customer_requests, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :requesting_company_id
      t.string :key, null: false
      t.string :title, null: false
      t.string :requester_name, null: false
      t.string :requester_contact
      t.string :requester_organization
      t.text :problem_statement, null: false
      t.text :desired_outcome, null: false
      t.jsonb :constraints, null: false, default: []
      t.string :priority, null: false, default: "normal"
      t.jsonb :attachments, null: false, default: []
      t.string :state, null: false, default: "received"
      t.uuid :submitted_by_principal_id, null: false
      t.uuid :parent_work_order_id
      t.text :decline_reason
      t.datetime :delivered_at
      t.uuid :delivered_by_principal_id
      t.text :delivery_note
      t.string :customer_acceptance
      t.text :customer_acceptance_note
      t.datetime :customer_acceptance_recorded_at
      t.uuid :customer_acceptance_recorded_by_principal_id
      t.string :idempotency_key
      t.timestamps
    end
    add_index :customer_requests, [ :id, :enterprise_id ], unique: true
    add_index :customer_requests, [ :enterprise_id, :key ], unique: true
    add_index :customer_requests, [ :enterprise_id, :state ]
    add_index :customer_requests, [ :company_id, :state ]
    add_index :customer_requests, [ :enterprise_id, :idempotency_key ], unique: true, where: "idempotency_key IS NOT NULL",
                                                                       name: "index_customer_requests_on_enterprise_idempotency_key"
    add_index :customer_requests, :parent_work_order_id, unique: true, where: "parent_work_order_id IS NOT NULL"
    add_check_constraint :customer_requests, "state IN (#{REQUEST_STATES.map { "'#{_1}'" }.join(', ')})", name: "customer_requests_state_check"
    add_check_constraint :customer_requests, "priority IN ('low', 'normal', 'high', 'urgent')", name: "customer_requests_priority_check"
    add_check_constraint :customer_requests, "key ~ '^CR-[0-9]{4,}$'", name: "customer_requests_key_format"
    add_check_constraint :customer_requests, "customer_acceptance IS NULL OR customer_acceptance IN ('accepted', 'revision_requested')",
                         name: "customer_requests_acceptance_check"
    add_check_constraint :customer_requests, "(customer_acceptance IS NULL) = (customer_acceptance_recorded_by_principal_id IS NULL)",
                         name: "customer_requests_acceptance_recorded_by"
    add_check_constraint :customer_requests, "state <> 'delivered' OR (delivered_at IS NOT NULL AND delivered_by_principal_id IS NOT NULL)",
                         name: "customer_requests_delivery_recorded"
    add_check_constraint :customer_requests, "state <> 'declined' OR decline_reason IS NOT NULL", name: "customer_requests_decline_has_reason"
    add_check_constraint :customer_requests, "jsonb_typeof(constraints) = 'array' AND jsonb_typeof(attachments) = 'array'",
                         name: "customer_requests_lists_are_arrays"
    add_foreign_key :customer_requests, :enterprises
    add_foreign_key :customer_requests, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_requests, :companies, column: [ :requesting_company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_requests, :principals, column: [ :submitted_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_requests, :principals, column: [ :delivered_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_requests, :principals, column: [ :customer_acceptance_recorded_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_requests, :work_orders, column: [ :parent_work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :customer_request_plans, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :customer_request_id, null: false
      t.integer :version, null: false
      t.string :status, null: false, default: "draft"
      t.text :summary, null: false
      t.jsonb :items, null: false, default: []
      t.string :digest, null: false
      t.text :revision_reason
      t.uuid :supersedes_plan_id
      t.uuid :trigger_work_order_id
      t.uuid :authored_by_principal_id, null: false
      t.string :author_kind, null: false
      t.uuid :decided_by_principal_id
      t.datetime :decided_at
      t.text :decision_note
      t.jsonb :work_order_map, null: false, default: {}
      t.timestamps
    end
    add_index :customer_request_plans, [ :id, :enterprise_id ], unique: true
    add_index :customer_request_plans, [ :customer_request_id, :version ], unique: true
    add_index :customer_request_plans, :customer_request_id, unique: true, where: "status = 'draft'", name: "index_customer_request_plans_one_draft"
    add_index :customer_request_plans, :customer_request_id, unique: true, where: "status = 'approved'", name: "index_customer_request_plans_one_approved"
    add_check_constraint :customer_request_plans, "status IN ('draft', 'approved', 'rejected', 'superseded')", name: "customer_request_plans_status_check"
    add_check_constraint :customer_request_plans, "author_kind IN ('human', 'ai', 'service')", name: "customer_request_plans_author_kind_check"
    add_check_constraint :customer_request_plans, "version >= 1", name: "customer_request_plans_version_positive"
    add_check_constraint :customer_request_plans, "digest ~ '^sha256:[0-9a-f]{64}$'", name: "customer_request_plans_digest_format"
    add_check_constraint :customer_request_plans, "(status = 'draft') = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by_principal_id IS NULL)",
                         name: "customer_request_plans_decision_complete"
    add_check_constraint :customer_request_plans,
                         "status NOT IN ('approved', 'superseded') OR decided_by_principal_id <> authored_by_principal_id",
                         name: "customer_request_plans_no_self_approval"
    add_foreign_key :customer_request_plans, :enterprises
    add_foreign_key :customer_request_plans, :customer_requests, column: [ :customer_request_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_request_plans, :customer_request_plans, column: [ :supersedes_plan_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_request_plans, :work_orders, column: [ :trigger_work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_request_plans, :principals, column: [ :authored_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_request_plans, :principals, column: [ :decided_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :customer_request_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :customer_request_id, null: false
      t.string :event, null: false
      t.string :from_state, null: false
      t.string :to_state, null: false
      t.text :reason
      t.jsonb :data, null: false, default: {}
      t.uuid :actor_principal_id
      t.string :actor_display, null: false
      t.string :correlation_id
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
    end
    add_index :customer_request_events, [ :customer_request_id, :occurred_at ]
    add_check_constraint :customer_request_events, "from_state IN (#{REQUEST_STATES.map { "'#{_1}'" }.join(', ')})", name: "customer_request_events_from_state_check"
    add_check_constraint :customer_request_events, "to_state IN (#{REQUEST_STATES.map { "'#{_1}'" }.join(', ')})", name: "customer_request_events_to_state_check"
    add_foreign_key :customer_request_events, :enterprises
    add_foreign_key :customer_request_events, :customer_requests, column: [ :customer_request_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :customer_request_events, :principals, column: [ :actor_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :work_order_dependencies, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :work_order_id, null: false
      t.uuid :depends_on_work_order_id, null: false
      t.string :kind, null: false, default: "blocks"
      t.string :origin, null: false
      t.uuid :created_by_principal_id
      t.string :created_by_display, null: false
      t.datetime :retired_at
      t.string :retired_by_display
      t.text :retired_reason
      t.timestamps
    end
    add_index :work_order_dependencies, [ :id, :enterprise_id ], unique: true
    add_index :work_order_dependencies, [ :work_order_id, :depends_on_work_order_id ], unique: true, where: "retired_at IS NULL",
                                                                                      name: "index_work_order_dependencies_one_active_edge"
    add_index :work_order_dependencies, :depends_on_work_order_id
    add_check_constraint :work_order_dependencies, "work_order_id <> depends_on_work_order_id", name: "work_order_dependencies_not_self"
    add_check_constraint :work_order_dependencies, "kind IN ('blocks', 'informs')", name: "work_order_dependencies_kind_check"
    add_check_constraint :work_order_dependencies, "(retired_at IS NULL) = (retired_reason IS NULL) AND (retired_at IS NULL) = (retired_by_display IS NULL)",
                         name: "work_order_dependencies_retirement_complete"
    add_foreign_key :work_order_dependencies, :enterprises
    add_foreign_key :work_order_dependencies, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_order_dependencies, :work_orders, column: [ :depends_on_work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_order_dependencies, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
