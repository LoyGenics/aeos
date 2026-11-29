# AI connections (ADR-0022): several per provider, each naming how it
# authenticates and *where* its credential lives (an environment variable name,
# a keychain label or the official CLI holding the login) — never the secret.
# Connections are retired, never deleted.
class CreateAiConnections < ActiveRecord::Migration[8.1]
  def change
    create_table :ai_connections, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.string :key, null: false
      t.string :display_name, null: false
      t.string :provider, null: false
      t.string :auth_method, null: false
      t.string :credential_ref
      t.uuid :execution_backend_id
      t.jsonb :capabilities, null: false, default: []
      t.jsonb :model_defaults, null: false, default: {}
      t.string :data_residency
      t.string :max_data_classification, null: false, default: "internal"
      t.string :max_risk, null: false, default: "high"
      t.string :billing_mode, null: false, default: "unknown"
      t.jsonb :pricing, null: false, default: {}
      t.uuid :cost_company_id, null: false
      t.string :health_status, null: false, default: "unknown"
      t.text :health_detail
      t.datetime :health_checked_at
      t.string :quota_status, null: false, default: "unknown"
      t.text :quota_detail
      t.datetime :quota_resets_at
      t.string :status, null: false, default: "active"
      t.datetime :retired_at
      t.uuid :retired_by_principal_id
      t.text :retirement_reason
      t.uuid :created_by_principal_id, null: false
      t.timestamps
    end
    add_index :ai_connections, [ :id, :enterprise_id ], unique: true
    add_index :ai_connections, [ :enterprise_id, :key ], unique: true
    add_index :ai_connections, [ :enterprise_id, :provider ]

    add_check_constraint :ai_connections,
                         "auth_method IN ('api_key_env', 'official_cli_login', 'oauth_via_official_tool', 'byor', 'local_model')",
                         name: "ai_connections_auth_method_check"
    add_check_constraint :ai_connections,
                         "credential_ref IS NULL OR credential_ref ~ '^(env:[A-Z_][A-Z0-9_]{0,127}|keychain:[A-Za-z0-9][A-Za-z0-9 ._@/-]{0,127}|cli:[a-z0-9][a-z0-9._-]{0,63})$'",
                         name: "ai_connections_credential_ref_is_reference"
    add_check_constraint :ai_connections, "auth_method <> 'api_key_env' OR credential_ref LIKE 'env:%'",
                         name: "ai_connections_api_key_env_names_variable"
    add_check_constraint :ai_connections, "jsonb_typeof(capabilities) = 'array'", name: "ai_connections_capabilities_array"
    add_check_constraint :ai_connections, "jsonb_typeof(model_defaults) = 'object'", name: "ai_connections_model_defaults_object"
    add_check_constraint :ai_connections, "jsonb_typeof(pricing) = 'object'", name: "ai_connections_pricing_object"
    add_check_constraint :ai_connections, "max_data_classification IN ('internal', 'confidential', 'restricted')",
                         name: "ai_connections_classification_check"
    add_check_constraint :ai_connections, "max_risk IN ('low', 'medium', 'high')", name: "ai_connections_max_risk_check"
    add_check_constraint :ai_connections, "billing_mode IN ('metered_api', 'subscription', 'local_compute', 'free_tier', 'unknown')",
                         name: "ai_connections_billing_mode_check"
    add_check_constraint :ai_connections, "health_status IN ('unknown', 'healthy', 'degraded', 'unhealthy')",
                         name: "ai_connections_health_status_check"
    add_check_constraint :ai_connections, "quota_status IN ('unknown', 'available', 'limited', 'exhausted')",
                         name: "ai_connections_quota_status_check"
    add_check_constraint :ai_connections, "status IN ('active', 'retired')", name: "ai_connections_status_check"
    add_check_constraint :ai_connections,
                         "(status = 'retired') = (retired_at IS NOT NULL AND retired_by_principal_id IS NOT NULL AND retirement_reason IS NOT NULL)",
                         name: "ai_connections_retirement_complete"

    add_foreign_key :ai_connections, :enterprises
    add_foreign_key :ai_connections, :companies, column: [ :cost_company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :ai_connections, :execution_backends, column: [ :execution_backend_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :ai_connections, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :ai_connections, :principals, column: [ :retired_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
