# Evidence-backed agent capability profiles and capability transfer (ADR-0029).
# Agent skills carry a status; everything that justifies a status (evidence,
# assessments and their cases, skill events, profile versions, packages) is
# append-only history. Transfers keep a status and their quarantine/rollback
# record. Every table is tenant-owned with composite foreign keys.
class CreateAgentCapabilities < ActiveRecord::Migration[8.1]
  SKILL_STATUSES = "'candidate', 'assessed', 'verified', 'operational', 'suspended', 'revoked'".freeze
  DIGEST = "'^sha256:[0-9a-f]{64}$'".freeze

  def change
    # Target of the composite foreign key from agent_skills (practice origin).
    add_index :academy_practice_assignments, [ :id, :enterprise_id ], unique: true

    create_table :agent_skills, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :agent_id, null: false
      t.uuid :company_id, null: false
      t.string :skill_key, null: false, limit: 200
      t.string :skill_source, null: false
      t.uuid :registry_item_version_id
      t.uuid :capability_id
      t.string :status, null: false, default: "candidate"
      t.string :origin, null: false
      t.uuid :practice_assignment_id
      t.uuid :opened_by_principal_id, null: false
      t.text :status_reason
      t.uuid :verified_by_principal_id
      t.datetime :verified_at
      t.timestamps
      t.index [ :id, :enterprise_id ], unique: true
      t.index [ :enterprise_id, :agent_id, :skill_key ], unique: true, where: "status <> 'revoked'", name: "index_agent_skills_one_live_skill_per_key"
      t.index [ :agent_id, :status ]
      t.index [ :company_id, :status ]
      t.check_constraint "status IN (#{SKILL_STATUSES})", name: "agent_skills_status_check"
      t.check_constraint "origin IN ('practice', 'transfer', 'inherited')", name: "agent_skills_origin_check"
      t.check_constraint "skill_source IN ('registry_skill', 'capability')", name: "agent_skills_source_check"
      t.check_constraint "(skill_source = 'registry_skill') = (registry_item_version_id IS NOT NULL) AND (skill_source = 'capability') = (capability_id IS NOT NULL)",
                         name: "agent_skills_source_reference"
      t.check_constraint "(origin = 'practice') = (practice_assignment_id IS NOT NULL)", name: "agent_skills_practice_reference"
      t.check_constraint "(verified_at IS NULL) = (verified_by_principal_id IS NULL)", name: "agent_skills_verification_pair"
    end
    add_foreign_key :agent_skills, :enterprises
    add_foreign_key :agent_skills, :agents, column: [ :agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skills, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skills, :registry_item_versions, column: [ :registry_item_version_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skills, :capabilities, column: [ :capability_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skills, :academy_practice_assignments, column: [ :practice_assignment_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skills, :principals, column: [ :opened_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skills, :principals, column: [ :verified_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :agent_skill_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :agent_skill_id, null: false
      t.string :event_type, null: false
      t.string :from_status
      t.string :to_status
      t.string :actor_type, null: false
      t.uuid :actor_principal_id
      t.text :reason
      t.jsonb :data, null: false, default: {}
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
      t.index [ :agent_skill_id, :occurred_at ]
      t.check_constraint "event_type IN ('opened', 'evidence_recorded', 'assessed', 'transitioned', 'transfer_imported', 'transfer_decided', 'transfer_quarantined', 'transfer_rolled_back')",
                         name: "agent_skill_events_type_check"
      t.check_constraint "actor_type IN ('human', 'ai', 'service', 'system')", name: "agent_skill_events_actor_type_check"
      t.check_constraint "from_status IS NULL OR from_status IN (#{SKILL_STATUSES})", name: "agent_skill_events_from_status_check"
      t.check_constraint "to_status IS NULL OR to_status IN (#{SKILL_STATUSES})", name: "agent_skill_events_to_status_check"
    end
    add_foreign_key :agent_skill_events, :enterprises
    add_foreign_key :agent_skill_events, :agent_skills, column: [ :agent_skill_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_skill_events, :principals, column: [ :actor_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :capability_evidence, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :agent_skill_id, null: false
      t.string :kind, null: false
      t.string :purpose, null: false
      t.uuid :work_order_id
      t.uuid :agent_run_id
      t.uuid :episode_id
      t.uuid :lesson_version_id
      t.string :data_origin, null: false, default: "production"
      t.integer :regression_count, null: false, default: 0
      t.jsonb :facts, null: false
      t.string :digest, null: false
      t.uuid :recorded_by_principal_id
      t.datetime :recorded_at, null: false
      t.datetime :created_at, null: false
      t.index [ :id, :enterprise_id ], unique: true
      t.index [ :agent_skill_id, :digest ], unique: true
      t.index [ :agent_skill_id, :kind ]
      t.index :work_order_id
      t.index :agent_run_id
      t.check_constraint "kind IN ('practice_work_order', 'agent_run', 'episode', 'lesson_version', 'outcome', 'regression')", name: "capability_evidence_kind_check"
      t.check_constraint "purpose IN ('practice', 'operational', 'knowledge')", name: "capability_evidence_purpose_check"
      # Only production records count; synthetic_fixture and research data are never stored as capability evidence.
      t.check_constraint "data_origin = 'production'", name: "capability_evidence_production_only"
      t.check_constraint "regression_count >= 0 AND (kind = 'regression') = (regression_count > 0)", name: "capability_evidence_regressions"
      t.check_constraint "digest ~ #{DIGEST}", name: "capability_evidence_digest_format"
    end
    add_foreign_key :capability_evidence, :enterprises
    add_foreign_key :capability_evidence, :agent_skills, column: [ :agent_skill_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_evidence, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_evidence, :agent_runs, column: [ :agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_evidence, :experience_episodes, column: [ :episode_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_evidence, :experience_lesson_versions, column: [ :lesson_version_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_evidence, :principals, column: [ :recorded_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :capability_packages, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :package_id, null: false
      t.string :digest, null: false
      t.string :origin, null: false
      t.string :scope, null: false
      t.string :skill_key, null: false, limit: 200
      t.uuid :source_agent_skill_id
      t.jsonb :document, null: false
      t.uuid :created_by_principal_id, null: false
      t.datetime :created_at, null: false
      t.index [ :id, :enterprise_id ], unique: true
      t.index [ :enterprise_id, :digest ], unique: true
      t.index :source_agent_skill_id
      t.check_constraint "origin IN ('exported', 'imported')", name: "capability_packages_origin_check"
      t.check_constraint "(origin = 'exported') = (source_agent_skill_id IS NOT NULL)", name: "capability_packages_source_reference"
      t.check_constraint "scope IN ('agent', 'department', 'company', 'enterprise', 'portable')", name: "capability_packages_scope_check"
      t.check_constraint "digest ~ #{DIGEST}", name: "capability_packages_digest_format"
    end
    add_foreign_key :capability_packages, :enterprises
    add_foreign_key :capability_packages, :agent_skills, column: [ :source_agent_skill_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_packages, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :capability_transfers, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :capability_package_id, null: false
      t.string :package_digest, null: false
      t.uuid :recipient_agent_id, null: false
      t.uuid :recipient_company_id, null: false
      t.uuid :recipient_skill_id, null: false
      t.string :source_kind, null: false
      t.uuid :source_company_id
      t.string :scope, null: false
      t.string :status, null: false, default: "pending_assessment"
      t.jsonb :compatibility, null: false
      t.boolean :negative_transfer, null: false, default: false
      t.jsonb :cost, null: false
      t.uuid :imported_by_principal_id, null: false
      t.datetime :decided_at
      t.datetime :regressed_at
      t.datetime :quarantined_at
      t.uuid :quarantined_by_principal_id
      t.text :quarantine_reason
      t.datetime :rolled_back_at
      t.uuid :rolled_back_by_principal_id
      t.timestamps
      t.index [ :id, :enterprise_id ], unique: true
      t.index :recipient_skill_id, unique: true
      t.index [ :enterprise_id, :recipient_company_id, :package_digest ], name: "index_capability_transfers_on_package_context"
      t.index :recipient_agent_id
      t.check_constraint "status IN ('pending_assessment', 'recognized', 'rejected', 'rolled_back')", name: "capability_transfers_status_check"
      t.check_constraint "source_kind IN ('same_enterprise', 'external')", name: "capability_transfers_source_kind_check"
      t.check_constraint "(source_kind = 'same_enterprise') = (source_company_id IS NOT NULL)", name: "capability_transfers_source_company"
      t.check_constraint "scope IN ('department', 'company', 'enterprise', 'portable')", name: "capability_transfers_scope_check"
      t.check_constraint "package_digest ~ #{DIGEST}", name: "capability_transfers_package_digest_format"
      t.check_constraint "(status = 'pending_assessment') = (decided_at IS NULL) OR status = 'rolled_back'", name: "capability_transfers_decision_state"
      t.check_constraint "negative_transfer = false OR status IN ('rejected', 'rolled_back')", name: "capability_transfers_negative_transfer_state"
      t.check_constraint "(quarantined_at IS NULL) = (quarantined_by_principal_id IS NULL) AND (quarantined_at IS NULL) = (quarantine_reason IS NULL)",
                         name: "capability_transfers_quarantine_record"
      t.check_constraint "(status = 'rolled_back') = (rolled_back_at IS NOT NULL) AND (rolled_back_at IS NULL) = (rolled_back_by_principal_id IS NULL)",
                         name: "capability_transfers_rollback_record"
    end
    add_foreign_key :capability_transfers, :enterprises
    add_foreign_key :capability_transfers, :capability_packages, column: [ :capability_package_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :agents, column: [ :recipient_agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :companies, column: [ :recipient_company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :companies, column: [ :source_company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :agent_skills, column: [ :recipient_skill_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :principals, column: [ :imported_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :principals, column: [ :quarantined_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_transfers, :principals, column: [ :rolled_back_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :capability_assessments, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :agent_skill_id, null: false
      t.uuid :capability_transfer_id
      t.uuid :assessor_principal_id, null: false
      t.boolean :passed, null: false
      t.integer :case_count, null: false
      t.integer :passed_case_count, null: false
      t.integer :regression_count, null: false
      t.jsonb :outcome_problems, null: false, default: []
      t.jsonb :environment_fingerprints, null: false, default: []
      t.jsonb :cost, null: false
      t.string :digest, null: false
      t.datetime :assessed_at, null: false
      t.datetime :created_at, null: false
      t.index [ :id, :enterprise_id ], unique: true
      t.index [ :agent_skill_id, :assessed_at ]
      t.index :capability_transfer_id
      t.check_constraint "case_count >= 1 AND passed_case_count BETWEEN 0 AND case_count AND regression_count >= 0", name: "capability_assessments_counts"
      # The verification gate, restated in the database: at least 4 of 5 cases pass and nothing regressed.
      t.check_constraint "NOT passed OR (passed_case_count * 5 >= case_count * 4 AND regression_count = 0)", name: "capability_assessments_pass_rule"
      t.check_constraint "digest ~ #{DIGEST}", name: "capability_assessments_digest_format"
    end
    add_foreign_key :capability_assessments, :enterprises
    add_foreign_key :capability_assessments, :agent_skills, column: [ :agent_skill_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_assessments, :capability_transfers, column: [ :capability_transfer_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_assessments, :principals, column: [ :assessor_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :capability_assessment_cases, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :assessment_id, null: false
      t.uuid :work_order_id, null: false
      t.string :result, null: false
      t.jsonb :failure_codes, null: false, default: []
      t.integer :regression_count, null: false
      t.jsonb :agent_run_ids, null: false, default: []
      t.jsonb :episode_ids, null: false, default: []
      t.datetime :created_at, null: false
      t.index [ :assessment_id, :work_order_id ], unique: true
      t.index :work_order_id
      t.check_constraint "result IN ('pass', 'fail')", name: "capability_assessment_cases_result_check"
      t.check_constraint "regression_count >= 0 AND (result = 'fail' OR regression_count = 0)", name: "capability_assessment_cases_regressions"
    end
    add_foreign_key :capability_assessment_cases, :enterprises
    add_foreign_key :capability_assessment_cases, :capability_assessments, column: [ :assessment_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :capability_assessment_cases, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :agent_capability_profile_versions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :agent_id, null: false
      t.integer :version, null: false
      t.string :reason, null: false, limit: 200
      t.jsonb :snapshot, null: false
      t.string :digest, null: false
      t.uuid :created_by_principal_id
      t.datetime :created_at, null: false
      t.index [ :agent_id, :version ], unique: true
      t.check_constraint "version >= 1", name: "agent_capability_profile_versions_version_positive"
      t.check_constraint "digest ~ #{DIGEST}", name: "agent_capability_profile_versions_digest_format"
    end
    add_foreign_key :agent_capability_profile_versions, :enterprises
    add_foreign_key :agent_capability_profile_versions, :agents, column: [ :agent_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_capability_profile_versions, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
