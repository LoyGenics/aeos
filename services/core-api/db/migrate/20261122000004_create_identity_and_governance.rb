# Identity & Access and Governance bounded contexts.
#
# Principals are the authorization subjects: humans, AI agents and services.
# Organizational membership never implies access — access comes only from
# explicit, scoped access grants.
class CreateIdentityAndGovernance < ActiveRecord::Migration[8.1]
  def change
    create_table :principals, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.string :kind, null: false
      t.string :display_name, null: false
      t.string :email
      t.string :password_digest
      t.uuid :agent_id
      t.string :status, null: false, default: "active"
      t.datetime :last_authenticated_at
      t.timestamps
    end
    add_index :principals, "lower(email)", unique: true, where: "email IS NOT NULL", name: "index_principals_on_lower_email"
    add_index :principals, :agent_id, unique: true, where: "agent_id IS NOT NULL"
    add_index :principals, [ :id, :enterprise_id ], unique: true
    add_index :principals, :enterprise_id
    add_check_constraint :principals, "kind IN ('human','ai','service')", name: "principals_kind_check"
    add_check_constraint :principals, "status IN ('active','disabled')", name: "principals_status_check"
    add_check_constraint :principals, "(kind = 'ai') = (agent_id IS NOT NULL)", name: "principals_ai_has_agent"
    add_check_constraint :principals, "kind = 'human' OR password_digest IS NULL", name: "principals_only_humans_have_passwords"
    add_foreign_key :principals, :enterprises
    add_foreign_key :principals, :agents, column: [ :agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # Server-side browser sessions (revocable). The encrypted session cookie only
    # carries this record's id.
    create_table :identity_sessions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :principal_id, null: false
      t.string :ip_address
      t.string :user_agent
      t.datetime :expires_at, null: false
      t.datetime :last_seen_at
      t.datetime :revoked_at
      t.timestamps
    end
    add_index :identity_sessions, :principal_id
    add_foreign_key :identity_sessions, :principals, column: [ :principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # Bearer tokens for non-browser principals. Only a SHA-256 digest is stored.
    create_table :api_tokens, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :principal_id, null: false
      t.string :name, null: false
      t.string :token_prefix, null: false
      t.string :token_digest, null: false
      t.datetime :expires_at, null: false
      t.datetime :last_used_at
      t.datetime :revoked_at
      t.timestamps
    end
    add_index :api_tokens, :token_digest, unique: true
    add_index :api_tokens, :principal_id
    add_foreign_key :api_tokens, :principals, column: [ :principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :access_grants, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :principal_id, null: false
      t.string :role, null: false
      t.uuid :company_id
      t.uuid :granted_by_principal_id
      t.datetime :revoked_at
      t.timestamps
    end
    add_index :access_grants, [ :principal_id, :role, :company_id ], unique: true, where: "revoked_at IS NULL", nulls_not_distinct: true, name: "index_access_grants_current_unique"
    add_check_constraint :access_grants, "role IN ('enterprise_admin','company_manager','viewer','auditor')", name: "access_grants_role_check"
    add_check_constraint :access_grants, "role NOT IN ('enterprise_admin','auditor') OR company_id IS NULL", name: "access_grants_enterprise_roles_unscoped"
    add_check_constraint :access_grants, "role <> 'company_manager' OR company_id IS NOT NULL", name: "access_grants_company_manager_scoped"
    add_foreign_key :access_grants, :principals, column: [ :principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :access_grants, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # Append-only security/compliance log. Application code never updates or
    # deletes rows; production should additionally revoke UPDATE/DELETE from the
    # application database role (see docs/security/THREAT_MODEL.md).
    create_table :audit_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :action, null: false
      t.string :actor_type, null: false
      t.uuid :actor_principal_id
      t.string :actor_display, null: false
      t.string :subject_type
      t.uuid :subject_id
      t.string :subject_key
      t.jsonb :data, null: false, default: {}
      t.string :correlation_id
      t.string :request_id
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
    end
    add_index :audit_events, [ :enterprise_id, :occurred_at ]
    add_index :audit_events, [ :subject_type, :subject_id ]
    add_check_constraint :audit_events, "actor_type IN ('human','ai','service','system')", name: "audit_events_actor_type_check"

    # Transactional outbox: integration events are written in the same database
    # transaction as the state change, then relayed asynchronously (relay arrives
    # with the first consumer, Milestone 3/6). Consumers must be idempotent on id.
    create_table :outbox_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.references :enterprise, type: :uuid, null: false, foreign_key: true, index: false
      t.string :event_type, null: false
      t.integer :schema_version, null: false
      t.string :aggregate_type, null: false
      t.uuid :aggregate_id, null: false
      t.jsonb :envelope, null: false
      t.datetime :occurred_at, null: false
      t.datetime :published_at
      t.integer :attempts, null: false, default: 0
      t.text :last_error
      t.timestamps
    end
    add_index :outbox_events, :occurred_at, where: "published_at IS NULL", name: "index_outbox_events_unpublished"
    add_index :outbox_events, [ :enterprise_id, :event_type, :occurred_at ]
  end
end
