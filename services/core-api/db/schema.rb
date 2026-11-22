# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_11_22_000005) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"

  create_table "access_grants", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "principal_id", null: false
    t.string "role", null: false
    t.uuid "company_id"
    t.uuid "granted_by_principal_id"
    t.datetime "revoked_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["principal_id", "role", "company_id"], name: "index_access_grants_current_unique", unique: true, where: "(revoked_at IS NULL)", nulls_not_distinct: true
    t.check_constraint "(role::text <> ALL (ARRAY['enterprise_admin'::character varying, 'auditor'::character varying]::text[])) OR company_id IS NULL", name: "access_grants_enterprise_roles_unscoped"
    t.check_constraint "role::text <> 'company_manager'::text OR company_id IS NOT NULL", name: "access_grants_company_manager_scoped"
    t.check_constraint "role::text = ANY (ARRAY['enterprise_admin'::character varying, 'company_manager'::character varying, 'viewer'::character varying, 'auditor'::character varying]::text[])", name: "access_grants_role_check"
  end

  create_table "agents", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "handle", null: false
    t.string "display_name", null: false
    t.string "kind", default: "ai", null: false
    t.string "status", default: "active", null: false
    t.string "origin", null: false
    t.jsonb "profile", default: {}, null: false
    t.datetime "retired_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "handle"], name: "index_agents_on_enterprise_id_and_handle", unique: true
    t.index ["id", "enterprise_id"], name: "index_agents_on_id_and_enterprise_id", unique: true
    t.check_constraint "kind::text = 'ai'::text", name: "agents_kind_check"
    t.check_constraint "origin::text = ANY (ARRAY['initial_staffing'::character varying, 'org_change'::character varying, 'manual'::character varying]::text[])", name: "agents_origin_check"
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying, 'suspended'::character varying, 'retired'::character varying]::text[])", name: "agents_status_check"
  end

  create_table "api_tokens", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "principal_id", null: false
    t.string "name", null: false
    t.string "token_prefix", null: false
    t.string "token_digest", null: false
    t.datetime "expires_at", null: false
    t.datetime "last_used_at"
    t.datetime "revoked_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["principal_id"], name: "index_api_tokens_on_principal_id"
    t.index ["token_digest"], name: "index_api_tokens_on_token_digest", unique: true
  end

  create_table "audit_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "action", null: false
    t.string "actor_type", null: false
    t.uuid "actor_principal_id"
    t.string "actor_display", null: false
    t.string "subject_type"
    t.uuid "subject_id"
    t.string "subject_key"
    t.jsonb "data", default: {}, null: false
    t.string "correlation_id"
    t.string "request_id"
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["enterprise_id", "occurred_at"], name: "index_audit_events_on_enterprise_id_and_occurred_at"
    t.index ["subject_type", "subject_id"], name: "index_audit_events_on_subject_type_and_subject_id"
    t.check_constraint "actor_type::text = ANY (ARRAY['human'::character varying, 'ai'::character varying, 'service'::character varying, 'system'::character varying]::text[])", name: "audit_events_actor_type_check"
  end

  create_table "blueprint_imports", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "blueprint_key", null: false
    t.string "version", null: false
    t.string "status", null: false
    t.string "source_sha256", null: false
    t.string "source_path"
    t.string "outcome", null: false
    t.jsonb "stats", default: {}, null: false
    t.uuid "imported_by_principal_id"
    t.string "correlation_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "created_at"], name: "index_blueprint_imports_on_enterprise_id_and_created_at"
    t.check_constraint "outcome::text = ANY (ARRAY['applied'::character varying, 'unchanged'::character varying]::text[])", name: "blueprint_imports_outcome_check"
    t.check_constraint "status::text = ANY (ARRAY['canonical'::character varying, 'derived'::character varying, 'provisional'::character varying]::text[])", name: "blueprint_imports_status_check"
  end

  create_table "capabilities", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "key", null: false
    t.string "name", null: false
    t.text "description"
    t.string "taxonomy_status", default: "provisional", null: false
    t.string "source", null: false
    t.string "blueprint_key"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_capabilities_on_enterprise_id_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_capabilities_on_id_and_enterprise_id", unique: true
    t.check_constraint "taxonomy_status::text = ANY (ARRAY['provisional'::character varying, 'reviewed'::character varying]::text[])", name: "capabilities_taxonomy_status_check"
  end

  create_table "capability_ownerships", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "capability_id", null: false
    t.uuid "org_unit_id", null: false
    t.string "accountability", default: "owner", null: false
    t.datetime "valid_from", null: false
    t.datetime "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["capability_id", "org_unit_id"], name: "index_capability_ownerships_current", unique: true, where: "(valid_to IS NULL)"
    t.index ["org_unit_id"], name: "index_capability_ownerships_on_org_unit_id"
    t.check_constraint "accountability::text = ANY (ARRAY['owner'::character varying, 'contributor'::character varying]::text[])", name: "capability_ownerships_accountability_check"
  end

  create_table "companies", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "parent_company_id"
    t.string "kind", null: false
    t.string "key", null: false
    t.string "number"
    t.string "name", null: false
    t.string "short_name", null: false
    t.string "category"
    t.string "color"
    t.jsonb "localized_names", default: {}, null: false
    t.string "lifecycle_state", default: "active", null: false
    t.string "blueprint_key"
    t.datetime "activated_at"
    t.datetime "retired_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_companies_on_enterprise_id_and_key", unique: true
    t.index ["enterprise_id"], name: "index_companies_one_holding_per_enterprise", unique: true, where: "((kind)::text = 'holding'::text)"
    t.index ["id", "enterprise_id"], name: "index_companies_on_id_and_enterprise_id", unique: true
    t.index ["parent_company_id"], name: "index_companies_on_parent_company_id"
    t.check_constraint "(kind::text = 'holding'::text) = (parent_company_id IS NULL)", name: "companies_parent_matches_kind"
    t.check_constraint "kind::text = ANY (ARRAY['holding'::character varying, 'subsidiary'::character varying]::text[])", name: "companies_kind_check"
    t.check_constraint "lifecycle_state::text = ANY (ARRAY['proposed'::character varying, 'review'::character varying, 'pilot'::character varying, 'active'::character varying, 'reassessment'::character varying, 'merged'::character varying, 'retired'::character varying]::text[])", name: "companies_lifecycle_state_check"
  end

  create_table "enterprises", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.string "key", null: false
    t.string "name", null: false
    t.jsonb "settings", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["key"], name: "index_enterprises_on_key", unique: true
  end

  create_table "identity_sessions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "principal_id", null: false
    t.string "ip_address"
    t.string "user_agent"
    t.datetime "expires_at", null: false
    t.datetime "last_seen_at"
    t.datetime "revoked_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["principal_id"], name: "index_identity_sessions_on_principal_id"
  end

  create_table "org_units", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "parent_id"
    t.uuid "head_position_id"
    t.string "kind", null: false
    t.string "key", null: false
    t.string "code"
    t.integer "number"
    t.integer "sort_order", default: 0, null: false
    t.string "name", null: false
    t.text "mandate"
    t.string "color"
    t.string "lifecycle_state", default: "active", null: false
    t.string "blueprint_key"
    t.datetime "activated_at"
    t.datetime "retired_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["company_id", "parent_id", "sort_order"], name: "index_org_units_on_company_id_and_parent_id_and_sort_order"
    t.index ["company_id"], name: "index_org_units_one_root_per_company", unique: true, where: "((kind)::text = 'company_root'::text)"
    t.index ["enterprise_id", "key"], name: "index_org_units_on_enterprise_id_and_key", unique: true
    t.index ["head_position_id"], name: "index_org_units_on_head_position_id"
    t.index ["id", "enterprise_id"], name: "index_org_units_on_id_and_enterprise_id", unique: true
    t.index ["parent_id"], name: "index_org_units_on_parent_id"
    t.check_constraint "(kind::text = 'company_root'::text) = (parent_id IS NULL)", name: "org_units_root_has_no_parent"
    t.check_constraint "kind::text = ANY (ARRAY['company_root'::character varying, 'executive_domain'::character varying, 'office'::character varying, 'department'::character varying, 'team'::character varying, 'temporary_team'::character varying]::text[])", name: "org_units_kind_check"
    t.check_constraint "lifecycle_state::text = ANY (ARRAY['proposed'::character varying, 'review'::character varying, 'pilot'::character varying, 'active'::character varying, 'reassessment'::character varying, 'merged'::character varying, 'retired'::character varying]::text[])", name: "org_units_lifecycle_state_check"
    t.check_constraint "parent_id IS NULL OR parent_id <> id", name: "org_units_not_own_parent"
  end

  create_table "organization_change_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "change_type", null: false
    t.string "subject_type", null: false
    t.uuid "subject_id", null: false
    t.string "subject_key", null: false
    t.jsonb "before"
    t.jsonb "after"
    t.uuid "blueprint_import_id"
    t.uuid "organization_change_proposal_id"
    t.string "correlation_id"
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["blueprint_import_id"], name: "index_organization_change_events_on_blueprint_import_id"
    t.index ["enterprise_id", "occurred_at"], name: "idx_on_enterprise_id_occurred_at_8e14bb6dbc"
    t.index ["subject_type", "subject_id", "occurred_at"], name: "index_org_change_events_on_subject"
  end

  create_table "outbox_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "event_type", null: false
    t.integer "schema_version", null: false
    t.string "aggregate_type", null: false
    t.uuid "aggregate_id", null: false
    t.jsonb "envelope", null: false
    t.datetime "occurred_at", null: false
    t.datetime "published_at"
    t.integer "attempts", default: 0, null: false
    t.text "last_error"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "event_type", "occurred_at"], name: "idx_on_enterprise_id_event_type_occurred_at_a92cee084d"
    t.index ["occurred_at"], name: "index_outbox_events_unpublished", where: "(published_at IS NULL)"
  end

  create_table "position_assignments", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "position_id", null: false
    t.uuid "agent_id", null: false
    t.boolean "primary", default: true, null: false
    t.datetime "started_at", null: false
    t.datetime "ended_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["agent_id", "started_at"], name: "index_position_assignments_on_agent_id_and_started_at"
    t.index ["agent_id"], name: "index_position_assignments_one_current_primary", unique: true, where: "((ended_at IS NULL) AND \"primary\")"
    t.index ["position_id"], name: "index_position_assignments_one_current_occupant", unique: true, where: "(ended_at IS NULL)"
    t.check_constraint "ended_at IS NULL OR ended_at >= started_at", name: "position_assignments_valid_period"
  end

  create_table "positions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "org_unit_id", null: false
    t.uuid "role_id", null: false
    t.string "key", null: false
    t.string "title", null: false
    t.integer "sort_order", default: 0, null: false
    t.string "lifecycle_state", default: "active", null: false
    t.string "blueprint_key"
    t.datetime "activated_at"
    t.datetime "retired_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_positions_on_enterprise_id_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_positions_on_id_and_enterprise_id", unique: true
    t.index ["org_unit_id", "sort_order"], name: "index_positions_on_org_unit_id_and_sort_order"
    t.index ["role_id"], name: "index_positions_on_role_id"
    t.check_constraint "lifecycle_state::text = ANY (ARRAY['proposed'::character varying, 'review'::character varying, 'pilot'::character varying, 'active'::character varying, 'reassessment'::character varying, 'merged'::character varying, 'retired'::character varying]::text[])", name: "positions_lifecycle_state_check"
  end

  create_table "principals", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "kind", null: false
    t.string "display_name", null: false
    t.string "email"
    t.string "password_digest"
    t.uuid "agent_id"
    t.string "status", default: "active", null: false
    t.datetime "last_authenticated_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index "lower((email)::text)", name: "index_principals_on_lower_email", unique: true, where: "(email IS NOT NULL)"
    t.index ["agent_id"], name: "index_principals_on_agent_id", unique: true, where: "(agent_id IS NOT NULL)"
    t.index ["enterprise_id"], name: "index_principals_on_enterprise_id"
    t.index ["id", "enterprise_id"], name: "index_principals_on_id_and_enterprise_id", unique: true
    t.check_constraint "(kind::text = 'ai'::text) = (agent_id IS NOT NULL)", name: "principals_ai_has_agent"
    t.check_constraint "kind::text = 'human'::text OR password_digest IS NULL", name: "principals_only_humans_have_passwords"
    t.check_constraint "kind::text = ANY (ARRAY['human'::character varying, 'ai'::character varying, 'service'::character varying]::text[])", name: "principals_kind_check"
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying, 'disabled'::character varying]::text[])", name: "principals_status_check"
  end

  create_table "registry_imports", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "registry_version", null: false
    t.string "digest", null: false
    t.string "outcome", null: false
    t.jsonb "stats", default: {}, null: false
    t.string "source_path"
    t.uuid "imported_by_principal_id"
    t.string "correlation_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "created_at"], name: "index_registry_imports_on_enterprise_id_and_created_at"
    t.index ["id", "enterprise_id"], name: "index_registry_imports_on_id_and_enterprise_id", unique: true
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "registry_imports_digest_format"
    t.check_constraint "outcome::text = ANY (ARRAY['applied'::character varying, 'unchanged'::character varying]::text[])", name: "registry_imports_outcome_check"
  end

  create_table "registry_item_versions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "registry_item_id", null: false
    t.uuid "registry_import_id", null: false
    t.string "version", null: false
    t.string "digest", null: false
    t.string "status", null: false
    t.jsonb "content", null: false
    t.datetime "created_at", null: false
    t.index ["id", "enterprise_id"], name: "index_registry_item_versions_on_id_and_enterprise_id", unique: true
    t.index ["registry_import_id"], name: "index_registry_item_versions_on_registry_import_id"
    t.index ["registry_item_id", "version"], name: "index_registry_item_versions_on_registry_item_id_and_version", unique: true
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "registry_item_versions_digest_format"
  end

  create_table "registry_items", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "item_type", null: false
    t.string "key", null: false
    t.uuid "current_version_id"
    t.datetime "retired_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["current_version_id"], name: "index_registry_items_on_current_version_id"
    t.index ["enterprise_id", "item_type", "key"], name: "index_registry_items_on_enterprise_id_and_item_type_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_registry_items_on_id_and_enterprise_id", unique: true
    t.check_constraint "item_type::text = ANY (ARRAY['standard'::character varying, 'skill'::character varying, 'golden_path'::character varying]::text[])", name: "registry_items_type_check"
  end

  create_table "reporting_lines", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "position_id", null: false
    t.uuid "manager_position_id", null: false
    t.string "relation", default: "solid", null: false
    t.string "basis", null: false
    t.datetime "valid_from", null: false
    t.datetime "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["manager_position_id", "valid_to"], name: "index_reporting_lines_on_manager_position_id_and_valid_to"
    t.index ["position_id", "valid_from"], name: "index_reporting_lines_on_position_id_and_valid_from"
    t.index ["position_id"], name: "index_reporting_lines_one_current_solid_line", unique: true, where: "((valid_to IS NULL) AND ((relation)::text = 'solid'::text))"
    t.check_constraint "basis::text = ANY (ARRAY['blueprint'::character varying, 'derived'::character varying, 'org_change'::character varying]::text[])", name: "reporting_lines_basis_check"
    t.check_constraint "position_id <> manager_position_id", name: "reporting_lines_not_self"
    t.check_constraint "relation::text = ANY (ARRAY['solid'::character varying, 'dotted'::character varying]::text[])", name: "reporting_lines_relation_check"
    t.check_constraint "valid_to IS NULL OR valid_to >= valid_from", name: "reporting_lines_valid_period"
  end

  create_table "roles", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "key", null: false
    t.string "title", null: false
    t.string "family"
    t.text "description"
    t.jsonb "responsibilities", default: [], null: false
    t.jsonb "aliases", default: [], null: false
    t.boolean "critical", default: false, null: false
    t.string "source", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_roles_on_enterprise_id_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_roles_on_id_and_enterprise_id", unique: true
    t.check_constraint "source::text = ANY (ARRAY['blueprint'::character varying, 'role_catalog'::character varying]::text[])", name: "roles_source_check"
  end

  add_foreign_key "access_grants", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "access_grants", "principals", column: ["principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agents", "enterprises"
  add_foreign_key "api_tokens", "principals", column: ["principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "audit_events", "enterprises"
  add_foreign_key "blueprint_imports", "enterprises"
  add_foreign_key "capabilities", "enterprises"
  add_foreign_key "capability_ownerships", "capabilities", column: ["capability_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_ownerships", "enterprises"
  add_foreign_key "capability_ownerships", "org_units", column: ["org_unit_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "companies", "companies", column: ["parent_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "companies", "enterprises"
  add_foreign_key "identity_sessions", "principals", column: ["principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "org_units", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "org_units", "enterprises"
  add_foreign_key "org_units", "org_units", column: ["parent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "org_units", "positions", column: ["head_position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_events", "blueprint_imports"
  add_foreign_key "organization_change_events", "enterprises"
  add_foreign_key "outbox_events", "enterprises"
  add_foreign_key "position_assignments", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "position_assignments", "enterprises"
  add_foreign_key "position_assignments", "positions", column: ["position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "positions", "enterprises"
  add_foreign_key "positions", "org_units", column: ["org_unit_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "positions", "roles", column: ["role_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "principals", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "principals", "enterprises"
  add_foreign_key "registry_imports", "enterprises"
  add_foreign_key "registry_item_versions", "registry_imports", column: ["registry_import_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "registry_item_versions", "registry_items", column: ["registry_item_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "registry_items", "enterprises"
  add_foreign_key "registry_items", "registry_item_versions", column: ["current_version_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "reporting_lines", "enterprises"
  add_foreign_key "reporting_lines", "positions", column: ["manager_position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "reporting_lines", "positions", column: ["position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "roles", "enterprises"
end
