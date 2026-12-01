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

ActiveRecord::Schema[8.1].define(version: 2026_12_01_400006) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"

  create_table "academy_briefs", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.string "topic_key", null: false
    t.string "kind", null: false
    t.integer "version", null: false
    t.string "title", null: false
    t.text "summary", null: false
    t.jsonb "document", null: false
    t.string "digest", null: false
    t.string "inputs_digest", null: false
    t.text "body_markdown", null: false
    t.integer "priority", default: 0, null: false
    t.string "priority_basis", null: false
    t.jsonb "target_role_keys", default: [], null: false
    t.jsonb "target_capability_keys", default: [], null: false
    t.datetime "evidence_observed_at"
    t.datetime "generated_at", null: false
    t.uuid "generated_by_principal_id", null: false
    t.datetime "retired_at"
    t.string "retired_reason"
    t.uuid "superseded_by_brief_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "company_id", "topic_key", "version"], name: "index_academy_briefs_topic_versions", unique: true
    t.index ["enterprise_id", "company_id", "topic_key"], name: "index_academy_briefs_one_current_per_topic", unique: true, where: "(retired_at IS NULL)"
    t.index ["id", "enterprise_id"], name: "index_academy_briefs_on_id_and_enterprise_id", unique: true
    t.check_constraint "(document ->> 'authority'::text) = 'data_only'::text", name: "academy_briefs_data_only"
    t.check_constraint "(retired_at IS NULL) = (retired_reason IS NULL)", name: "academy_briefs_retirement_complete"
    t.check_constraint "digest::text ~ '^[a-f0-9]{64}$'::text AND inputs_digest::text ~ '^[a-f0-9]{64}$'::text", name: "academy_briefs_digests"
    t.check_constraint "kind::text = ANY (ARRAY['security_advisory'::character varying, 'major_upgrade'::character varying, 'deprecation'::character varying, 'unmaintained'::character varying, 'verified_lesson'::character varying]::text[])", name: "academy_briefs_kind_check"
    t.check_constraint "priority >= 0 AND priority <= 100", name: "academy_briefs_priority_range"
    t.check_constraint "retired_reason IS NULL OR (retired_reason::text = ANY (ARRAY['superseded'::character varying, 'source_retired'::character varying, 'stale'::character varying]::text[]))", name: "academy_briefs_retired_reason_check"
  end

  create_table "academy_practice_assignments", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "brief_id", null: false
    t.uuid "work_order_id", null: false
    t.uuid "learner_id", null: false
    t.string "idempotency_key", limit: 128, null: false
    t.string "request_digest", limit: 64, null: false
    t.datetime "created_at", null: false
    t.index ["enterprise_id", "brief_id", "idempotency_key"], name: "index_academy_practice_assignments_on_brief_request", unique: true
    t.index ["id", "enterprise_id"], name: "index_academy_practice_assignments_on_id_and_enterprise_id", unique: true
    t.index ["work_order_id", "enterprise_id"], name: "idx_on_work_order_id_enterprise_id_146d5cb163", unique: true
    t.check_constraint "request_digest::text ~ '^[a-f0-9]{64}$'::text", name: "academy_practice_assignments_request_digest"
  end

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

  create_table "agent_capability_profile_versions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "agent_id", null: false
    t.integer "version", null: false
    t.string "reason", limit: 200, null: false
    t.jsonb "snapshot", null: false
    t.string "digest", null: false
    t.uuid "created_by_principal_id"
    t.datetime "created_at", null: false
    t.index ["agent_id", "version"], name: "idx_on_agent_id_version_f89e49c1be", unique: true
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "agent_capability_profile_versions_digest_format"
    t.check_constraint "version >= 1", name: "agent_capability_profile_versions_version_positive"
  end

  create_table "agent_interactions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "work_order_id", null: false
    t.uuid "source_agent_id", null: false
    t.uuid "target_agent_id", null: false
    t.string "kind", null: false
    t.uuid "started_event_id", null: false
    t.datetime "started_at", null: false
    t.datetime "ended_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "source_agent_run_id"
    t.uuid "target_agent_run_id"
    t.jsonb "artifact_digests", default: [], null: false
    t.index ["enterprise_id", "ended_at"], name: "index_agent_interactions_on_enterprise_id_and_ended_at"
    t.index ["enterprise_id", "work_order_id"], name: "index_agent_interactions_on_enterprise_id_and_work_order_id"
    t.index ["source_agent_run_id"], name: "index_agent_interactions_on_source_agent_run_id"
    t.index ["target_agent_run_id", "source_agent_run_id", "kind"], name: "index_agent_interactions_on_runs_and_kind", unique: true, where: "((source_agent_run_id IS NOT NULL) AND (target_agent_run_id IS NOT NULL))"
    t.check_constraint "(source_agent_run_id IS NULL) = (target_agent_run_id IS NULL)", name: "agent_interactions_runs_paired"
    t.check_constraint "jsonb_typeof(artifact_digests) = 'array'::text", name: "agent_interactions_artifact_digests_array"
    t.check_constraint "kind::text = ANY (ARRAY['handoff'::character varying, 'review'::character varying, 'consultation'::character varying, 'escalation'::character varying]::text[])", name: "agent_interactions_kind_check"
    t.check_constraint "source_agent_id <> target_agent_id", name: "agent_interactions_distinct_agents"
    t.check_constraint "source_agent_run_id IS NULL OR source_agent_run_id <> target_agent_run_id", name: "agent_interactions_distinct_runs"
  end

  create_table "agent_runs", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "work_order_id", null: false
    t.uuid "agent_id", null: false
    t.uuid "execution_backend_id", null: false
    t.string "status", default: "queued", null: false
    t.string "governing_risk", null: false
    t.string "standards_lock_digest", null: false
    t.string "context_packet_digest"
    t.jsonb "context_packet", default: {}, null: false
    t.jsonb "request_payload", default: {}, null: false
    t.jsonb "result_payload", default: {}, null: false
    t.jsonb "execution_metadata", default: {}, null: false
    t.string "execution_metadata_digest"
    t.datetime "first_mutation_at"
    t.datetime "started_at"
    t.datetime "ended_at"
    t.datetime "heartbeat_at"
    t.uuid "last_evidence_event_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["agent_id", "status"], name: "index_agent_runs_on_agent_id_and_status"
    t.index ["enterprise_id", "status"], name: "index_agent_runs_on_enterprise_id_and_status"
    t.index ["id", "enterprise_id"], name: "index_agent_runs_on_id_and_enterprise_id", unique: true
    t.index ["work_order_id", "created_at"], name: "index_agent_runs_on_work_order_id_and_created_at"
    t.check_constraint "context_packet_digest IS NULL OR context_packet_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "agent_runs_context_packet_digest_format"
    t.check_constraint "execution_metadata_digest IS NULL OR execution_metadata_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "agent_runs_execution_metadata_digest_format"
    t.check_constraint "governing_risk::text = ANY (ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying]::text[])", name: "agent_runs_governing_risk_check"
    t.check_constraint "standards_lock_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "agent_runs_standards_lock_digest_format"
    t.check_constraint "status::text = ANY (ARRAY['queued'::character varying, 'running'::character varying, 'completed'::character varying, 'failed'::character varying, 'cancelled'::character varying, 'timed_out'::character varying, 'blocked'::character varying]::text[])", name: "agent_runs_status_check"
  end

  create_table "agent_skill_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "agent_skill_id", null: false
    t.string "event_type", null: false
    t.string "from_status"
    t.string "to_status"
    t.string "actor_type", null: false
    t.uuid "actor_principal_id"
    t.text "reason"
    t.jsonb "data", default: {}, null: false
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["agent_skill_id", "occurred_at"], name: "index_agent_skill_events_on_agent_skill_id_and_occurred_at"
    t.check_constraint "actor_type::text = ANY (ARRAY['human'::character varying, 'ai'::character varying, 'service'::character varying, 'system'::character varying]::text[])", name: "agent_skill_events_actor_type_check"
    t.check_constraint "event_type::text = ANY (ARRAY['opened'::character varying, 'evidence_recorded'::character varying, 'assessed'::character varying, 'transitioned'::character varying, 'transfer_imported'::character varying, 'transfer_decided'::character varying, 'transfer_quarantined'::character varying, 'transfer_rolled_back'::character varying, 'transfer_regression_detected'::character varying]::text[])", name: "agent_skill_events_type_check"
    t.check_constraint "from_status IS NULL OR (from_status::text = ANY (ARRAY['candidate'::character varying, 'assessed'::character varying, 'verified'::character varying, 'operational'::character varying, 'suspended'::character varying, 'revoked'::character varying]::text[]))", name: "agent_skill_events_from_status_check"
    t.check_constraint "to_status IS NULL OR (to_status::text = ANY (ARRAY['candidate'::character varying, 'assessed'::character varying, 'verified'::character varying, 'operational'::character varying, 'suspended'::character varying, 'revoked'::character varying]::text[]))", name: "agent_skill_events_to_status_check"
  end

  create_table "agent_skills", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "agent_id", null: false
    t.uuid "company_id", null: false
    t.string "skill_key", limit: 200, null: false
    t.string "skill_source", null: false
    t.uuid "registry_item_version_id"
    t.uuid "capability_id"
    t.string "status", default: "candidate", null: false
    t.string "origin", null: false
    t.uuid "practice_assignment_id"
    t.uuid "opened_by_principal_id", null: false
    t.text "status_reason"
    t.uuid "verified_by_principal_id"
    t.datetime "verified_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["agent_id", "status"], name: "index_agent_skills_on_agent_id_and_status"
    t.index ["company_id", "status"], name: "index_agent_skills_on_company_id_and_status"
    t.index ["enterprise_id", "agent_id", "skill_key"], name: "index_agent_skills_one_live_skill_per_key", unique: true, where: "((status)::text <> 'revoked'::text)"
    t.index ["id", "enterprise_id"], name: "index_agent_skills_on_id_and_enterprise_id", unique: true
    t.check_constraint "(origin::text = 'practice'::text) = (practice_assignment_id IS NOT NULL)", name: "agent_skills_practice_reference"
    t.check_constraint "(skill_source::text = 'registry_skill'::text) = (registry_item_version_id IS NOT NULL) AND (skill_source::text = 'capability'::text) = (capability_id IS NOT NULL)", name: "agent_skills_source_reference"
    t.check_constraint "(verified_at IS NULL) = (verified_by_principal_id IS NULL)", name: "agent_skills_verification_pair"
    t.check_constraint "origin::text = ANY (ARRAY['practice'::character varying, 'transfer'::character varying, 'inherited'::character varying]::text[])", name: "agent_skills_origin_check"
    t.check_constraint "skill_source::text = ANY (ARRAY['registry_skill'::character varying, 'capability'::character varying]::text[])", name: "agent_skills_source_check"
    t.check_constraint "status::text = ANY (ARRAY['candidate'::character varying, 'assessed'::character varying, 'verified'::character varying, 'operational'::character varying, 'suspended'::character varying, 'revoked'::character varying]::text[])", name: "agent_skills_status_check"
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

  create_table "ai_connections", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "key", null: false
    t.string "display_name", null: false
    t.string "provider", null: false
    t.string "auth_method", null: false
    t.string "credential_ref"
    t.uuid "execution_backend_id"
    t.jsonb "capabilities", default: [], null: false
    t.jsonb "model_defaults", default: {}, null: false
    t.string "data_residency"
    t.string "max_data_classification", default: "internal", null: false
    t.string "max_risk", default: "high", null: false
    t.string "billing_mode", default: "unknown", null: false
    t.jsonb "pricing", default: {}, null: false
    t.uuid "cost_company_id", null: false
    t.string "health_status", default: "unknown", null: false
    t.text "health_detail"
    t.datetime "health_checked_at"
    t.string "quota_status", default: "unknown", null: false
    t.text "quota_detail"
    t.datetime "quota_resets_at"
    t.string "status", default: "active", null: false
    t.datetime "retired_at"
    t.uuid "retired_by_principal_id"
    t.text "retirement_reason"
    t.uuid "created_by_principal_id", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_ai_connections_on_enterprise_id_and_key", unique: true
    t.index ["enterprise_id", "provider"], name: "index_ai_connections_on_enterprise_id_and_provider"
    t.index ["id", "enterprise_id"], name: "index_ai_connections_on_id_and_enterprise_id", unique: true
    t.check_constraint "(status::text = 'retired'::text) = (retired_at IS NOT NULL AND retired_by_principal_id IS NOT NULL AND retirement_reason IS NOT NULL)", name: "ai_connections_retirement_complete"
    t.check_constraint "auth_method::text <> 'api_key_env'::text OR credential_ref::text ~~ 'env:%'::text", name: "ai_connections_api_key_env_names_variable"
    t.check_constraint "auth_method::text = ANY (ARRAY['api_key_env'::character varying, 'official_cli_login'::character varying, 'oauth_via_official_tool'::character varying, 'byor'::character varying, 'local_model'::character varying]::text[])", name: "ai_connections_auth_method_check"
    t.check_constraint "billing_mode::text = ANY (ARRAY['metered_api'::character varying, 'subscription'::character varying, 'local_compute'::character varying, 'free_tier'::character varying, 'unknown'::character varying]::text[])", name: "ai_connections_billing_mode_check"
    t.check_constraint "credential_ref IS NULL OR credential_ref::text ~ '^(env:[A-Z_][A-Z0-9_]{0,127}|keychain:[A-Za-z0-9][A-Za-z0-9 ._@/-]{0,127}|cli:[a-z0-9][a-z0-9._-]{0,63})$'::text", name: "ai_connections_credential_ref_is_reference"
    t.check_constraint "health_status::text = ANY (ARRAY['unknown'::character varying, 'healthy'::character varying, 'degraded'::character varying, 'unhealthy'::character varying]::text[])", name: "ai_connections_health_status_check"
    t.check_constraint "jsonb_typeof(capabilities) = 'array'::text", name: "ai_connections_capabilities_array"
    t.check_constraint "jsonb_typeof(model_defaults) = 'object'::text", name: "ai_connections_model_defaults_object"
    t.check_constraint "jsonb_typeof(pricing) = 'object'::text", name: "ai_connections_pricing_object"
    t.check_constraint "max_data_classification::text = ANY (ARRAY['internal'::character varying, 'confidential'::character varying, 'restricted'::character varying]::text[])", name: "ai_connections_classification_check"
    t.check_constraint "max_risk::text = ANY (ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying]::text[])", name: "ai_connections_max_risk_check"
    t.check_constraint "quota_status::text = ANY (ARRAY['unknown'::character varying, 'available'::character varying, 'limited'::character varying, 'exhausted'::character varying]::text[])", name: "ai_connections_quota_status_check"
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying, 'retired'::character varying]::text[])", name: "ai_connections_status_check"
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

  create_table "approvals", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id"
    t.uuid "work_order_id"
    t.string "subject_type", null: false
    t.uuid "subject_id", null: false
    t.string "kind", null: false
    t.string "status", default: "pending", null: false
    t.boolean "independent_review_required", default: true, null: false
    t.uuid "requested_by_principal_id"
    t.uuid "author_principal_id"
    t.uuid "resolved_by_principal_id"
    t.uuid "resolved_by_policy_id"
    t.text "resolution_note"
    t.datetime "requested_at", null: false
    t.datetime "resolved_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "status"], name: "index_approvals_on_enterprise_id_and_status"
    t.index ["id", "enterprise_id"], name: "index_approvals_on_id_and_enterprise_id", unique: true
    t.index ["subject_type", "subject_id"], name: "index_approvals_on_subject_type_and_subject_id"
    t.index ["work_order_id", "status"], name: "index_approvals_on_work_order_id_and_status"
    t.check_constraint "resolved_by_policy_id IS NULL OR status::text = 'approved'::text AND resolved_by_principal_id IS NOT NULL", name: "approvals_policy_resolution_names_authorizer"
    t.check_constraint "NOT (independent_review_required AND resolved_by_principal_id IS NOT NULL AND author_principal_id IS NOT NULL AND resolved_by_principal_id = author_principal_id)", name: "approvals_independent_review_no_self_approval"
    t.check_constraint "status::text = ANY (ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying]::text[])", name: "approvals_status_check"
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

  create_table "budget_alerts", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.string "kind", null: false
    t.integer "threshold_percent"
    t.datetime "period_start"
    t.decimal "limit_usd", precision: 18, scale: 6, null: false
    t.decimal "observed_usd", precision: 18, scale: 6, null: false
    t.uuid "company_budget_id"
    t.uuid "work_order_id"
    t.uuid "agent_run_id"
    t.uuid "schedule_id"
    t.string "dedupe_key", null: false
    t.text "message", null: false
    t.datetime "raised_at", null: false
    t.datetime "created_at", null: false
    t.index ["enterprise_id", "company_id", "raised_at"], name: "idx_on_enterprise_id_company_id_raised_at_61258b3c84"
    t.index ["enterprise_id", "dedupe_key"], name: "index_budget_alerts_on_enterprise_id_and_dedupe_key", unique: true
    t.check_constraint "(kind::text <> ALL (ARRAY['schedule_budget_exceeded'::character varying, 'schedule_budget_exhausted'::character varying]::text[])) OR schedule_id IS NOT NULL", name: "budget_alerts_schedule_has_schedule"
    t.check_constraint "(kind::text = 'company_budget_threshold'::text) = (threshold_percent IS NOT NULL AND company_budget_id IS NOT NULL)", name: "budget_alerts_threshold_only_for_company"
    t.check_constraint "kind::text <> 'run_budget_exceeded'::text OR agent_run_id IS NOT NULL AND work_order_id IS NOT NULL", name: "budget_alerts_run_has_run"
    t.check_constraint "kind::text = ANY (ARRAY['company_budget_threshold'::character varying, 'run_budget_exceeded'::character varying, 'schedule_budget_exceeded'::character varying, 'schedule_budget_exhausted'::character varying]::text[])", name: "budget_alerts_kind_check"
    t.check_constraint "limit_usd >= 0::numeric AND observed_usd >= 0::numeric", name: "budget_alerts_amounts_non_negative"
    t.check_constraint "threshold_percent IS NULL OR (threshold_percent = ANY (ARRAY[80, 100]))", name: "budget_alerts_threshold_values"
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

  create_table "capability_assessment_cases", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "assessment_id", null: false
    t.uuid "work_order_id", null: false
    t.string "result", null: false
    t.jsonb "failure_codes", default: [], null: false
    t.integer "regression_count", null: false
    t.jsonb "agent_run_ids", default: [], null: false
    t.jsonb "episode_ids", default: [], null: false
    t.datetime "created_at", null: false
    t.index ["assessment_id", "work_order_id"], name: "idx_on_assessment_id_work_order_id_bf551243e5", unique: true
    t.index ["work_order_id"], name: "index_capability_assessment_cases_on_work_order_id"
    t.check_constraint "regression_count >= 0 AND (result::text = 'fail'::text OR regression_count = 0)", name: "capability_assessment_cases_regressions"
    t.check_constraint "result::text = ANY (ARRAY['pass'::character varying, 'fail'::character varying]::text[])", name: "capability_assessment_cases_result_check"
  end

  create_table "capability_assessments", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "agent_skill_id", null: false
    t.uuid "capability_transfer_id"
    t.uuid "assessor_principal_id", null: false
    t.boolean "passed", null: false
    t.integer "case_count", null: false
    t.integer "passed_case_count", null: false
    t.integer "regression_count", null: false
    t.jsonb "outcome_problems", default: [], null: false
    t.jsonb "environment_fingerprints", default: [], null: false
    t.jsonb "cost", null: false
    t.string "digest", null: false
    t.datetime "assessed_at", null: false
    t.datetime "created_at", null: false
    t.string "acceptance_rule", default: "standard", null: false
    t.index ["agent_skill_id", "assessed_at"], name: "index_capability_assessments_on_agent_skill_id_and_assessed_at"
    t.index ["capability_transfer_id"], name: "index_capability_assessments_on_capability_transfer_id"
    t.index ["id", "enterprise_id"], name: "index_capability_assessments_on_id_and_enterprise_id", unique: true
    t.check_constraint "NOT passed OR (passed_case_count * 5) >= (case_count * 4) AND regression_count = 0", name: "capability_assessments_pass_rule"
    t.check_constraint "NOT passed OR acceptance_rule::text <> 'cross_technology'::text OR case_count >= 5 AND (passed_case_count * 10) >= (case_count * 9)", name: "capability_assessments_cross_technology_pass_rule"
    t.check_constraint "acceptance_rule::text = ANY (ARRAY['standard'::character varying, 'cross_technology'::character varying]::text[])", name: "capability_assessments_acceptance_rule_check"
    t.check_constraint "case_count >= 1 AND passed_case_count >= 0 AND passed_case_count <= case_count AND regression_count >= 0", name: "capability_assessments_counts"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "capability_assessments_digest_format"
  end

  create_table "capability_evidence", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "agent_skill_id", null: false
    t.string "kind", null: false
    t.string "purpose", null: false
    t.uuid "work_order_id"
    t.uuid "agent_run_id"
    t.uuid "episode_id"
    t.uuid "lesson_version_id"
    t.string "data_origin", default: "production", null: false
    t.integer "regression_count", default: 0, null: false
    t.jsonb "facts", null: false
    t.string "digest", null: false
    t.uuid "recorded_by_principal_id"
    t.datetime "recorded_at", null: false
    t.datetime "created_at", null: false
    t.index ["agent_run_id"], name: "index_capability_evidence_on_agent_run_id"
    t.index ["agent_skill_id", "digest"], name: "index_capability_evidence_on_agent_skill_id_and_digest", unique: true
    t.index ["agent_skill_id", "kind"], name: "index_capability_evidence_on_agent_skill_id_and_kind"
    t.index ["id", "enterprise_id"], name: "index_capability_evidence_on_id_and_enterprise_id", unique: true
    t.index ["work_order_id"], name: "index_capability_evidence_on_work_order_id"
    t.check_constraint "data_origin::text = 'production'::text", name: "capability_evidence_production_only"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "capability_evidence_digest_format"
    t.check_constraint "kind::text = ANY (ARRAY['practice_work_order'::character varying, 'agent_run'::character varying, 'episode'::character varying, 'lesson_version'::character varying, 'outcome'::character varying, 'regression'::character varying]::text[])", name: "capability_evidence_kind_check"
    t.check_constraint "purpose::text = ANY (ARRAY['practice'::character varying, 'operational'::character varying, 'knowledge'::character varying]::text[])", name: "capability_evidence_purpose_check"
    t.check_constraint "regression_count >= 0 AND (kind::text = 'regression'::text) = (regression_count > 0)", name: "capability_evidence_regressions"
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

  create_table "capability_packages", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "package_id", null: false
    t.string "digest", null: false
    t.string "origin", null: false
    t.string "scope", null: false
    t.string "skill_key", limit: 200, null: false
    t.uuid "source_agent_skill_id"
    t.jsonb "document", null: false
    t.uuid "created_by_principal_id", null: false
    t.datetime "created_at", null: false
    t.index ["enterprise_id", "digest"], name: "index_capability_packages_on_enterprise_id_and_digest", unique: true
    t.index ["id", "enterprise_id"], name: "index_capability_packages_on_id_and_enterprise_id", unique: true
    t.index ["source_agent_skill_id"], name: "index_capability_packages_on_source_agent_skill_id"
    t.check_constraint "(origin::text = 'exported'::text) = (source_agent_skill_id IS NOT NULL)", name: "capability_packages_source_reference"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "capability_packages_digest_format"
    t.check_constraint "origin::text = ANY (ARRAY['exported'::character varying, 'imported'::character varying]::text[])", name: "capability_packages_origin_check"
    t.check_constraint "scope::text = ANY (ARRAY['agent'::character varying, 'department'::character varying, 'company'::character varying, 'enterprise'::character varying, 'portable'::character varying]::text[])", name: "capability_packages_scope_check"
  end

  create_table "capability_transfers", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "capability_package_id", null: false
    t.string "package_digest", null: false
    t.uuid "recipient_agent_id", null: false
    t.uuid "recipient_company_id", null: false
    t.uuid "recipient_skill_id", null: false
    t.string "source_kind", null: false
    t.uuid "source_company_id"
    t.string "scope", null: false
    t.string "status", default: "pending_assessment", null: false
    t.jsonb "compatibility", null: false
    t.boolean "negative_transfer", default: false, null: false
    t.jsonb "cost", null: false
    t.uuid "imported_by_principal_id", null: false
    t.datetime "decided_at"
    t.datetime "regressed_at"
    t.datetime "quarantined_at"
    t.uuid "quarantined_by_principal_id"
    t.text "quarantine_reason"
    t.datetime "rolled_back_at"
    t.uuid "rolled_back_by_principal_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "compatibility_class"
    t.datetime "negative_transfer_detected_at"
    t.jsonb "negative_transfer_finding"
    t.index ["enterprise_id", "recipient_company_id", "package_digest"], name: "index_capability_transfers_on_package_context"
    t.index ["id", "enterprise_id"], name: "index_capability_transfers_on_id_and_enterprise_id", unique: true
    t.index ["recipient_agent_id"], name: "index_capability_transfers_on_recipient_agent_id"
    t.index ["recipient_skill_id"], name: "index_capability_transfers_on_recipient_skill_id", unique: true
    t.check_constraint "(negative_transfer_detected_at IS NULL) = (negative_transfer_finding IS NULL)", name: "capability_transfers_negative_transfer_finding"
    t.check_constraint "(quarantined_at IS NULL) = (quarantined_by_principal_id IS NULL) AND (quarantined_at IS NULL) = (quarantine_reason IS NULL)", name: "capability_transfers_quarantine_record"
    t.check_constraint "(source_kind::text = 'same_enterprise'::text) = (source_company_id IS NOT NULL)", name: "capability_transfers_source_company"
    t.check_constraint "(status::text = 'pending_assessment'::text) = (decided_at IS NULL) OR status::text = 'rolled_back'::text", name: "capability_transfers_decision_state"
    t.check_constraint "(status::text = 'rolled_back'::text) = (rolled_back_at IS NOT NULL) AND (rolled_back_at IS NULL) = (rolled_back_by_principal_id IS NULL)", name: "capability_transfers_rollback_record"
    t.check_constraint "compatibility_class IS NULL OR (compatibility_class::text = ANY (ARRAY['same_technology'::character varying, 'adjacent_technology'::character varying, 'cross_technology'::character varying]::text[]))", name: "capability_transfers_compatibility_class_check"
    t.check_constraint "negative_transfer = false OR (status::text = ANY (ARRAY['rejected'::character varying, 'rolled_back'::character varying]::text[]))", name: "capability_transfers_negative_transfer_state"
    t.check_constraint "package_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "capability_transfers_package_digest_format"
    t.check_constraint "scope::text = ANY (ARRAY['department'::character varying, 'company'::character varying, 'enterprise'::character varying, 'portable'::character varying]::text[])", name: "capability_transfers_scope_check"
    t.check_constraint "source_kind::text = ANY (ARRAY['same_enterprise'::character varying, 'external'::character varying]::text[])", name: "capability_transfers_source_kind_check"
    t.check_constraint "status::text = ANY (ARRAY['pending_assessment'::character varying, 'recognized'::character varying, 'rejected'::character varying, 'rolled_back'::character varying]::text[])", name: "capability_transfers_status_check"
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

  create_table "company_budgets", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.decimal "monthly_limit_usd", precision: 12, scale: 2
    t.uuid "set_by_principal_id", null: false
    t.text "reason", null: false
    t.datetime "created_at", null: false
    t.index ["company_id", "created_at"], name: "index_company_budgets_on_company_id_and_created_at"
    t.index ["id", "enterprise_id"], name: "index_company_budgets_on_id_and_enterprise_id", unique: true
    t.check_constraint "char_length(reason) >= 1 AND char_length(reason) <= 2000", name: "company_budgets_reason_length"
    t.check_constraint "monthly_limit_usd IS NULL OR monthly_limit_usd >= 0::numeric", name: "company_budgets_limit_non_negative"
  end

  create_table "customer_request_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "customer_request_id", null: false
    t.string "event", null: false
    t.string "from_state", null: false
    t.string "to_state", null: false
    t.text "reason"
    t.jsonb "data", default: {}, null: false
    t.uuid "actor_principal_id"
    t.string "actor_display", null: false
    t.string "correlation_id"
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["customer_request_id", "occurred_at"], name: "idx_on_customer_request_id_occurred_at_ae7be32184"
    t.check_constraint "from_state::text = ANY (ARRAY['received'::character varying, 'analyzing'::character varying, 'planned'::character varying, 'in_delivery'::character varying, 'delivered'::character varying, 'declined'::character varying]::text[])", name: "customer_request_events_from_state_check"
    t.check_constraint "to_state::text = ANY (ARRAY['received'::character varying, 'analyzing'::character varying, 'planned'::character varying, 'in_delivery'::character varying, 'delivered'::character varying, 'declined'::character varying]::text[])", name: "customer_request_events_to_state_check"
  end

  create_table "customer_request_plans", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "customer_request_id", null: false
    t.integer "version", null: false
    t.string "status", default: "draft", null: false
    t.text "summary", null: false
    t.jsonb "items", default: [], null: false
    t.string "digest", null: false
    t.text "revision_reason"
    t.uuid "supersedes_plan_id"
    t.uuid "trigger_work_order_id"
    t.uuid "authored_by_principal_id", null: false
    t.string "author_kind", null: false
    t.uuid "decided_by_principal_id"
    t.datetime "decided_at"
    t.text "decision_note"
    t.jsonb "work_order_map", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["customer_request_id", "version"], name: "idx_on_customer_request_id_version_95425f563d", unique: true
    t.index ["customer_request_id"], name: "index_customer_request_plans_one_approved", unique: true, where: "((status)::text = 'approved'::text)"
    t.index ["customer_request_id"], name: "index_customer_request_plans_one_draft", unique: true, where: "((status)::text = 'draft'::text)"
    t.index ["id", "enterprise_id"], name: "index_customer_request_plans_on_id_and_enterprise_id", unique: true
    t.check_constraint "(status::text <> ALL (ARRAY['approved'::character varying, 'superseded'::character varying]::text[])) OR decided_by_principal_id <> authored_by_principal_id", name: "customer_request_plans_no_self_approval"
    t.check_constraint "(status::text = 'draft'::text) = (decided_at IS NULL) AND (decided_at IS NULL) = (decided_by_principal_id IS NULL)", name: "customer_request_plans_decision_complete"
    t.check_constraint "author_kind::text = ANY (ARRAY['human'::character varying, 'ai'::character varying, 'service'::character varying]::text[])", name: "customer_request_plans_author_kind_check"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "customer_request_plans_digest_format"
    t.check_constraint "status::text = ANY (ARRAY['draft'::character varying, 'approved'::character varying, 'rejected'::character varying, 'superseded'::character varying]::text[])", name: "customer_request_plans_status_check"
    t.check_constraint "version >= 1", name: "customer_request_plans_version_positive"
  end

  create_table "customer_requests", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "requesting_company_id"
    t.string "key", null: false
    t.string "title", null: false
    t.string "requester_name", null: false
    t.string "requester_contact"
    t.string "requester_organization"
    t.text "problem_statement", null: false
    t.text "desired_outcome", null: false
    t.jsonb "constraints", default: [], null: false
    t.string "priority", default: "normal", null: false
    t.jsonb "attachments", default: [], null: false
    t.string "state", default: "received", null: false
    t.uuid "submitted_by_principal_id", null: false
    t.uuid "parent_work_order_id"
    t.text "decline_reason"
    t.datetime "delivered_at"
    t.uuid "delivered_by_principal_id"
    t.text "delivery_note"
    t.string "customer_acceptance"
    t.text "customer_acceptance_note"
    t.datetime "customer_acceptance_recorded_at"
    t.uuid "customer_acceptance_recorded_by_principal_id"
    t.string "idempotency_key"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["company_id", "state"], name: "index_customer_requests_on_company_id_and_state"
    t.index ["enterprise_id", "idempotency_key"], name: "index_customer_requests_on_enterprise_idempotency_key", unique: true, where: "(idempotency_key IS NOT NULL)"
    t.index ["enterprise_id", "key"], name: "index_customer_requests_on_enterprise_id_and_key", unique: true
    t.index ["enterprise_id", "state"], name: "index_customer_requests_on_enterprise_id_and_state"
    t.index ["id", "enterprise_id"], name: "index_customer_requests_on_id_and_enterprise_id", unique: true
    t.index ["parent_work_order_id"], name: "index_customer_requests_on_parent_work_order_id", unique: true, where: "(parent_work_order_id IS NOT NULL)"
    t.check_constraint "(customer_acceptance IS NULL) = (customer_acceptance_recorded_by_principal_id IS NULL)", name: "customer_requests_acceptance_recorded_by"
    t.check_constraint "customer_acceptance IS NULL OR (customer_acceptance::text = ANY (ARRAY['accepted'::character varying, 'revision_requested'::character varying]::text[]))", name: "customer_requests_acceptance_check"
    t.check_constraint "jsonb_typeof(constraints) = 'array'::text AND jsonb_typeof(attachments) = 'array'::text", name: "customer_requests_lists_are_arrays"
    t.check_constraint "key::text ~ '^CR-[0-9]{4,}$'::text", name: "customer_requests_key_format"
    t.check_constraint "priority::text = ANY (ARRAY['low'::character varying, 'normal'::character varying, 'high'::character varying, 'urgent'::character varying]::text[])", name: "customer_requests_priority_check"
    t.check_constraint "state::text <> 'declined'::text OR decline_reason IS NOT NULL", name: "customer_requests_decline_has_reason"
    t.check_constraint "state::text <> 'delivered'::text OR delivered_at IS NOT NULL AND delivered_by_principal_id IS NOT NULL", name: "customer_requests_delivery_recorded"
    t.check_constraint "state::text = ANY (ARRAY['received'::character varying, 'analyzing'::character varying, 'planned'::character varying, 'in_delivery'::character varying, 'delivered'::character varying, 'declined'::character varying]::text[])", name: "customer_requests_state_check"
  end

  create_table "enterprises", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.string "key", null: false
    t.string "name", null: false
    t.jsonb "settings", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["key"], name: "index_enterprises_on_key", unique: true
  end

  create_table "execution_backends", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "key", null: false
    t.string "contract", null: false
    t.string "provider", null: false
    t.string "integration", null: false
    t.string "availability_status", null: false
    t.string "unattended_use", null: false
    t.string "credential_boundary", null: false
    t.jsonb "descriptor", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_execution_backends_on_enterprise_id_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_execution_backends_on_id_and_enterprise_id", unique: true
    t.check_constraint "availability_status::text = ANY (ARRAY['available'::character varying, 'unavailable'::character varying, 'unverified'::character varying]::text[])", name: "execution_backends_availability_check"
    t.check_constraint "contract::text = ANY (ARRAY['model_execution'::character varying, 'agent_session'::character varying]::text[])", name: "execution_backends_contract_check"
    t.check_constraint "unattended_use::text = ANY (ARRAY['permitted'::character varying, 'not_permitted'::character varying, 'unverified'::character varying]::text[])", name: "execution_backends_unattended_use_check"
  end

  create_table "execution_requests", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "work_order_id", null: false
    t.uuid "requested_by_principal_id", null: false
    t.string "status", default: "queued", null: false
    t.string "repository_key", null: false
    t.jsonb "agents", default: {}, null: false
    t.string "model"
    t.uuid "claimed_by_principal_id"
    t.datetime "claimed_at"
    t.string "workflow_id"
    t.datetime "started_at"
    t.text "status_reason"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.boolean "skip_experience", default: false, null: false
    t.decimal "budget_committed_usd", precision: 12, scale: 2
    t.index ["enterprise_id", "status"], name: "index_execution_requests_on_enterprise_id_and_status"
    t.index ["id", "enterprise_id"], name: "index_execution_requests_on_id_and_enterprise_id", unique: true
    t.index ["work_order_id"], name: "index_execution_requests_one_active_per_work_order", unique: true, where: "((status)::text = ANY ((ARRAY['queued'::character varying, 'claimed'::character varying])::text[]))"
    t.check_constraint "budget_committed_usd IS NULL OR budget_committed_usd >= 0::numeric", name: "execution_requests_budget_committed_non_negative"
    t.check_constraint "repository_key::text ~ '^[a-z0-9][a-z0-9._-]{0,62}$'::text", name: "execution_requests_repository_key_format"
    t.check_constraint "status::text = 'queued'::text OR claimed_by_principal_id IS NOT NULL OR status::text = 'rejected'::text", name: "execution_requests_claimed_has_claimer"
    t.check_constraint "status::text = ANY (ARRAY['queued'::character varying, 'claimed'::character varying, 'started'::character varying, 'rejected'::character varying]::text[])", name: "execution_requests_status_check"
  end

  create_table "experience_episode_rights", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "episode_id", null: false
    t.datetime "retention_expired_at"
    t.boolean "reuse_consent", default: false, null: false
    t.text "consent_basis"
    t.uuid "consent_decided_by_principal_id"
    t.datetime "consent_decided_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "retention_expired_at"], name: "index_experience_episode_rights_on_expiry"
    t.index ["episode_id", "enterprise_id"], name: "index_experience_episode_rights_on_episode", unique: true
    t.check_constraint "(consent_decided_at IS NULL) = (consent_decided_by_principal_id IS NULL) AND (consent_decided_at IS NULL) = (consent_basis IS NULL)", name: "experience_episode_rights_consent_decision_complete"
    t.check_constraint "consent_basis IS NULL OR char_length(consent_basis) >= 10 AND char_length(consent_basis) <= 2000", name: "experience_episode_rights_consent_basis_length"
    t.check_constraint "reuse_consent = false OR consent_decided_at IS NOT NULL", name: "experience_episode_rights_consent_decided"
  end

  create_table "experience_episodes", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id"
    t.uuid "work_order_id"
    t.uuid "episode_id", null: false
    t.integer "version", default: 1, null: false
    t.string "data_origin", null: false
    t.string "governing_risk", null: false
    t.string "outcome_status", null: false
    t.string "visibility", null: false
    t.string "classification", null: false
    t.string "digest", null: false
    t.datetime "recorded_at", null: false
    t.jsonb "payload", null: false
    t.datetime "created_at", null: false
    t.index ["enterprise_id", "episode_id", "version"], name: "index_experience_episodes_unique_version", unique: true
    t.index ["enterprise_id", "recorded_at"], name: "index_experience_episodes_on_enterprise_id_and_recorded_at"
    t.index ["id", "enterprise_id"], name: "index_experience_episodes_on_id_and_enterprise_id", unique: true
    t.check_constraint "data_origin::text = ANY (ARRAY['production'::character varying, 'research'::character varying]::text[])", name: "experience_episodes_data_origin_check"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "experience_episodes_digest_format"
    t.check_constraint "governing_risk::text = ANY (ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying]::text[])", name: "experience_episodes_governing_risk_check"
    t.check_constraint "outcome_status::text = ANY (ARRAY['accepted'::character varying, 'rejected'::character varying, 'abandoned'::character varying, 'partially_resolved'::character varying]::text[])", name: "experience_episodes_outcome_status_check"
  end

  create_table "experience_lesson_contradictions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "lesson_id", null: false
    t.uuid "conflicting_lesson_id", null: false
    t.integer "lesson_version", null: false
    t.string "status", default: "open", null: false
    t.string "resolution"
    t.text "note"
    t.uuid "resolved_by_principal_id"
    t.datetime "detected_at", null: false
    t.datetime "resolved_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["conflicting_lesson_id"], name: "idx_on_conflicting_lesson_id_e309462dbc"
    t.index ["lesson_id", "conflicting_lesson_id", "lesson_version"], name: "index_experience_lesson_contradictions_unique_pair", unique: true
    t.check_constraint "(status::text = 'open'::text) = (resolution IS NULL AND resolved_at IS NULL)", name: "experience_lesson_contradictions_resolution_state"
    t.check_constraint "lesson_id <> conflicting_lesson_id", name: "experience_lesson_contradictions_not_self"
    t.check_constraint "resolution IS NULL OR (resolution::text = ANY (ARRAY['not_conflicting'::character varying, 'superseded_by_revision'::character varying, 'counterpart_inactive'::character varying]::text[]))", name: "experience_lesson_contradictions_resolution_check"
    t.check_constraint "status::text = ANY (ARRAY['open'::character varying, 'resolved'::character varying]::text[])", name: "experience_lesson_contradictions_status_check"
  end

  create_table "experience_lesson_evaluation_cases", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "evaluation_id", null: false
    t.uuid "episode_id", null: false
    t.uuid "work_order_id", null: false
    t.string "result", null: false
    t.jsonb "failure_codes", default: [], null: false
    t.integer "regression_count", null: false
    t.boolean "lesson_applied", null: false
    t.datetime "created_at", null: false
    t.index ["episode_id"], name: "index_experience_lesson_evaluation_cases_on_episode_id"
    t.index ["evaluation_id", "episode_id"], name: "idx_on_evaluation_id_episode_id_c0ba29dfb0", unique: true
    t.check_constraint "regression_count >= 0", name: "experience_lesson_evaluation_cases_regressions"
    t.check_constraint "result::text = ANY (ARRAY['pass'::character varying, 'fail'::character varying]::text[])", name: "experience_lesson_evaluation_cases_result_check"
  end

  create_table "experience_lesson_evaluations", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "lesson_id", null: false
    t.integer "lesson_version", null: false
    t.string "lesson_digest", null: false
    t.uuid "evaluator_principal_id", null: false
    t.string "data_origin", null: false
    t.boolean "passed", null: false
    t.integer "case_count", null: false
    t.integer "passed_case_count", null: false
    t.integer "regression_count", null: false
    t.integer "applied_case_count", null: false
    t.jsonb "outcome_problems", default: [], null: false
    t.jsonb "learning_cost", default: [], null: false
    t.string "digest", null: false
    t.datetime "evaluated_at", null: false
    t.datetime "created_at", null: false
    t.index ["id", "enterprise_id"], name: "index_experience_lesson_evaluations_on_id_and_enterprise_id", unique: true
    t.index ["lesson_id", "evaluated_at"], name: "idx_on_lesson_id_evaluated_at_4609fbd9bc"
    t.check_constraint "case_count >= 1 AND passed_case_count >= 0 AND passed_case_count <= case_count AND regression_count >= 0 AND applied_case_count >= 0 AND applied_case_count <= case_count", name: "experience_lesson_evaluations_counts"
    t.check_constraint "data_origin::text = ANY (ARRAY['production'::character varying, 'research'::character varying]::text[])", name: "experience_lesson_evaluations_data_origin_check"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text AND lesson_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "experience_lesson_evaluations_digest_format"
  end

  create_table "experience_lesson_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "lesson_id", null: false
    t.string "event_type", null: false
    t.string "from_status"
    t.string "to_status"
    t.integer "lesson_version", null: false
    t.string "actor_type", null: false
    t.uuid "actor_principal_id"
    t.text "reason"
    t.jsonb "data", default: {}, null: false
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["lesson_id", "occurred_at"], name: "index_experience_lesson_events_on_lesson_id_and_occurred_at"
    t.check_constraint "actor_type::text = ANY (ARRAY['human'::character varying, 'ai'::character varying, 'service'::character varying, 'system'::character varying]::text[])", name: "experience_lesson_events_actor_type_check"
    t.check_constraint "event_type::text = ANY (ARRAY['created'::character varying, 'transitioned'::character varying, 'evaluated'::character varying, 'revised'::character varying, 'promoted'::character varying, 'rolled_back'::character varying, 'contradiction_flagged'::character varying, 'contradiction_resolved'::character varying, 'outcome_recorded'::character varying]::text[])", name: "experience_lesson_events_type_check"
  end

  create_table "experience_lesson_outcomes", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "lesson_id", null: false
    t.integer "pinned_version", null: false
    t.uuid "agent_run_id", null: false
    t.uuid "episode_id", null: false
    t.boolean "regressed", null: false
    t.integer "regression_count", null: false
    t.string "action", null: false
    t.uuid "recorded_by_principal_id"
    t.datetime "observed_at", null: false
    t.datetime "created_at", null: false
    t.string "pinned_digest"
    t.jsonb "attribution", default: {}, null: false
    t.index ["lesson_id", "agent_run_id"], name: "index_experience_lesson_outcomes_on_lesson_id_and_agent_run_id", unique: true
    t.index ["lesson_id", "observed_at"], name: "index_experience_lesson_outcomes_on_lesson_id_and_observed_at"
    t.check_constraint "action::text = ANY (ARRAY['none'::character varying, 'deprecated'::character varying]::text[])", name: "experience_lesson_outcomes_action_check"
    t.check_constraint "pinned_digest IS NULL OR pinned_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "experience_lesson_outcomes_pinned_digest_format"
    t.check_constraint "regressed = (regression_count > 0)", name: "experience_lesson_outcomes_regressed_matches_count"
  end

  create_table "experience_lesson_sources", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "lesson_id", null: false
    t.uuid "episode_id", null: false
    t.datetime "created_at", null: false
    t.index ["episode_id"], name: "index_experience_lesson_sources_on_episode_id"
    t.index ["lesson_id", "episode_id"], name: "index_experience_lesson_sources_on_lesson_id_and_episode_id", unique: true
  end

  create_table "experience_lesson_versions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "lesson_id", null: false
    t.integer "version", null: false
    t.string "distillation_level", null: false
    t.string "change_kind", null: false
    t.integer "rolled_back_to_version"
    t.uuid "registry_item_version_id"
    t.uuid "created_by_principal_id"
    t.string "digest", null: false
    t.jsonb "document", null: false
    t.datetime "created_at", null: false
    t.index ["id", "enterprise_id"], name: "index_experience_lesson_versions_on_id_and_enterprise_id", unique: true
    t.index ["lesson_id", "version"], name: "index_experience_lesson_versions_on_lesson_id_and_version", unique: true
    t.check_constraint "change_kind::text = ANY (ARRAY['created'::character varying, 'revised'::character varying, 'promoted'::character varying, 'rolled_back'::character varying]::text[])", name: "experience_lesson_versions_change_kind_check"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "experience_lesson_versions_digest_format"
    t.check_constraint "distillation_level::text = ANY (ARRAY['L0'::character varying, 'L1'::character varying, 'L2'::character varying, 'L3'::character varying]::text[])", name: "experience_lesson_versions_level_check"
    t.check_constraint "version >= 1", name: "experience_lesson_versions_version_positive"
  end

  create_table "experience_lessons", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id"
    t.uuid "source_episode_id"
    t.string "key", null: false
    t.integer "version", default: 1, null: false
    t.string "distillation_level", null: false
    t.string "status", default: "candidate", null: false
    t.string "evidence_level", null: false
    t.string "title", null: false
    t.text "mechanism", null: false
    t.jsonb "applicability", default: {}, null: false
    t.jsonb "limitations", default: [], null: false
    t.jsonb "evaluation_evidence", default: {}, null: false
    t.string "promoted_registry_item_key"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "digest", null: false
    t.string "data_origin", default: "production", null: false
    t.uuid "author_principal_id"
    t.jsonb "recommendation"
    t.uuid "registry_item_version_id"
    t.uuid "verified_by_principal_id"
    t.datetime "verified_at"
    t.datetime "review_by"
    t.index ["enterprise_id", "key", "version"], name: "index_experience_lessons_on_enterprise_id_and_key_and_version", unique: true
    t.index ["enterprise_id", "key"], name: "index_experience_lessons_one_live_row_per_key", unique: true, where: "((status)::text <> 'retired'::text)"
    t.index ["enterprise_id", "review_by"], name: "index_experience_lessons_on_enterprise_id_and_review_by", where: "((status)::text = ANY ((ARRAY['verified'::character varying, 'monitored'::character varying])::text[]))"
    t.index ["enterprise_id", "status"], name: "index_experience_lessons_on_enterprise_id_and_status"
    t.index ["id", "enterprise_id"], name: "index_experience_lessons_on_id_and_enterprise_id", unique: true
    t.check_constraint "(distillation_level::text <> ALL (ARRAY['L2'::character varying, 'L3'::character varying]::text[])) OR registry_item_version_id IS NOT NULL OR status::text = 'retired'::text", name: "experience_lessons_registry_backed_levels"
    t.check_constraint "data_origin::text = ANY (ARRAY['production'::character varying, 'research'::character varying]::text[])", name: "experience_lessons_data_origin_check"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "experience_lessons_digest_format"
    t.check_constraint "distillation_level::text = ANY (ARRAY['L0'::character varying, 'L1'::character varying, 'L2'::character varying, 'L3'::character varying]::text[])", name: "experience_lessons_distillation_level_check"
    t.check_constraint "evidence_level::text = ANY (ARRAY['hypothesis'::character varying, 'supported'::character varying]::text[])", name: "experience_lessons_evidence_level_check"
    t.check_constraint "status::text = ANY (ARRAY['candidate'::character varying, 'evaluated'::character varying, 'verified'::character varying, 'promoted'::character varying, 'monitored'::character varying, 'stale'::character varying, 'deprecated'::character varying, 'retired'::character varying, 'rejected'::character varying]::text[])", name: "experience_lessons_status_check"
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

  create_table "impact_predictions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id"
    t.uuid "work_order_id"
    t.uuid "agent_run_id", null: false
    t.uuid "prediction_id", null: false
    t.string "risk_level", null: false
    t.string "depth", null: false
    t.string "digest", null: false
    t.uuid "supersedes_prediction_id"
    t.datetime "recorded_at", null: false
    t.datetime "received_at", null: false
    t.jsonb "payload", null: false
    t.datetime "created_at", null: false
    t.index ["agent_run_id", "received_at"], name: "index_impact_predictions_on_agent_run_id_and_received_at"
    t.index ["enterprise_id", "prediction_id"], name: "index_impact_predictions_on_enterprise_id_and_prediction_id", unique: true
    t.check_constraint "depth::text = ANY (ARRAY['light'::character varying, 'standard'::character varying, 'deep'::character varying]::text[])", name: "impact_predictions_depth_check"
    t.check_constraint "digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "impact_predictions_digest_format"
    t.check_constraint "risk_level::text = ANY (ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying]::text[])", name: "impact_predictions_risk_level_check"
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
    t.datetime "expires_at"
    t.index ["company_id", "parent_id", "sort_order"], name: "index_org_units_on_company_id_and_parent_id_and_sort_order"
    t.index ["company_id"], name: "index_org_units_one_root_per_company", unique: true, where: "((kind)::text = 'company_root'::text)"
    t.index ["enterprise_id", "key"], name: "index_org_units_on_enterprise_id_and_key", unique: true
    t.index ["head_position_id"], name: "index_org_units_on_head_position_id"
    t.index ["id", "enterprise_id"], name: "index_org_units_on_id_and_enterprise_id", unique: true
    t.index ["parent_id"], name: "index_org_units_on_parent_id"
    t.check_constraint "(kind::text = 'company_root'::text) = (parent_id IS NULL)", name: "org_units_root_has_no_parent"
    t.check_constraint "kind::text <> 'temporary_team'::text OR expires_at IS NOT NULL", name: "org_units_temporary_team_expires"
    t.check_constraint "kind::text = ANY (ARRAY['company_root'::character varying, 'executive_domain'::character varying, 'office'::character varying, 'department'::character varying, 'team'::character varying, 'temporary_team'::character varying]::text[])", name: "org_units_kind_check"
    t.check_constraint "lifecycle_state::text = ANY (ARRAY['proposed'::character varying, 'review'::character varying, 'pilot'::character varying, 'active'::character varying, 'reassessment'::character varying, 'merged'::character varying, 'retired'::character varying]::text[])", name: "org_units_lifecycle_state_check"
    t.check_constraint "parent_id IS NULL OR parent_id <> id", name: "org_units_not_own_parent"
  end

  create_table "organization_change_applications", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "organization_change_proposal_id", null: false
    t.string "kind", null: false
    t.uuid "reverses_application_id"
    t.uuid "actor_principal_id"
    t.string "actor_display", null: false
    t.string "impact", null: false
    t.string "interventions_digest", null: false
    t.jsonb "interventions", default: [], null: false
    t.jsonb "effects", default: [], null: false
    t.integer "change_event_count", default: 0, null: false
    t.text "reason"
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["id", "enterprise_id"], name: "index_organization_change_applications_on_id_and_enterprise_id", unique: true
    t.index ["organization_change_proposal_id"], name: "index_org_change_applications_one_apply_per_proposal", unique: true, where: "((kind)::text = 'apply'::text)"
    t.index ["reverses_application_id"], name: "index_org_change_applications_one_revert_per_apply", unique: true, where: "(reverses_application_id IS NOT NULL)"
    t.check_constraint "(kind::text = 'revert'::text) = (reverses_application_id IS NOT NULL)", name: "org_change_applications_revert_names_apply"
    t.check_constraint "impact::text = ANY (ARRAY['low'::character varying, 'high'::character varying]::text[])", name: "org_change_applications_impact_check"
    t.check_constraint "interventions_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "org_change_applications_digest_format"
    t.check_constraint "kind::text = 'apply'::text OR reason IS NOT NULL", name: "org_change_applications_revert_has_reason"
    t.check_constraint "kind::text = ANY (ARRAY['apply'::character varying, 'revert'::character varying]::text[])", name: "org_change_applications_kind_check"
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
    t.uuid "organization_change_application_id"
    t.index ["blueprint_import_id"], name: "index_organization_change_events_on_blueprint_import_id"
    t.index ["enterprise_id", "occurred_at"], name: "idx_on_enterprise_id_occurred_at_8e14bb6dbc"
    t.index ["organization_change_application_id"], name: "index_org_change_events_on_application"
    t.index ["subject_type", "subject_id", "occurred_at"], name: "index_org_change_events_on_subject"
  end

  create_table "organization_change_proposals", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id"
    t.string "key", null: false
    t.integer "version", default: 1, null: false
    t.string "proposal_type", null: false
    t.string "state", default: "proposed", null: false
    t.string "title", null: false
    t.text "capability_gap", null: false
    t.boolean "human_authorization_required", default: true, null: false
    t.jsonb "payload", default: {}, null: false
    t.uuid "approval_id"
    t.uuid "proposed_by_principal_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "key"], name: "index_organization_change_proposals_on_enterprise_id_and_key", unique: true
    t.index ["enterprise_id", "state"], name: "index_organization_change_proposals_on_enterprise_id_and_state"
    t.index ["id", "enterprise_id"], name: "index_organization_change_proposals_on_id_and_enterprise_id", unique: true
    t.check_constraint "proposal_type::text <> 'subsidiary_create'::text OR human_authorization_required = true", name: "organization_change_proposals_subsidiary_human_auth"
    t.check_constraint "state::text = ANY (ARRAY['proposed'::character varying, 'review'::character varying, 'pilot'::character varying, 'active'::character varying, 'reassessment'::character varying, 'merged'::character varying, 'retired'::character varying]::text[])", name: "organization_change_proposals_state_check"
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
    t.datetime "expires_at"
    t.index ["agent_id", "started_at"], name: "index_position_assignments_on_agent_id_and_started_at"
    t.index ["agent_id"], name: "index_position_assignments_one_current_primary", unique: true, where: "((ended_at IS NULL) AND \"primary\")"
    t.index ["position_id"], name: "index_position_assignments_one_current_occupant", unique: true, where: "(ended_at IS NULL)"
    t.check_constraint "ended_at IS NULL OR ended_at >= started_at", name: "position_assignments_valid_period"
    t.check_constraint "expires_at IS NULL OR expires_at > started_at", name: "position_assignments_expiry_after_start"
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
    t.datetime "expires_at"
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

  create_table "radar_advisories", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "radar_scan_id", null: false
    t.uuid "radar_source_id", null: false
    t.uuid "radar_entry_id"
    t.string "repository_key", null: false
    t.string "ecosystem", null: false
    t.string "package_name", null: false
    t.string "version", null: false
    t.string "advisory_id", null: false
    t.jsonb "aliases", default: [], null: false
    t.text "summary"
    t.string "severity", null: false
    t.string "severity_basis", null: false
    t.decimal "cvss_score", precision: 3, scale: 1
    t.string "cvss_vector"
    t.string "database_severity"
    t.jsonb "affected_ranges", default: [], null: false
    t.jsonb "fixed_versions", default: [], null: false
    t.string "range_check", null: false
    t.boolean "affects_version", null: false
    t.datetime "published_at"
    t.datetime "modified_at"
    t.datetime "withdrawn_at"
    t.jsonb "references", default: [], null: false
    t.string "advisory_url", null: false
    t.string "source_url", null: false
    t.string "request_sha256", null: false
    t.datetime "retrieved_at", null: false
    t.string "content_sha256", null: false
    t.datetime "retired_at"
    t.string "retired_reason"
    t.uuid "superseded_by_advisory_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "company_id", "repository_key", "ecosystem", "package_name", "version", "advisory_id"], name: "index_radar_advisories_one_current_per_version", unique: true, where: "(retired_at IS NULL)"
    t.index ["id", "enterprise_id"], name: "index_radar_advisories_on_id_and_enterprise_id", unique: true
    t.index ["radar_entry_id"], name: "index_radar_advisories_on_radar_entry_id"
    t.index ["radar_scan_id"], name: "index_radar_advisories_on_radar_scan_id"
    t.check_constraint "(retired_at IS NULL) = (retired_reason IS NULL)", name: "radar_advisories_retirement_complete"
    t.check_constraint "content_sha256::text ~ '^[a-f0-9]{64}$'::text AND request_sha256::text ~ '^[a-f0-9]{64}$'::text", name: "radar_advisories_digests"
    t.check_constraint "ecosystem::text = ANY (ARRAY['npm'::character varying, 'rubygems'::character varying]::text[])", name: "radar_advisories_ecosystem_check"
    t.check_constraint "range_check::text = ANY (ARRAY['in_range'::character varying, 'listed'::character varying, 'not_confirmed'::character varying, 'withdrawn'::character varying]::text[])", name: "radar_advisories_range_check"
    t.check_constraint "retired_reason IS NULL OR (retired_reason::text = ANY (ARRAY['superseded'::character varying, 'resolved'::character varying, 'dependency_removed'::character varying, 'stale'::character varying]::text[]))", name: "radar_advisories_retired_reason_check"
    t.check_constraint "severity::text = ANY (ARRAY['critical'::character varying, 'high'::character varying, 'moderate'::character varying, 'low'::character varying, 'unknown'::character varying]::text[])", name: "radar_advisories_severity_check"
    t.check_constraint "severity_basis::text = ANY (ARRAY['database'::character varying, 'cvss_v3'::character varying, 'none'::character varying]::text[])", name: "radar_advisories_severity_basis_check"
    t.check_constraint "source_url::text ~ '^https://'::text AND advisory_url::text ~ '^https://'::text", name: "radar_advisories_https_evidence"
  end

  create_table "radar_entries", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "radar_scan_id", null: false
    t.uuid "radar_source_id", null: false
    t.string "repository_key", null: false
    t.string "ecosystem", null: false
    t.string "package_name", null: false
    t.string "current_version", null: false
    t.string "latest_version", null: false
    t.datetime "current_released_at"
    t.datetime "latest_released_at"
    t.string "version_gap", null: false
    t.string "ring", null: false
    t.text "rationale", null: false
    t.text "deprecated_message"
    t.jsonb "used_in", default: [], null: false
    t.string "source_url", null: false
    t.datetime "retrieved_at", null: false
    t.string "content_sha256", null: false
    t.jsonb "evidence", default: {}, null: false
    t.datetime "retired_at"
    t.string "retired_reason"
    t.uuid "superseded_by_entry_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "locked_versions", default: [], null: false
    t.jsonb "advisory_check"
    t.jsonb "assessment"
    t.integer "relevance_score"
    t.integer "expected_value_score"
    t.string "upgrade_effort"
    t.index ["enterprise_id", "company_id", "repository_key", "ecosystem", "package_name"], name: "index_radar_entries_one_current_per_dependency", unique: true, where: "(retired_at IS NULL)"
    t.index ["id", "enterprise_id"], name: "index_radar_entries_on_id_and_enterprise_id", unique: true
    t.index ["radar_scan_id"], name: "index_radar_entries_on_radar_scan_id"
    t.check_constraint "(retired_at IS NULL) = (retired_reason IS NULL)", name: "radar_entries_retirement_complete"
    t.check_constraint "content_sha256::text ~ '^[a-f0-9]{64}$'::text", name: "radar_entries_content_digest"
    t.check_constraint "ecosystem::text = ANY (ARRAY['npm'::character varying::text, 'rubygems'::character varying::text, 'github'::character varying::text])", name: "radar_entries_ecosystem_check"
    t.check_constraint "expected_value_score IS NULL OR expected_value_score >= 0 AND expected_value_score <= 100", name: "radar_entries_expected_value_range"
    t.check_constraint "relevance_score IS NULL OR relevance_score >= 0 AND relevance_score <= 100", name: "radar_entries_relevance_range"
    t.check_constraint "retired_reason IS NULL OR (retired_reason::text = ANY (ARRAY['superseded'::character varying::text, 'dependency_removed'::character varying::text, 'stale'::character varying::text]))", name: "radar_entries_retired_reason_check"
    t.check_constraint "ring::text = ANY (ARRAY['adopt'::character varying::text, 'trial'::character varying::text, 'assess'::character varying::text, 'hold'::character varying::text])", name: "radar_entries_ring_check"
    t.check_constraint "source_url::text ~ '^https://'::text", name: "radar_entries_https_evidence"
    t.check_constraint "upgrade_effort IS NULL OR (upgrade_effort::text = ANY (ARRAY['none'::character varying, 'low'::character varying, 'medium'::character varying, 'high'::character varying, 'unknown'::character varying]::text[]))", name: "radar_entries_upgrade_effort_check"
    t.check_constraint "version_gap::text = ANY (ARRAY['none'::character varying::text, 'patch'::character varying::text, 'minor'::character varying::text, 'major'::character varying::text, 'ahead'::character varying::text, 'unknown'::character varying::text])", name: "radar_entries_gap_check"
  end

  create_table "radar_scans", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.string "repository_key", null: false
    t.uuid "schedule_occurrence_id"
    t.uuid "recorded_by_principal_id", null: false
    t.string "status", null: false
    t.datetime "started_at", null: false
    t.datetime "finished_at", null: false
    t.integer "dependencies_found", default: 0, null: false
    t.integer "entries_recorded", default: 0, null: false
    t.integer "errors_count", default: 0, null: false
    t.jsonb "ring_counts", default: {}, null: false
    t.jsonb "report", default: {}, null: false
    t.text "report_markdown", default: "", null: false
    t.string "document_sha256", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.integer "advisories_recorded", default: 0, null: false
    t.index ["enterprise_id", "company_id", "created_at"], name: "idx_on_enterprise_id_company_id_created_at_f2357ac374"
    t.index ["id", "enterprise_id"], name: "index_radar_scans_on_id_and_enterprise_id", unique: true
    t.index ["schedule_occurrence_id"], name: "index_radar_scans_on_schedule_occurrence_id", unique: true, where: "(schedule_occurrence_id IS NOT NULL)"
    t.check_constraint "repository_key::text ~ '^[a-z0-9][a-z0-9._-]{0,62}$'::text", name: "radar_scans_repository_key_format"
    t.check_constraint "status::text = ANY (ARRAY['completed'::character varying::text, 'partial'::character varying::text, 'failed'::character varying::text])", name: "radar_scans_status_check"
  end

  create_table "radar_sources", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.string "key", null: false
    t.string "name", null: false
    t.string "kind", null: false
    t.string "base_url", null: false
    t.string "status", default: "active", null: false
    t.text "note"
    t.uuid "authorized_by_principal_id", null: false
    t.datetime "authorized_at", null: false
    t.datetime "retired_at"
    t.uuid "retired_by_principal_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "company_id", "key"], name: "index_radar_sources_on_enterprise_id_and_company_id_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_radar_sources_on_id_and_enterprise_id", unique: true
    t.check_constraint "(status::text = 'retired'::text) = (retired_at IS NOT NULL)", name: "radar_sources_retirement_complete"
    t.check_constraint "base_url::text ~ '^https://'::text", name: "radar_sources_https_only"
    t.check_constraint "kind::text = ANY (ARRAY['npm_registry'::character varying, 'rubygems_api'::character varying, 'github_releases'::character varying, 'osv_advisories'::character varying]::text[])", name: "radar_sources_kind_check"
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying::text, 'retired'::character varying::text])", name: "radar_sources_status_check"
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

  create_table "research_experiments", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.string "experiment_id", null: false
    t.integer "version", default: 1, null: false
    t.string "track", null: false
    t.string "evaluation_mode", null: false
    t.string "status", default: "draft", null: false
    t.string "manifest_digest", null: false
    t.datetime "locked_at"
    t.jsonb "manifest", default: {}, null: false
    t.jsonb "results", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "experiment_id", "version"], name: "index_research_experiments_unique_version", unique: true
    t.index ["enterprise_id", "status"], name: "index_research_experiments_on_enterprise_id_and_status"
    t.check_constraint "evaluation_mode::text = ANY (ARRAY['end_to_end_evolution'::character varying, 'controlled_experience'::character varying]::text[])", name: "research_experiments_evaluation_mode_check"
    t.check_constraint "manifest_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "research_experiments_manifest_digest_format"
    t.check_constraint "status::text = ANY (ARRAY['draft'::character varying, 'locked'::character varying, 'running'::character varying, 'completed'::character varying, 'archived'::character varying]::text[])", name: "research_experiments_status_check"
    t.check_constraint "track::text = ANY (ARRAY['model_capability'::character varying, 'adaptive_agent'::character varying, 'organizational'::character varying]::text[])", name: "research_experiments_track_check"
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
    t.datetime "retired_at"
    t.index ["enterprise_id", "key"], name: "index_roles_on_enterprise_id_and_key", unique: true
    t.index ["id", "enterprise_id"], name: "index_roles_on_id_and_enterprise_id", unique: true
    t.check_constraint "source::text = ANY (ARRAY['blueprint'::character varying, 'role_catalog'::character varying, 'org_change'::character varying]::text[])", name: "roles_source_check"
  end

  create_table "schedule_occurrences", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "schedule_id", null: false
    t.string "occurrence_key", null: false
    t.string "trigger", null: false
    t.datetime "scheduled_for", null: false
    t.uuid "trigger_event_id"
    t.string "status", default: "pending", null: false
    t.integer "attempts", default: 0, null: false
    t.datetime "next_attempt_at"
    t.uuid "claimed_by_principal_id"
    t.datetime "claimed_at"
    t.datetime "lease_expires_at"
    t.datetime "finished_at"
    t.decimal "committed_cost_usd", precision: 12, scale: 2, default: "0.0", null: false
    t.uuid "work_order_id"
    t.uuid "requested_by_principal_id"
    t.jsonb "result", default: {}, null: false
    t.text "last_error"
    t.text "skip_reason"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "radar_scan_id"
    t.index ["enterprise_id", "status", "next_attempt_at"], name: "idx_on_enterprise_id_status_next_attempt_at_3d954795d0"
    t.index ["id", "enterprise_id"], name: "index_schedule_occurrences_on_id_and_enterprise_id", unique: true
    t.index ["schedule_id", "created_at"], name: "index_schedule_occurrences_on_schedule_id_and_created_at"
    t.index ["schedule_id", "occurrence_key"], name: "index_schedule_occurrences_on_schedule_id_and_occurrence_key", unique: true
    t.check_constraint "attempts >= 0", name: "schedule_occurrences_attempts_non_negative"
    t.check_constraint "status::text <> 'claimed'::text OR claimed_by_principal_id IS NOT NULL AND lease_expires_at IS NOT NULL", name: "schedule_occurrences_claim_complete"
    t.check_constraint "status::text <> 'pending'::text OR next_attempt_at IS NOT NULL", name: "schedule_occurrences_pending_has_due_time"
    t.check_constraint "status::text = ANY (ARRAY['pending'::character varying, 'claimed'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'skipped'::character varying, 'cancelled'::character varying]::text[])", name: "schedule_occurrences_status_check"
    t.check_constraint "trigger::text = ANY (ARRAY['schedule'::character varying, 'event'::character varying, 'manual'::character varying]::text[])", name: "schedule_occurrences_trigger_check"
  end

  create_table "schedules", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "created_by_principal_id", null: false
    t.string "name", null: false
    t.text "description"
    t.string "status", default: "active", null: false
    t.string "trigger_kind", null: false
    t.datetime "run_at"
    t.string "cron_expression"
    t.string "timezone", default: "UTC", null: false
    t.string "event_type"
    t.jsonb "event_filter", default: {}, null: false
    t.datetime "event_cursor_at"
    t.string "target_kind", null: false
    t.jsonb "target", default: {}, null: false
    t.string "overlap_policy", default: "skip", null: false
    t.integer "max_attempts", default: 3, null: false
    t.integer "retry_backoff_seconds", default: 60, null: false
    t.decimal "budget_limit_usd", precision: 12, scale: 2, null: false
    t.string "budget_period", default: "month", null: false
    t.string "notify_on", default: ["failed", "skipped"], null: false, array: true
    t.datetime "next_run_at"
    t.datetime "last_occurrence_at"
    t.datetime "paused_at"
    t.datetime "cancelled_at"
    t.text "status_reason"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "company_id"], name: "index_schedules_on_enterprise_id_and_company_id"
    t.index ["enterprise_id", "status", "next_run_at"], name: "index_schedules_on_enterprise_id_and_status_and_next_run_at"
    t.index ["id", "company_id"], name: "index_schedules_on_id_and_company_id", unique: true
    t.index ["id", "enterprise_id"], name: "index_schedules_on_id_and_enterprise_id", unique: true
    t.check_constraint "budget_limit_usd >= 0::numeric", name: "schedules_budget_non_negative"
    t.check_constraint "budget_period::text = ANY (ARRAY['day'::character varying, 'week'::character varying, 'month'::character varying]::text[])", name: "schedules_budget_period_check"
    t.check_constraint "max_attempts >= 1 AND max_attempts <= 10", name: "schedules_max_attempts_bounded"
    t.check_constraint "notify_on <@ ARRAY['succeeded'::character varying, 'failed'::character varying, 'skipped'::character varying]", name: "schedules_notify_on_check"
    t.check_constraint "overlap_policy::text = ANY (ARRAY['skip'::character varying, 'queue'::character varying, 'allow'::character varying]::text[])", name: "schedules_overlap_policy_check"
    t.check_constraint "retry_backoff_seconds >= 10 AND retry_backoff_seconds <= 3600", name: "schedules_backoff_bounded"
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying, 'paused'::character varying, 'cancelled'::character varying, 'completed'::character varying]::text[])", name: "schedules_status_check"
    t.check_constraint "target_kind::text = ANY (ARRAY['work_order_template'::character varying, 'technology_radar_scan'::character varying, 'evolution_expire_temporary'::character varying]::text[])", name: "schedules_target_kind_check"
    t.check_constraint "trigger_kind::text = 'once'::text AND run_at IS NOT NULL OR trigger_kind::text = 'cron'::text AND cron_expression IS NOT NULL OR trigger_kind::text = 'event'::text AND event_type IS NOT NULL", name: "schedules_trigger_complete"
    t.check_constraint "trigger_kind::text = ANY (ARRAY['once'::character varying, 'cron'::character varying, 'event'::character varying]::text[])", name: "schedules_trigger_kind_check"
  end

  create_table "standing_approval_policies", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "created_by_principal_id", null: false
    t.string "approval_kind", default: "before_execution", null: false
    t.string "max_risk", default: "low", null: false
    t.text "note"
    t.datetime "expires_at", null: false
    t.datetime "revoked_at"
    t.uuid "revoked_by_principal_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["enterprise_id", "company_id"], name: "idx_on_enterprise_id_company_id_a457e540ee"
    t.index ["id", "enterprise_id"], name: "index_standing_approval_policies_on_id_and_enterprise_id", unique: true
    t.check_constraint "(revoked_at IS NULL) = (revoked_by_principal_id IS NULL)", name: "standing_approval_policies_revocation_complete"
    t.check_constraint "approval_kind::text = 'before_execution'::text", name: "standing_approval_policies_kind_check"
    t.check_constraint "expires_at <= (created_at + 'P90D'::interval)", name: "standing_approval_policies_bounded"
    t.check_constraint "max_risk::text = 'low'::text", name: "standing_approval_policies_low_risk_only"
  end

  create_table "usage_events", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "company_id", null: false
    t.uuid "org_unit_id"
    t.uuid "agent_id"
    t.uuid "work_order_id"
    t.uuid "agent_run_id"
    t.string "kind", null: false
    t.decimal "amount", precision: 18, scale: 6
    t.string "unit", null: false
    t.string "measurement", null: false
    t.string "source", null: false
    t.string "phase", null: false
    t.string "rate_card_ref"
    t.string "currency"
    t.boolean "internal_chargeback", default: false, null: false
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["agent_run_id"], name: "index_usage_events_on_agent_run_id"
    t.index ["enterprise_id", "company_id", "occurred_at"], name: "index_usage_events_on_tenant_company_occurred_at"
    t.index ["work_order_id"], name: "index_usage_events_on_work_order_id"
    t.check_constraint "measurement::text <> 'unknown'::text OR amount IS NULL", name: "usage_events_unknown_amount_null"
    t.check_constraint "measurement::text = ANY (ARRAY['actual'::character varying, 'estimated'::character varying, 'allocated_subscription'::character varying, 'unknown'::character varying]::text[])", name: "usage_events_measurement_check"
  end

  create_table "work_order_clarifications", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "work_order_id", null: false
    t.integer "sequence", null: false
    t.integer "revision", null: false
    t.uuid "supersedes_clarification_id"
    t.text "question", null: false
    t.boolean "blocking", null: false
    t.uuid "asked_by_agent_run_id", null: false
    t.string "analysis_digest", limit: 71, null: false
    t.datetime "asked_at", null: false
    t.text "answer"
    t.uuid "answered_by_principal_id"
    t.datetime "answered_at"
    t.datetime "created_at", null: false
    t.index ["asked_by_agent_run_id"], name: "index_work_order_clarifications_on_asked_by_agent_run_id"
    t.index ["id", "enterprise_id"], name: "index_work_order_clarifications_on_id_and_enterprise_id", unique: true
    t.index ["supersedes_clarification_id"], name: "index_work_order_clarifications_superseded_once", unique: true, where: "(supersedes_clarification_id IS NOT NULL)"
    t.index ["work_order_id", "sequence", "revision"], name: "index_work_order_clarifications_on_revision", unique: true
    t.check_constraint "(answer IS NULL) = (answered_by_principal_id IS NULL) AND (answer IS NULL) = (answered_at IS NULL)", name: "work_order_clarifications_answer_complete"
    t.check_constraint "analysis_digest::text ~ '^sha256:[0-9a-f]{64}$'::text", name: "work_order_clarifications_analysis_digest_format"
    t.check_constraint "answer IS NULL OR char_length(answer) >= 1 AND char_length(answer) <= 4000", name: "work_order_clarifications_answer_length"
    t.check_constraint "char_length(question) >= 5 AND char_length(question) <= 1000", name: "work_order_clarifications_question_length"
    t.check_constraint "revision = 1 AND supersedes_clarification_id IS NULL AND answer IS NULL OR revision > 1 AND supersedes_clarification_id IS NOT NULL AND answer IS NOT NULL", name: "work_order_clarifications_revision_shape"
    t.check_constraint "sequence >= 1", name: "work_order_clarifications_sequence_positive"
  end

  create_table "work_order_dependencies", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "work_order_id", null: false
    t.uuid "depends_on_work_order_id", null: false
    t.string "kind", default: "blocks", null: false
    t.string "origin", null: false
    t.uuid "created_by_principal_id"
    t.string "created_by_display", null: false
    t.datetime "retired_at"
    t.string "retired_by_display"
    t.text "retired_reason"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["depends_on_work_order_id"], name: "index_work_order_dependencies_on_depends_on_work_order_id"
    t.index ["id", "enterprise_id"], name: "index_work_order_dependencies_on_id_and_enterprise_id", unique: true
    t.index ["work_order_id", "depends_on_work_order_id"], name: "index_work_order_dependencies_one_active_edge", unique: true, where: "(retired_at IS NULL)"
    t.check_constraint "(retired_at IS NULL) = (retired_reason IS NULL) AND (retired_at IS NULL) = (retired_by_display IS NULL)", name: "work_order_dependencies_retirement_complete"
    t.check_constraint "kind::text = ANY (ARRAY['blocks'::character varying, 'informs'::character varying]::text[])", name: "work_order_dependencies_kind_check"
    t.check_constraint "work_order_id <> depends_on_work_order_id", name: "work_order_dependencies_not_self"
  end

  create_table "work_order_transitions", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "work_order_id", null: false
    t.string "from_state", null: false
    t.string "to_state", null: false
    t.string "event", null: false
    t.text "reason"
    t.uuid "actor_principal_id"
    t.string "actor_display", null: false
    t.string "correlation_id"
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.string "reason_code"
    t.string "idempotency_key", limit: 128
    t.string "request_digest", limit: 64
    t.index ["enterprise_id", "occurred_at"], name: "index_work_order_transitions_on_enterprise_id_and_occurred_at"
    t.index ["work_order_id", "idempotency_key"], name: "index_work_order_transitions_on_idempotency_key", unique: true, where: "(idempotency_key IS NOT NULL)"
    t.index ["work_order_id", "occurred_at"], name: "index_work_order_transitions_on_work_order_id_and_occurred_at"
    t.check_constraint "(idempotency_key IS NULL) = (request_digest IS NULL) AND (request_digest IS NULL OR request_digest::text ~ '^[a-f0-9]{64}$'::text)", name: "work_order_transitions_idempotency_digest"
    t.check_constraint "from_state::text = ANY (ARRAY['draft'::character varying, 'clarifying'::character varying, 'ready'::character varying, 'approved'::character varying, 'queued'::character varying, 'running'::character varying, 'review'::character varying, 'rework_required'::character varying, 'accepted'::character varying, 'delivered'::character varying, 'blocked'::character varying, 'failed'::character varying, 'rejected'::character varying, 'cancelled'::character varying]::text[])", name: "work_order_transitions_from_state_check"
    t.check_constraint "reason_code IS NULL OR event::text = 'block'::text", name: "work_order_transitions_reason_code_only_on_block"
    t.check_constraint "reason_code IS NULL OR reason_code::text = 'clarification_required'::text", name: "work_order_transitions_reason_code_check"
    t.check_constraint "to_state::text = ANY (ARRAY['draft'::character varying, 'clarifying'::character varying, 'ready'::character varying, 'approved'::character varying, 'queued'::character varying, 'running'::character varying, 'review'::character varying, 'rework_required'::character varying, 'accepted'::character varying, 'delivered'::character varying, 'blocked'::character varying, 'failed'::character varying, 'rejected'::character varying, 'cancelled'::character varying]::text[])", name: "work_order_transitions_to_state_check"
  end

  create_table "work_orders", id: :uuid, default: -> { "uuidv7()" }, force: :cascade do |t|
    t.uuid "enterprise_id", null: false
    t.uuid "parent_work_order_id"
    t.uuid "company_id", null: false
    t.uuid "requesting_company_id"
    t.string "key", null: false
    t.string "title", null: false
    t.text "description"
    t.string "state", default: "draft", null: false
    t.uuid "requester_principal_id", null: false
    t.uuid "responsible_org_unit_id"
    t.uuid "responsible_agent_id"
    t.jsonb "required_capabilities", default: [], null: false
    t.jsonb "requirements", default: [], null: false
    t.jsonb "acceptance_criteria", default: [], null: false
    t.jsonb "deliverables", default: [], null: false
    t.jsonb "dependencies", default: [], null: false
    t.jsonb "budget", default: {}, null: false
    t.jsonb "risk", default: {}, null: false
    t.jsonb "approval_policy", default: {}, null: false
    t.integer "retries_used", default: 0, null: false
    t.integer "rework_cycles_used", default: 0, null: false
    t.integer "delegation_depth", default: 0, null: false
    t.datetime "deadline_at"
    t.string "idempotency_key"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "data_classification", default: "internal", null: false
    t.index ["company_id", "state"], name: "index_work_orders_on_company_id_and_state"
    t.index ["enterprise_id", "idempotency_key"], name: "index_work_orders_on_enterprise_idempotency_key", unique: true, where: "(idempotency_key IS NOT NULL)"
    t.index ["enterprise_id", "key"], name: "index_work_orders_on_enterprise_id_and_key", unique: true
    t.index ["enterprise_id", "state"], name: "index_work_orders_on_enterprise_id_and_state"
    t.index ["id", "enterprise_id"], name: "index_work_orders_on_id_and_enterprise_id", unique: true
    t.check_constraint "data_classification::text = ANY (ARRAY['internal'::character varying, 'confidential'::character varying, 'restricted'::character varying]::text[])", name: "work_orders_data_classification_check"
    t.check_constraint "parent_work_order_id IS NULL OR parent_work_order_id <> id", name: "work_orders_not_own_parent"
    t.check_constraint "retries_used >= 0 AND rework_cycles_used >= 0 AND delegation_depth >= 0", name: "work_orders_non_negative_counters"
    t.check_constraint "state::text = ANY (ARRAY['draft'::character varying, 'clarifying'::character varying, 'ready'::character varying, 'approved'::character varying, 'queued'::character varying, 'running'::character varying, 'review'::character varying, 'rework_required'::character varying, 'accepted'::character varying, 'delivered'::character varying, 'blocked'::character varying, 'failed'::character varying, 'rejected'::character varying, 'cancelled'::character varying]::text[])", name: "work_orders_state_check"
  end

  add_foreign_key "academy_briefs", "academy_briefs", column: ["superseded_by_brief_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "academy_briefs", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "academy_briefs", "enterprises"
  add_foreign_key "academy_briefs", "principals", column: ["generated_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "academy_practice_assignments", "academy_briefs", column: ["brief_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "academy_practice_assignments", "agents", column: ["learner_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "academy_practice_assignments", "enterprises"
  add_foreign_key "academy_practice_assignments", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "access_grants", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "access_grants", "principals", column: ["principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_capability_profile_versions", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_capability_profile_versions", "enterprises"
  add_foreign_key "agent_capability_profile_versions", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_interactions", "agent_runs", column: ["source_agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_interactions", "agent_runs", column: ["target_agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_interactions", "agents", column: ["source_agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_interactions", "agents", column: ["target_agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_interactions", "enterprises"
  add_foreign_key "agent_interactions", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_runs", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_runs", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_runs", "enterprises"
  add_foreign_key "agent_runs", "execution_backends", column: ["execution_backend_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_runs", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skill_events", "agent_skills", column: ["agent_skill_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skill_events", "enterprises"
  add_foreign_key "agent_skill_events", "principals", column: ["actor_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "academy_practice_assignments", column: ["practice_assignment_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "capabilities", column: ["capability_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "enterprises"
  add_foreign_key "agent_skills", "principals", column: ["opened_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "principals", column: ["verified_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agent_skills", "registry_item_versions", column: ["registry_item_version_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "agents", "enterprises"
  add_foreign_key "ai_connections", "companies", column: ["cost_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "ai_connections", "enterprises"
  add_foreign_key "ai_connections", "execution_backends", column: ["execution_backend_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "ai_connections", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "ai_connections", "principals", column: ["retired_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "api_tokens", "principals", column: ["principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "approvals", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "approvals", "enterprises"
  add_foreign_key "approvals", "principals", column: ["author_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "approvals", "principals", column: ["requested_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "approvals", "principals", column: ["resolved_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "approvals", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "approvals", "standing_approval_policies", column: ["resolved_by_policy_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "audit_events", "enterprises"
  add_foreign_key "blueprint_imports", "enterprises"
  add_foreign_key "budget_alerts", "agent_runs", column: ["agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "budget_alerts", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "budget_alerts", "company_budgets", column: ["company_budget_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "budget_alerts", "enterprises"
  add_foreign_key "budget_alerts", "schedules", column: ["schedule_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "budget_alerts", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capabilities", "enterprises"
  add_foreign_key "capability_assessment_cases", "capability_assessments", column: ["assessment_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_assessment_cases", "enterprises"
  add_foreign_key "capability_assessment_cases", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_assessments", "agent_skills", column: ["agent_skill_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_assessments", "capability_transfers", column: ["capability_transfer_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_assessments", "enterprises"
  add_foreign_key "capability_assessments", "principals", column: ["assessor_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_evidence", "agent_runs", column: ["agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_evidence", "agent_skills", column: ["agent_skill_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_evidence", "enterprises"
  add_foreign_key "capability_evidence", "experience_episodes", column: ["episode_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_evidence", "experience_lesson_versions", column: ["lesson_version_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_evidence", "principals", column: ["recorded_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_evidence", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_ownerships", "capabilities", column: ["capability_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_ownerships", "enterprises"
  add_foreign_key "capability_ownerships", "org_units", column: ["org_unit_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_packages", "agent_skills", column: ["source_agent_skill_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_packages", "enterprises"
  add_foreign_key "capability_packages", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "agent_skills", column: ["recipient_skill_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "agents", column: ["recipient_agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "capability_packages", column: ["capability_package_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "companies", column: ["recipient_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "companies", column: ["source_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "enterprises"
  add_foreign_key "capability_transfers", "principals", column: ["imported_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "principals", column: ["quarantined_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "capability_transfers", "principals", column: ["rolled_back_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "companies", "companies", column: ["parent_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "companies", "enterprises"
  add_foreign_key "company_budgets", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "company_budgets", "enterprises"
  add_foreign_key "company_budgets", "principals", column: ["set_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_events", "customer_requests", column: ["customer_request_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_events", "enterprises"
  add_foreign_key "customer_request_events", "principals", column: ["actor_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_plans", "customer_request_plans", column: ["supersedes_plan_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_plans", "customer_requests", column: ["customer_request_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_plans", "enterprises"
  add_foreign_key "customer_request_plans", "principals", column: ["authored_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_plans", "principals", column: ["decided_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_request_plans", "work_orders", column: ["trigger_work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_requests", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_requests", "companies", column: ["requesting_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_requests", "enterprises"
  add_foreign_key "customer_requests", "principals", column: ["customer_acceptance_recorded_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_requests", "principals", column: ["delivered_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_requests", "principals", column: ["submitted_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "customer_requests", "work_orders", column: ["parent_work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "execution_backends", "enterprises"
  add_foreign_key "execution_requests", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "execution_requests", "enterprises"
  add_foreign_key "execution_requests", "principals", column: ["claimed_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "execution_requests", "principals", column: ["requested_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "execution_requests", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_episode_rights", "enterprises"
  add_foreign_key "experience_episode_rights", "experience_episodes", column: ["episode_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_episode_rights", "principals", column: ["consent_decided_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_episodes", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_episodes", "enterprises"
  add_foreign_key "experience_episodes", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_contradictions", "enterprises"
  add_foreign_key "experience_lesson_contradictions", "experience_lessons", column: ["conflicting_lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_contradictions", "experience_lessons", column: ["lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_contradictions", "principals", column: ["resolved_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_evaluation_cases", "enterprises"
  add_foreign_key "experience_lesson_evaluation_cases", "experience_episodes", column: ["episode_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_evaluation_cases", "experience_lesson_evaluations", column: ["evaluation_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_evaluation_cases", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_evaluations", "enterprises"
  add_foreign_key "experience_lesson_evaluations", "experience_lessons", column: ["lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_evaluations", "principals", column: ["evaluator_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_events", "enterprises"
  add_foreign_key "experience_lesson_events", "experience_lessons", column: ["lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_events", "principals", column: ["actor_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_outcomes", "agent_runs", column: ["agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_outcomes", "enterprises"
  add_foreign_key "experience_lesson_outcomes", "experience_episodes", column: ["episode_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_outcomes", "experience_lessons", column: ["lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_outcomes", "principals", column: ["recorded_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_sources", "enterprises"
  add_foreign_key "experience_lesson_sources", "experience_episodes", column: ["episode_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_sources", "experience_lessons", column: ["lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_versions", "enterprises"
  add_foreign_key "experience_lesson_versions", "experience_lessons", column: ["lesson_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_versions", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lesson_versions", "registry_item_versions", column: ["registry_item_version_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lessons", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lessons", "enterprises"
  add_foreign_key "experience_lessons", "experience_episodes", column: ["source_episode_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lessons", "principals", column: ["author_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lessons", "principals", column: ["verified_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "experience_lessons", "registry_item_versions", column: ["registry_item_version_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "identity_sessions", "principals", column: ["principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "impact_predictions", "agent_runs", column: ["agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "impact_predictions", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "impact_predictions", "enterprises"
  add_foreign_key "impact_predictions", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "org_units", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "org_units", "enterprises"
  add_foreign_key "org_units", "org_units", column: ["parent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "org_units", "positions", column: ["head_position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_applications", "enterprises"
  add_foreign_key "organization_change_applications", "organization_change_applications", column: ["reverses_application_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_applications", "organization_change_proposals", column: ["organization_change_proposal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_applications", "principals", column: ["actor_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_events", "blueprint_imports"
  add_foreign_key "organization_change_events", "enterprises"
  add_foreign_key "organization_change_events", "organization_change_applications", column: ["organization_change_application_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_events", "organization_change_proposals", column: ["organization_change_proposal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_proposals", "approvals", column: ["approval_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_proposals", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "organization_change_proposals", "enterprises"
  add_foreign_key "organization_change_proposals", "principals", column: ["proposed_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "outbox_events", "enterprises"
  add_foreign_key "position_assignments", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "position_assignments", "enterprises"
  add_foreign_key "position_assignments", "positions", column: ["position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "positions", "enterprises"
  add_foreign_key "positions", "org_units", column: ["org_unit_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "positions", "roles", column: ["role_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "principals", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "principals", "enterprises"
  add_foreign_key "radar_advisories", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_advisories", "enterprises"
  add_foreign_key "radar_advisories", "radar_advisories", column: ["superseded_by_advisory_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_advisories", "radar_entries", column: ["radar_entry_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_advisories", "radar_scans", column: ["radar_scan_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_advisories", "radar_sources", column: ["radar_source_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_entries", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_entries", "enterprises"
  add_foreign_key "radar_entries", "radar_entries", column: ["superseded_by_entry_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_entries", "radar_scans", column: ["radar_scan_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_entries", "radar_sources", column: ["radar_source_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_scans", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_scans", "enterprises"
  add_foreign_key "radar_scans", "principals", column: ["recorded_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_scans", "schedule_occurrences", column: ["schedule_occurrence_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_sources", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_sources", "enterprises"
  add_foreign_key "radar_sources", "principals", column: ["authorized_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "radar_sources", "principals", column: ["retired_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "registry_imports", "enterprises"
  add_foreign_key "registry_item_versions", "registry_imports", column: ["registry_import_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "registry_item_versions", "registry_items", column: ["registry_item_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "registry_items", "enterprises"
  add_foreign_key "registry_items", "registry_item_versions", column: ["current_version_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "reporting_lines", "enterprises"
  add_foreign_key "reporting_lines", "positions", column: ["manager_position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "reporting_lines", "positions", column: ["position_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "research_experiments", "enterprises"
  add_foreign_key "roles", "enterprises"
  add_foreign_key "schedule_occurrences", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedule_occurrences", "enterprises"
  add_foreign_key "schedule_occurrences", "principals", column: ["claimed_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedule_occurrences", "principals", column: ["requested_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedule_occurrences", "radar_scans", column: ["radar_scan_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedule_occurrences", "schedules", column: ["schedule_id", "company_id"], primary_key: ["id", "company_id"]
  add_foreign_key "schedule_occurrences", "schedules", column: ["schedule_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedule_occurrences", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedules", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "schedules", "enterprises"
  add_foreign_key "schedules", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "standing_approval_policies", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "standing_approval_policies", "enterprises"
  add_foreign_key "standing_approval_policies", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "standing_approval_policies", "principals", column: ["revoked_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "usage_events", "agent_runs", column: ["agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "usage_events", "agents", column: ["agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "usage_events", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "usage_events", "enterprises"
  add_foreign_key "usage_events", "org_units", column: ["org_unit_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "usage_events", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_clarifications", "agent_runs", column: ["asked_by_agent_run_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_clarifications", "enterprises"
  add_foreign_key "work_order_clarifications", "principals", column: ["answered_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_clarifications", "work_order_clarifications", column: ["supersedes_clarification_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_clarifications", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_dependencies", "enterprises"
  add_foreign_key "work_order_dependencies", "principals", column: ["created_by_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_dependencies", "work_orders", column: ["depends_on_work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_dependencies", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_transitions", "enterprises"
  add_foreign_key "work_order_transitions", "principals", column: ["actor_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_order_transitions", "work_orders", column: ["work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_orders", "agents", column: ["responsible_agent_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_orders", "companies", column: ["company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_orders", "companies", column: ["requesting_company_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_orders", "enterprises"
  add_foreign_key "work_orders", "org_units", column: ["responsible_org_unit_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_orders", "principals", column: ["requester_principal_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
  add_foreign_key "work_orders", "work_orders", column: ["parent_work_order_id", "enterprise_id"], primary_key: ["id", "enterprise_id"]
end
