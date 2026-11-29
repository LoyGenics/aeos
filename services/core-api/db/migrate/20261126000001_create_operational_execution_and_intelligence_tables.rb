# Milestones 3–11 Control Plane tables: work management, approvals, execution
# backends & runs, sealed pre-action impact predictions, agent interactions,
# FinOps usage events, experience episodes & lessons, organizational evolution
# proposals, and locked research experiments.
#
# Every tenant-owned table enforces enterprise isolation via composite foreign
# keys referencing (id, enterprise_id) and database-level CHECK constraints.
class CreateOperationalExecutionAndIntelligenceTables < ActiveRecord::Migration[8.1]
  WORK_ORDER_STATES = %w[
    draft clarifying ready approved queued running review rework_required
    accepted delivered blocked failed rejected cancelled
  ].freeze

  RISK_LEVELS = %w[low medium high critical].freeze

  def change
    wo_states_sql = WORK_ORDER_STATES.map { "'#{_1}'" }.join(",")
    risk_levels_sql = RISK_LEVELS.map { "'#{_1}'" }.join(",")

    create_table :work_orders, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :parent_work_order_id
      t.uuid :company_id, null: false
      t.uuid :requesting_company_id
      t.string :key, null: false
      t.string :title, null: false
      t.text :description
      t.string :state, null: false, default: "draft"
      t.uuid :requester_principal_id, null: false
      t.uuid :responsible_org_unit_id
      t.uuid :responsible_agent_id
      t.jsonb :required_capabilities, null: false, default: []
      t.jsonb :requirements, null: false, default: []
      t.jsonb :acceptance_criteria, null: false, default: []
      t.jsonb :deliverables, null: false, default: []
      t.jsonb :dependencies, null: false, default: []
      t.jsonb :budget, null: false, default: {}
      t.jsonb :risk, null: false, default: {}
      t.jsonb :approval_policy, null: false, default: {}
      t.integer :retries_used, null: false, default: 0
      t.integer :rework_cycles_used, null: false, default: 0
      t.integer :delegation_depth, null: false, default: 0
      t.datetime :deadline_at
      t.string :idempotency_key
      t.timestamps
    end
    add_index :work_orders, [ :id, :enterprise_id ], unique: true
    add_index :work_orders, [ :enterprise_id, :key ], unique: true
    add_index :work_orders, [ :enterprise_id, :state ]
    add_index :work_orders, [ :company_id, :state ]
    add_index :work_orders, [ :enterprise_id, :idempotency_key ], unique: true, where: "idempotency_key IS NOT NULL", name: "index_work_orders_on_enterprise_idempotency_key"
    add_check_constraint :work_orders, "state IN (#{wo_states_sql})", name: "work_orders_state_check"
    add_check_constraint :work_orders, "retries_used >= 0 AND rework_cycles_used >= 0 AND delegation_depth >= 0", name: "work_orders_non_negative_counters"
    add_check_constraint :work_orders, "parent_work_order_id IS NULL OR parent_work_order_id <> id", name: "work_orders_not_own_parent"
    add_foreign_key :work_orders, :enterprises
    add_foreign_key :work_orders, :work_orders, column: [ :parent_work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_orders, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_orders, :companies, column: [ :requesting_company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_orders, :principals, column: [ :requester_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_orders, :org_units, column: [ :responsible_org_unit_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_orders, :agents, column: [ :responsible_agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :work_order_transitions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :work_order_id, null: false
      t.string :from_state, null: false
      t.string :to_state, null: false
      t.string :event, null: false
      t.text :reason
      t.uuid :actor_principal_id
      t.string :actor_display, null: false
      t.string :correlation_id
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
    end
    add_index :work_order_transitions, [ :work_order_id, :occurred_at ]
    add_index :work_order_transitions, [ :enterprise_id, :occurred_at ]
    add_check_constraint :work_order_transitions, "from_state IN (#{wo_states_sql})", name: "work_order_transitions_from_state_check"
    add_check_constraint :work_order_transitions, "to_state IN (#{wo_states_sql})", name: "work_order_transitions_to_state_check"
    add_foreign_key :work_order_transitions, :enterprises
    add_foreign_key :work_order_transitions, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_order_transitions, :principals, column: [ :actor_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :approvals, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id
      t.uuid :work_order_id
      t.string :subject_type, null: false
      t.uuid :subject_id, null: false
      t.string :kind, null: false
      t.string :status, null: false, default: "pending"
      t.boolean :independent_review_required, null: false, default: true
      t.uuid :requested_by_principal_id
      t.uuid :author_principal_id
      t.uuid :resolved_by_principal_id
      t.text :resolution_note
      t.datetime :requested_at, null: false
      t.datetime :resolved_at
      t.timestamps
    end
    add_index :approvals, [ :id, :enterprise_id ], unique: true
    add_index :approvals, [ :enterprise_id, :status ]
    add_index :approvals, [ :work_order_id, :status ]
    add_index :approvals, [ :subject_type, :subject_id ]
    add_check_constraint :approvals, "status IN ('pending','approved','rejected')", name: "approvals_status_check"
    add_check_constraint :approvals,
      "NOT (independent_review_required AND resolved_by_principal_id IS NOT NULL AND author_principal_id IS NOT NULL AND resolved_by_principal_id = author_principal_id)",
      name: "approvals_independent_review_no_self_approval"
    add_foreign_key :approvals, :enterprises
    add_foreign_key :approvals, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :approvals, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :approvals, :principals, column: [ :requested_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :approvals, :principals, column: [ :author_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :approvals, :principals, column: [ :resolved_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :execution_backends, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.string :key, null: false
      t.string :contract, null: false
      t.string :provider, null: false
      t.string :integration, null: false
      t.string :availability_status, null: false
      t.string :unattended_use, null: false
      t.string :credential_boundary, null: false
      t.jsonb :descriptor, null: false, default: {}
      t.timestamps
    end
    add_index :execution_backends, [ :id, :enterprise_id ], unique: true
    add_index :execution_backends, [ :enterprise_id, :key ], unique: true
    add_check_constraint :execution_backends, "contract IN ('model_execution','agent_session')", name: "execution_backends_contract_check"
    add_check_constraint :execution_backends, "availability_status IN ('available','unavailable','unverified')", name: "execution_backends_availability_check"
    add_check_constraint :execution_backends, "unattended_use IN ('permitted','not_permitted','unverified')", name: "execution_backends_unattended_use_check"
    add_foreign_key :execution_backends, :enterprises

    create_table :agent_runs, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :work_order_id, null: false
      t.uuid :agent_id, null: false
      t.uuid :execution_backend_id, null: false
      t.string :status, null: false, default: "queued"
      t.string :governing_risk, null: false
      t.string :standards_lock_digest, null: false
      t.string :context_packet_digest
      t.jsonb :context_packet, null: false, default: {}
      t.jsonb :request_payload, null: false, default: {}
      t.jsonb :result_payload, null: false, default: {}
      t.jsonb :execution_metadata, null: false, default: {}
      t.string :execution_metadata_digest
      t.datetime :first_mutation_at
      t.datetime :started_at
      t.datetime :ended_at
      t.datetime :heartbeat_at
      t.uuid :last_evidence_event_id
      t.timestamps
    end
    add_index :agent_runs, [ :id, :enterprise_id ], unique: true
    add_index :agent_runs, [ :enterprise_id, :status ]
    add_index :agent_runs, [ :agent_id, :status ]
    add_index :agent_runs, [ :work_order_id, :created_at ]
    add_check_constraint :agent_runs, "status IN ('queued','running','completed','failed','cancelled','timed_out','blocked')", name: "agent_runs_status_check"
    add_check_constraint :agent_runs, "governing_risk IN (#{risk_levels_sql})", name: "agent_runs_governing_risk_check"
    add_check_constraint :agent_runs, "standards_lock_digest ~ '^sha256:[0-9a-f]{64}$'", name: "agent_runs_standards_lock_digest_format"
    add_check_constraint :agent_runs, "context_packet_digest IS NULL OR context_packet_digest ~ '^sha256:[0-9a-f]{64}$'", name: "agent_runs_context_packet_digest_format"
    add_check_constraint :agent_runs, "execution_metadata_digest IS NULL OR execution_metadata_digest ~ '^sha256:[0-9a-f]{64}$'", name: "agent_runs_execution_metadata_digest_format"
    add_foreign_key :agent_runs, :enterprises
    add_foreign_key :agent_runs, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_runs, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_runs, :agents, column: [ :agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_runs, :execution_backends, column: [ :execution_backend_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :impact_predictions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id
      t.uuid :work_order_id
      t.uuid :agent_run_id, null: false
      t.uuid :prediction_id, null: false
      t.string :risk_level, null: false
      t.string :depth, null: false
      t.string :digest, null: false
      t.uuid :supersedes_prediction_id
      t.datetime :recorded_at, null: false
      t.datetime :received_at, null: false
      t.jsonb :payload, null: false
      t.datetime :created_at, null: false
    end
    add_index :impact_predictions, [ :enterprise_id, :prediction_id ], unique: true
    add_index :impact_predictions, [ :agent_run_id, :received_at ]
    add_check_constraint :impact_predictions, "risk_level IN (#{risk_levels_sql})", name: "impact_predictions_risk_level_check"
    add_check_constraint :impact_predictions, "depth IN ('light','standard','deep')", name: "impact_predictions_depth_check"
    add_check_constraint :impact_predictions, "digest ~ '^sha256:[0-9a-f]{64}$'", name: "impact_predictions_digest_format"
    add_foreign_key :impact_predictions, :enterprises
    add_foreign_key :impact_predictions, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :impact_predictions, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :impact_predictions, :agent_runs, column: [ :agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :agent_interactions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :work_order_id, null: false
      t.uuid :source_agent_id, null: false
      t.uuid :target_agent_id, null: false
      t.string :kind, null: false
      t.uuid :started_event_id, null: false
      t.datetime :started_at, null: false
      t.datetime :ended_at
      t.timestamps
    end
    add_index :agent_interactions, [ :enterprise_id, :work_order_id ]
    add_index :agent_interactions, [ :enterprise_id, :ended_at ]
    add_check_constraint :agent_interactions, "kind IN ('handoff','review','consultation','escalation')", name: "agent_interactions_kind_check"
    add_check_constraint :agent_interactions, "source_agent_id <> target_agent_id", name: "agent_interactions_distinct_agents"
    add_foreign_key :agent_interactions, :enterprises
    add_foreign_key :agent_interactions, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_interactions, :agents, column: [ :source_agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_interactions, :agents, column: [ :target_agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :usage_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :org_unit_id
      t.uuid :agent_id
      t.uuid :work_order_id
      t.uuid :agent_run_id
      t.string :kind, null: false
      t.decimal :amount, precision: 18, scale: 6
      t.string :unit, null: false
      t.string :measurement, null: false
      t.string :source, null: false
      t.string :phase, null: false
      t.string :rate_card_ref
      t.string :currency
      t.boolean :internal_chargeback, null: false, default: false
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
    end
    add_index :usage_events, [ :enterprise_id, :company_id, :occurred_at ], name: "index_usage_events_on_tenant_company_occurred_at"
    add_index :usage_events, :agent_run_id
    add_index :usage_events, :work_order_id
    add_check_constraint :usage_events, "measurement IN ('actual','estimated','allocated_subscription','unknown')", name: "usage_events_measurement_check"
    add_check_constraint :usage_events, "(measurement <> 'unknown') OR (amount IS NULL)", name: "usage_events_unknown_amount_null"
    add_foreign_key :usage_events, :enterprises
    add_foreign_key :usage_events, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :usage_events, :org_units, column: [ :org_unit_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :usage_events, :agents, column: [ :agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :usage_events, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :usage_events, :agent_runs, column: [ :agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_episodes, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id
      t.uuid :work_order_id
      t.uuid :episode_id, null: false
      t.integer :version, null: false, default: 1
      t.string :data_origin, null: false
      t.string :governing_risk, null: false
      t.string :outcome_status, null: false
      t.string :visibility, null: false
      t.string :classification, null: false
      t.string :digest, null: false
      t.datetime :recorded_at, null: false
      t.jsonb :payload, null: false
      t.datetime :created_at, null: false
    end
    add_index :experience_episodes, [ :id, :enterprise_id ], unique: true
    add_index :experience_episodes, [ :enterprise_id, :episode_id, :version ], unique: true, name: "index_experience_episodes_unique_version"
    add_index :experience_episodes, [ :enterprise_id, :recorded_at ]
    add_check_constraint :experience_episodes, "data_origin IN ('production','research')", name: "experience_episodes_data_origin_check"
    add_check_constraint :experience_episodes, "governing_risk IN (#{risk_levels_sql})", name: "experience_episodes_governing_risk_check"
    add_check_constraint :experience_episodes, "outcome_status IN ('accepted','rejected','abandoned','partially_resolved')", name: "experience_episodes_outcome_status_check"
    add_check_constraint :experience_episodes, "digest ~ '^sha256:[0-9a-f]{64}$'", name: "experience_episodes_digest_format"
    add_foreign_key :experience_episodes, :enterprises
    add_foreign_key :experience_episodes, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_episodes, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lessons, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id
      t.uuid :source_episode_id
      t.string :key, null: false
      t.integer :version, null: false, default: 1
      t.string :distillation_level, null: false
      t.string :status, null: false, default: "candidate"
      t.string :evidence_level, null: false
      t.string :title, null: false
      t.text :mechanism, null: false
      t.jsonb :applicability, null: false, default: {}
      t.jsonb :limitations, null: false, default: []
      t.jsonb :evaluation_evidence, null: false, default: {}
      t.string :promoted_registry_item_key
      t.timestamps
    end
    add_index :experience_lessons, [ :enterprise_id, :key, :version ], unique: true
    add_index :experience_lessons, [ :enterprise_id, :status ]
    add_check_constraint :experience_lessons, "distillation_level IN ('L1','L2','L3')", name: "experience_lessons_distillation_level_check"
    add_check_constraint :experience_lessons, "status IN ('candidate','evaluated','verified','promoted','monitored','deprecated','retired')", name: "experience_lessons_status_check"
    add_check_constraint :experience_lessons, "evidence_level IN ('hypothesis','supported')", name: "experience_lessons_evidence_level_check"
    add_foreign_key :experience_lessons, :enterprises
    add_foreign_key :experience_lessons, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lessons, :experience_episodes, column: [ :source_episode_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :organization_change_proposals, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id
      t.string :key, null: false
      t.integer :version, null: false, default: 1
      t.string :proposal_type, null: false
      t.string :state, null: false, default: "proposed"
      t.string :title, null: false
      t.text :capability_gap, null: false
      t.boolean :human_authorization_required, null: false, default: true
      t.jsonb :payload, null: false, default: {}
      t.uuid :approval_id
      t.uuid :proposed_by_principal_id
      t.timestamps
    end
    add_index :organization_change_proposals, [ :id, :enterprise_id ], unique: true
    add_index :organization_change_proposals, [ :enterprise_id, :key ], unique: true
    add_index :organization_change_proposals, [ :enterprise_id, :state ]
    add_check_constraint :organization_change_proposals, "state IN ('proposed','review','pilot','active','reassessment','merged','retired')", name: "organization_change_proposals_state_check"
    add_check_constraint :organization_change_proposals, "proposal_type <> 'subsidiary_create' OR human_authorization_required = true", name: "organization_change_proposals_subsidiary_human_auth"
    add_foreign_key :organization_change_proposals, :enterprises
    add_foreign_key :organization_change_proposals, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :organization_change_proposals, :approvals, column: [ :approval_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :organization_change_proposals, :principals, column: [ :proposed_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :organization_change_events, :organization_change_proposals, column: [ :organization_change_proposal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :research_experiments, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.string :experiment_id, null: false
      t.integer :version, null: false, default: 1
      t.string :track, null: false
      t.string :evaluation_mode, null: false
      t.string :status, null: false, default: "draft"
      t.string :manifest_digest, null: false
      t.datetime :locked_at
      t.jsonb :manifest, null: false, default: {}
      t.jsonb :results, null: false, default: {}
      t.timestamps
    end
    add_index :research_experiments, [ :enterprise_id, :experiment_id, :version ], unique: true, name: "index_research_experiments_unique_version"
    add_index :research_experiments, [ :enterprise_id, :status ]
    add_check_constraint :research_experiments, "track IN ('model_capability','adaptive_agent','organizational')", name: "research_experiments_track_check"
    add_check_constraint :research_experiments, "evaluation_mode IN ('end_to_end_evolution','controlled_experience')", name: "research_experiments_evaluation_mode_check"
    add_check_constraint :research_experiments, "status IN ('draft','locked','running','completed','archived')", name: "research_experiments_status_check"
    add_check_constraint :research_experiments, "manifest_digest ~ '^sha256:[0-9a-f]{64}$'", name: "research_experiments_manifest_digest_format"
    add_foreign_key :research_experiments, :enterprises
  end
end
