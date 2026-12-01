class CreateAcademyPracticeAssignments < ActiveRecord::Migration[8.1]
  def change
    create_table :academy_practice_assignments, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :brief_id, null: false
      t.uuid :work_order_id, null: false
      t.uuid :learner_id, null: false
      t.string :idempotency_key, limit: 128, null: false
      t.string :request_digest, limit: 64, null: false
      t.datetime :created_at, null: false
    end

    add_index :academy_practice_assignments, [ :enterprise_id, :brief_id, :idempotency_key ], unique: true,
              name: "index_academy_practice_assignments_on_brief_request"
    add_index :academy_practice_assignments, [ :work_order_id, :enterprise_id ], unique: true
    add_check_constraint :academy_practice_assignments, "request_digest ~ '^[a-f0-9]{64}$'",
                         name: "academy_practice_assignments_request_digest"
    add_foreign_key :academy_practice_assignments, :enterprises
    add_foreign_key :academy_practice_assignments, :academy_briefs, column: [ :brief_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :academy_practice_assignments, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :academy_practice_assignments, :agents, column: [ :learner_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
