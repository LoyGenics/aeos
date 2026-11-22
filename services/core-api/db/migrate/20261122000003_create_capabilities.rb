# Capabilities bounded context: capability registry and temporal ownership by
# org units. Individual, evidence-backed agent skills arrive with the Skills
# registry (Milestone 2) and are deliberately not modelled here.
class CreateCapabilities < ActiveRecord::Migration[8.1]
  def change
    create_table :capabilities, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :key, null: false
      t.string :name, null: false
      t.text :description
      t.string :taxonomy_status, null: false, default: "provisional"
      t.string :source, null: false
      t.string :blueprint_key
      t.timestamps
    end
    add_index :capabilities, [ :enterprise_id, :key ], unique: true
    add_index :capabilities, [ :id, :enterprise_id ], unique: true
    add_check_constraint :capabilities, "taxonomy_status IN ('provisional','reviewed')", name: "capabilities_taxonomy_status_check"

    create_table :capability_ownerships, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :capability_id, null: false
      t.uuid :org_unit_id, null: false
      t.string :accountability, null: false, default: "owner"
      t.datetime :valid_from, null: false
      t.datetime :valid_to
      t.timestamps
    end
    add_index :capability_ownerships, [ :capability_id, :org_unit_id ], unique: true, where: "valid_to IS NULL", name: "index_capability_ownerships_current"
    add_index :capability_ownerships, :org_unit_id
    add_check_constraint :capability_ownerships, "accountability IN ('owner','contributor')", name: "capability_ownerships_accountability_check"
    add_foreign_key :capability_ownerships, :enterprises
    add_foreign_key :capability_ownerships, :capabilities, column: [ :capability_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_ownerships, :org_units, column: [ :org_unit_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
