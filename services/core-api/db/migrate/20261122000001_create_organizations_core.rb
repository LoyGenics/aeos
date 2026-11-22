# Organizations bounded context: tenant root (enterprise), companies, org units,
# blueprint import history and organization change history.
#
# Integrity rules enforced in the database (not only in Ruby):
# - every row carries enterprise_id; cross-entity references use composite
#   foreign keys (id, enterprise_id) so a row can never point into another tenant;
# - stable business keys are unique per enterprise;
# - lifecycle states are constrained; rows are retired, never deleted.
class CreateOrganizationsCore < ActiveRecord::Migration[8.1]
  LIFECYCLE_STATES = %w[proposed review pilot active reassessment merged retired].freeze

  def change
    create_table :enterprises, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.string :key, null: false
      t.string :name, null: false
      t.jsonb :settings, null: false, default: {}
      t.timestamps
    end
    add_index :enterprises, :key, unique: true

    create_table :companies, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.uuid :parent_company_id
      t.string :kind, null: false
      t.string :key, null: false
      t.string :number
      t.string :name, null: false
      t.string :short_name, null: false
      t.string :category
      t.string :color
      t.jsonb :localized_names, null: false, default: {}
      t.string :lifecycle_state, null: false, default: "active"
      t.string :blueprint_key # set when the row is managed by a blueprint import
      t.datetime :activated_at
      t.datetime :retired_at
      t.timestamps
    end
    add_index :companies, [ :enterprise_id, :key ], unique: true
    add_index :companies, [ :id, :enterprise_id ], unique: true
    add_index :companies, :enterprise_id, unique: true, where: "kind = 'holding'", name: "index_companies_one_holding_per_enterprise"
    add_index :companies, :parent_company_id
    add_check_constraint :companies, "kind IN ('holding','subsidiary')", name: "companies_kind_check"
    add_check_constraint :companies, lifecycle_check, name: "companies_lifecycle_state_check"
    add_check_constraint :companies, "(kind = 'holding') = (parent_company_id IS NULL)", name: "companies_parent_matches_kind"
    add_foreign_key :companies, :companies, column: [ :parent_company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :org_units, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :parent_id
      t.uuid :head_position_id # FK added after positions exist
      t.string :kind, null: false
      t.string :key, null: false
      t.string :code
      t.integer :number
      t.integer :sort_order, null: false, default: 0
      t.string :name, null: false
      t.text :mandate
      t.string :color
      t.string :lifecycle_state, null: false, default: "active"
      t.string :blueprint_key
      t.datetime :activated_at
      t.datetime :retired_at
      t.timestamps
    end
    add_index :org_units, [ :enterprise_id, :key ], unique: true
    add_index :org_units, [ :id, :enterprise_id ], unique: true
    add_index :org_units, [ :company_id, :parent_id, :sort_order ]
    add_index :org_units, :parent_id
    add_index :org_units, :company_id, unique: true, where: "kind = 'company_root'", name: "index_org_units_one_root_per_company"
    add_check_constraint :org_units, "kind IN ('company_root','executive_domain','office','department','team','temporary_team')", name: "org_units_kind_check"
    add_check_constraint :org_units, lifecycle_check, name: "org_units_lifecycle_state_check"
    add_check_constraint :org_units, "(kind = 'company_root') = (parent_id IS NULL)", name: "org_units_root_has_no_parent"
    add_check_constraint :org_units, "parent_id IS NULL OR parent_id <> id", name: "org_units_not_own_parent"
    add_foreign_key :org_units, :enterprises
    add_foreign_key :org_units, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :org_units, :org_units, column: [ :parent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :blueprint_imports, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :blueprint_key, null: false
      t.string :version, null: false
      t.string :status, null: false
      t.string :source_sha256, null: false
      t.string :source_path
      t.string :outcome, null: false
      t.jsonb :stats, null: false, default: {}
      t.uuid :imported_by_principal_id
      t.string :correlation_id
      t.timestamps
    end
    add_index :blueprint_imports, [ :enterprise_id, :created_at ]
    add_check_constraint :blueprint_imports, "status IN ('canonical','derived','provisional')", name: "blueprint_imports_status_check"
    add_check_constraint :blueprint_imports, "outcome IN ('applied','unchanged')", name: "blueprint_imports_outcome_check"

    # Temporal history of structural changes. Never updated or deleted.
    create_table :organization_change_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :change_type, null: false
      t.string :subject_type, null: false
      t.uuid :subject_id, null: false
      t.string :subject_key, null: false
      t.jsonb :before
      t.jsonb :after
      t.references :blueprint_import, type: :uuid, foreign_key: true
      t.uuid :organization_change_proposal_id # reserved for Milestone 8 (OCP)
      t.string :correlation_id
      t.datetime :occurred_at, null: false
      t.timestamps
    end
    add_index :organization_change_events, [ :enterprise_id, :occurred_at ]
    add_index :organization_change_events, [ :subject_type, :subject_id, :occurred_at ], name: "index_org_change_events_on_subject"
  end

  private

  def lifecycle_check
    "lifecycle_state IN (#{LIFECYCLE_STATES.map { |s| "'#{s}'" }.join(',')})"
  end
end
