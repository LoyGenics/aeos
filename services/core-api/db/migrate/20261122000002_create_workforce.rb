# Workforce bounded context: role catalog, positions (seats in org units),
# temporal reporting lines, persistent AI employee identities and their
# temporal position assignments.
#
# Reporting relationships, position occupancy, capability ownership and work
# assignments are intentionally separate tables — they are different
# relationships and must not be conflated (master prompt §2.1).
class CreateWorkforce < ActiveRecord::Migration[8.1]
  def change
    create_table :roles, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :key, null: false
      t.string :title, null: false
      t.string :family
      t.text :description
      t.jsonb :responsibilities, null: false, default: []
      t.jsonb :aliases, null: false, default: []
      t.boolean :critical, null: false, default: false
      t.string :source, null: false
      t.timestamps
    end
    add_index :roles, [ :enterprise_id, :key ], unique: true
    add_index :roles, [ :id, :enterprise_id ], unique: true
    add_check_constraint :roles, "source IN ('blueprint','role_catalog')", name: "roles_source_check"

    create_table :positions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :org_unit_id, null: false
      t.uuid :role_id, null: false
      t.string :key, null: false
      t.string :title, null: false
      t.integer :sort_order, null: false, default: 0
      t.string :lifecycle_state, null: false, default: "active"
      t.string :blueprint_key
      t.datetime :activated_at
      t.datetime :retired_at
      t.timestamps
    end
    add_index :positions, [ :enterprise_id, :key ], unique: true
    add_index :positions, [ :id, :enterprise_id ], unique: true
    add_index :positions, [ :org_unit_id, :sort_order ]
    add_index :positions, :role_id
    add_check_constraint :positions, "lifecycle_state IN ('proposed','review','pilot','active','reassessment','merged','retired')", name: "positions_lifecycle_state_check"
    add_foreign_key :positions, :enterprises
    add_foreign_key :positions, :org_units, column: [ :org_unit_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :positions, :roles, column: [ :role_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # Close the org_units <-> positions cycle now that positions exist.
    add_index :org_units, :head_position_id
    add_foreign_key :org_units, :positions, column: [ :head_position_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :reporting_lines, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :position_id, null: false
      t.uuid :manager_position_id, null: false
      t.string :relation, null: false, default: "solid"
      t.string :basis, null: false
      t.datetime :valid_from, null: false
      t.datetime :valid_to
      t.timestamps
    end
    add_index :reporting_lines, :position_id, unique: true, where: "valid_to IS NULL AND relation = 'solid'", name: "index_reporting_lines_one_current_solid_line"
    add_index :reporting_lines, [ :manager_position_id, :valid_to ]
    add_index :reporting_lines, [ :position_id, :valid_from ]
    add_check_constraint :reporting_lines, "relation IN ('solid','dotted')", name: "reporting_lines_relation_check"
    add_check_constraint :reporting_lines, "basis IN ('blueprint','derived','org_change')", name: "reporting_lines_basis_check"
    add_check_constraint :reporting_lines, "position_id <> manager_position_id", name: "reporting_lines_not_self"
    add_check_constraint :reporting_lines, "valid_to IS NULL OR valid_to >= valid_from", name: "reporting_lines_valid_period"
    add_foreign_key :reporting_lines, :enterprises
    add_foreign_key :reporting_lines, :positions, column: [ :position_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :reporting_lines, :positions, column: [ :manager_position_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # Persistent AI employee identity. Runtime executions (Milestone 3+) reference
    # this identity; terminating a runtime never deletes it.
    create_table :agents, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :handle, null: false
      t.string :display_name, null: false
      t.string :kind, null: false, default: "ai"
      t.string :status, null: false, default: "active"
      t.string :origin, null: false
      t.jsonb :profile, null: false, default: {}
      t.datetime :retired_at
      t.timestamps
    end
    add_index :agents, [ :enterprise_id, :handle ], unique: true
    add_index :agents, [ :id, :enterprise_id ], unique: true
    add_check_constraint :agents, "kind IN ('ai')", name: "agents_kind_check"
    add_check_constraint :agents, "status IN ('active','suspended','retired')", name: "agents_status_check"
    add_check_constraint :agents, "origin IN ('initial_staffing','org_change','manual')", name: "agents_origin_check"

    create_table :position_assignments, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :position_id, null: false
      t.uuid :agent_id, null: false
      t.boolean :primary, null: false, default: true
      t.datetime :started_at, null: false
      t.datetime :ended_at
      t.timestamps
    end
    add_index :position_assignments, :position_id, unique: true, where: "ended_at IS NULL", name: "index_position_assignments_one_current_occupant"
    add_index :position_assignments, :agent_id, unique: true, where: "ended_at IS NULL AND \"primary\"", name: "index_position_assignments_one_current_primary"
    add_index :position_assignments, [ :agent_id, :started_at ]
    add_check_constraint :position_assignments, "ended_at IS NULL OR ended_at >= started_at", name: "position_assignments_valid_period"
    add_foreign_key :position_assignments, :enterprises
    add_foreign_key :position_assignments, :positions, column: [ :position_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :position_assignments, :agents, column: [ :agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
