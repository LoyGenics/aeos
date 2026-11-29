# Standards bounded context (Milestone 2): the control plane's record of which
# standards, skills and golden paths exist and which versions were released.
#
# The authored source is the repository (governance/, skills/) compiled into
# governance/registry.snapshot.json by @aeos/standards. Importing a snapshot
# creates immutable item versions; a content change without a version bump is
# rejected, and items that disappear are retired, never deleted.
class CreateStandardsRegistry < ActiveRecord::Migration[8.1]
  def change
    create_table :registry_imports, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :registry_version, null: false
      t.string :digest, null: false
      t.string :outcome, null: false
      t.jsonb :stats, null: false, default: {}
      t.string :source_path
      t.uuid :imported_by_principal_id
      t.string :correlation_id
      t.timestamps
    end
    add_index :registry_imports, [ :enterprise_id, :created_at ]
    add_index :registry_imports, [ :id, :enterprise_id ], unique: true
    add_check_constraint :registry_imports, "outcome IN ('applied','unchanged')", name: "registry_imports_outcome_check"
    add_check_constraint :registry_imports, "digest ~ '^sha256:[0-9a-f]{64}$'", name: "registry_imports_digest_format"

    create_table :registry_items, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.string :item_type, null: false
      t.string :key, null: false
      t.uuid :current_version_id # FK added below
      t.datetime :retired_at
      t.timestamps
    end
    add_index :registry_items, [ :enterprise_id, :item_type, :key ], unique: true
    add_index :registry_items, [ :id, :enterprise_id ], unique: true
    add_check_constraint :registry_items, "item_type IN ('standard','skill','golden_path')", name: "registry_items_type_check"
    add_foreign_key :registry_items, :enterprises

    create_table :registry_item_versions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :registry_item_id, null: false
      t.uuid :registry_import_id, null: false
      t.string :version, null: false
      t.string :digest, null: false
      t.string :status, null: false
      t.jsonb :content, null: false
      t.datetime :created_at, null: false
    end
    add_index :registry_item_versions, [ :registry_item_id, :version ], unique: true
    add_index :registry_item_versions, [ :id, :enterprise_id ], unique: true
    add_index :registry_item_versions, :registry_import_id
    add_check_constraint :registry_item_versions, "digest ~ '^sha256:[0-9a-f]{64}$'", name: "registry_item_versions_digest_format"
    add_foreign_key :registry_item_versions, :registry_items, column: [ :registry_item_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :registry_item_versions, :registry_imports, column: [ :registry_import_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    add_index :registry_items, :current_version_id
    add_foreign_key :registry_items, :registry_item_versions, column: [ :current_version_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
