# Scheduled operations (one-time, cron, event-triggered) with idempotent
# occurrences, and the Technology Radar (authorized sources, scans, entries with
# evidence). ADR-0023.
class CreateScheduledOperationsAndTechnologyRadar < ActiveRecord::Migration[8.1]
  def change
    create_table :schedules, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :created_by_principal_id, null: false
      t.string :name, null: false
      t.text :description
      t.string :status, null: false, default: "active"
      t.string :trigger_kind, null: false
      t.datetime :run_at
      t.string :cron_expression
      t.string :timezone, null: false, default: "UTC"
      t.string :event_type
      t.jsonb :event_filter, null: false, default: {}
      t.datetime :event_cursor_at
      t.string :target_kind, null: false
      t.jsonb :target, null: false, default: {}
      t.string :overlap_policy, null: false, default: "skip"
      t.integer :max_attempts, null: false, default: 3
      t.integer :retry_backoff_seconds, null: false, default: 60
      t.decimal :budget_limit_usd, precision: 12, scale: 2, null: false
      t.string :budget_period, null: false, default: "month"
      t.string :notify_on, array: true, null: false, default: %w[failed skipped]
      t.datetime :next_run_at
      t.datetime :last_occurrence_at
      t.datetime :paused_at
      t.datetime :cancelled_at
      t.text :status_reason
      t.timestamps
    end
    add_index :schedules, [ :id, :enterprise_id ], unique: true
    add_index :schedules, [ :id, :company_id ], unique: true
    add_index :schedules, [ :enterprise_id, :status, :next_run_at ]
    add_index :schedules, [ :enterprise_id, :company_id ]
    add_check_constraint :schedules, "status IN ('active','paused','cancelled','completed')", name: "schedules_status_check"
    add_check_constraint :schedules, "trigger_kind IN ('once','cron','event')", name: "schedules_trigger_kind_check"
    add_check_constraint :schedules, "target_kind IN ('work_order_template','technology_radar_scan')", name: "schedules_target_kind_check"
    add_check_constraint :schedules, "overlap_policy IN ('skip','queue','allow')", name: "schedules_overlap_policy_check"
    add_check_constraint :schedules, "budget_period IN ('day','week','month')", name: "schedules_budget_period_check"
    add_check_constraint :schedules, "max_attempts BETWEEN 1 AND 10", name: "schedules_max_attempts_bounded"
    add_check_constraint :schedules, "retry_backoff_seconds BETWEEN 10 AND 3600", name: "schedules_backoff_bounded"
    add_check_constraint :schedules, "budget_limit_usd >= 0", name: "schedules_budget_non_negative"
    add_check_constraint :schedules, "notify_on <@ ARRAY['succeeded','failed','skipped']::varchar[]", name: "schedules_notify_on_check"
    add_check_constraint :schedules,
                         "(trigger_kind = 'once' AND run_at IS NOT NULL) OR (trigger_kind = 'cron' AND cron_expression IS NOT NULL) " \
                         "OR (trigger_kind = 'event' AND event_type IS NOT NULL)",
                         name: "schedules_trigger_complete"
    add_foreign_key :schedules, :enterprises
    add_foreign_key :schedules, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :schedules, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :radar_sources, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.string :key, null: false
      t.string :name, null: false
      t.string :kind, null: false
      t.string :base_url, null: false
      t.string :status, null: false, default: "active"
      t.text :note
      t.uuid :authorized_by_principal_id, null: false
      t.datetime :authorized_at, null: false
      t.datetime :retired_at
      t.uuid :retired_by_principal_id
      t.timestamps
    end
    add_index :radar_sources, [ :id, :enterprise_id ], unique: true
    add_index :radar_sources, [ :enterprise_id, :company_id, :key ], unique: true
    add_check_constraint :radar_sources, "kind IN ('npm_registry','rubygems_api','github_releases')", name: "radar_sources_kind_check"
    add_check_constraint :radar_sources, "status IN ('active','retired')", name: "radar_sources_status_check"
    add_check_constraint :radar_sources, "base_url ~ '^https://'", name: "radar_sources_https_only"
    add_check_constraint :radar_sources, "(status = 'retired') = (retired_at IS NOT NULL)", name: "radar_sources_retirement_complete"
    add_foreign_key :radar_sources, :enterprises
    add_foreign_key :radar_sources, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_sources, :principals, column: [ :authorized_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_sources, :principals, column: [ :retired_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :schedule_occurrences, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :schedule_id, null: false
      t.string :occurrence_key, null: false
      t.string :trigger, null: false
      t.datetime :scheduled_for, null: false
      t.uuid :trigger_event_id
      t.string :status, null: false, default: "pending"
      t.integer :attempts, null: false, default: 0
      t.datetime :next_attempt_at
      t.uuid :claimed_by_principal_id
      t.datetime :claimed_at
      t.datetime :lease_expires_at
      t.datetime :finished_at
      t.decimal :committed_cost_usd, precision: 12, scale: 2, null: false, default: 0
      t.uuid :work_order_id
      t.uuid :requested_by_principal_id
      t.jsonb :result, null: false, default: {}
      t.text :last_error
      t.text :skip_reason
      t.timestamps
    end
    add_index :schedule_occurrences, [ :id, :enterprise_id ], unique: true
    add_index :schedule_occurrences, [ :schedule_id, :occurrence_key ], unique: true
    add_index :schedule_occurrences, [ :enterprise_id, :status, :next_attempt_at ]
    add_index :schedule_occurrences, [ :schedule_id, :created_at ]
    add_check_constraint :schedule_occurrences, "status IN ('pending','claimed','succeeded','failed','skipped','cancelled')",
                         name: "schedule_occurrences_status_check"
    add_check_constraint :schedule_occurrences, "trigger IN ('schedule','event','manual')", name: "schedule_occurrences_trigger_check"
    add_check_constraint :schedule_occurrences, "attempts >= 0", name: "schedule_occurrences_attempts_non_negative"
    add_check_constraint :schedule_occurrences, "status <> 'claimed' OR (claimed_by_principal_id IS NOT NULL AND lease_expires_at IS NOT NULL)",
                         name: "schedule_occurrences_claim_complete"
    add_check_constraint :schedule_occurrences, "status <> 'pending' OR next_attempt_at IS NOT NULL", name: "schedule_occurrences_pending_has_due_time"
    add_foreign_key :schedule_occurrences, :enterprises
    add_foreign_key :schedule_occurrences, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :schedule_occurrences, :schedules, column: [ :schedule_id, :company_id ], primary_key: [ :id, :company_id ]
    add_foreign_key :schedule_occurrences, :schedules, column: [ :schedule_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :schedule_occurrences, :principals, column: [ :claimed_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :schedule_occurrences, :principals, column: [ :requested_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :schedule_occurrences, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :radar_scans, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.string :repository_key, null: false
      t.uuid :schedule_occurrence_id
      t.uuid :recorded_by_principal_id, null: false
      t.string :status, null: false
      t.datetime :started_at, null: false
      t.datetime :finished_at, null: false
      t.integer :dependencies_found, null: false, default: 0
      t.integer :entries_recorded, null: false, default: 0
      t.integer :errors_count, null: false, default: 0
      t.jsonb :ring_counts, null: false, default: {}
      t.jsonb :report, null: false, default: {}
      t.text :report_markdown, null: false, default: ""
      t.string :document_sha256, null: false
      t.timestamps
    end
    add_index :radar_scans, [ :id, :enterprise_id ], unique: true
    add_index :radar_scans, :schedule_occurrence_id, unique: true, where: "schedule_occurrence_id IS NOT NULL"
    add_index :radar_scans, [ :enterprise_id, :company_id, :created_at ]
    add_check_constraint :radar_scans, "status IN ('completed','partial','failed')", name: "radar_scans_status_check"
    add_check_constraint :radar_scans, "repository_key ~ '^[a-z0-9][a-z0-9._-]{0,62}$'", name: "radar_scans_repository_key_format"
    add_foreign_key :radar_scans, :enterprises
    add_foreign_key :radar_scans, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_scans, :principals, column: [ :recorded_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_scans, :schedule_occurrences, column: [ :schedule_occurrence_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    add_column :schedule_occurrences, :radar_scan_id, :uuid
    add_foreign_key :schedule_occurrences, :radar_scans, column: [ :radar_scan_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :radar_entries, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :radar_scan_id, null: false
      t.uuid :radar_source_id, null: false
      t.string :repository_key, null: false
      t.string :ecosystem, null: false
      t.string :package_name, null: false
      t.string :current_version, null: false
      t.string :latest_version, null: false
      t.datetime :current_released_at
      t.datetime :latest_released_at
      t.string :version_gap, null: false
      t.string :ring, null: false
      t.text :rationale, null: false
      t.text :deprecated_message
      t.jsonb :used_in, null: false, default: []
      t.string :source_url, null: false
      t.datetime :retrieved_at, null: false
      t.string :content_sha256, null: false
      t.jsonb :evidence, null: false, default: {}
      t.datetime :retired_at
      t.string :retired_reason
      t.uuid :superseded_by_entry_id
      t.timestamps
    end
    add_index :radar_entries, [ :id, :enterprise_id ], unique: true
    add_index :radar_entries, [ :enterprise_id, :company_id, :repository_key, :ecosystem, :package_name ], unique: true,
                                                                                                        where: "retired_at IS NULL",
                                                                                                        name: "index_radar_entries_one_current_per_dependency"
    add_index :radar_entries, [ :radar_scan_id ]
    add_check_constraint :radar_entries, "ecosystem IN ('npm','rubygems','github')", name: "radar_entries_ecosystem_check"
    add_check_constraint :radar_entries, "ring IN ('adopt','trial','assess','hold')", name: "radar_entries_ring_check"
    add_check_constraint :radar_entries, "version_gap IN ('none','patch','minor','major','ahead','unknown')", name: "radar_entries_gap_check"
    add_check_constraint :radar_entries, "source_url ~ '^https://'", name: "radar_entries_https_evidence"
    add_check_constraint :radar_entries, "content_sha256 ~ '^[a-f0-9]{64}$'", name: "radar_entries_content_digest"
    add_check_constraint :radar_entries, "(retired_at IS NULL) = (retired_reason IS NULL)", name: "radar_entries_retirement_complete"
    add_check_constraint :radar_entries, "retired_reason IS NULL OR retired_reason IN ('superseded','dependency_removed','stale')",
                         name: "radar_entries_retired_reason_check"
    add_foreign_key :radar_entries, :enterprises
    add_foreign_key :radar_entries, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_entries, :radar_scans, column: [ :radar_scan_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_entries, :radar_sources, column: [ :radar_source_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_entries, :radar_entries, column: [ :superseded_by_entry_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
