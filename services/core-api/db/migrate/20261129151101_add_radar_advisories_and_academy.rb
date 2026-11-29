# Technology Radar part 2 and AI Academy (ADR-0028): an advisory source kind,
# recorded security advisories, relevance/effort assessments on entries and
# deterministic Academy briefs. Rows are retired, never deleted.
class AddRadarAdvisoriesAndAcademy < ActiveRecord::Migration[8.1]
  def change
    remove_check_constraint :radar_sources, "kind IN ('npm_registry','rubygems_api','github_releases')", name: "radar_sources_kind_check"
    add_check_constraint :radar_sources, "kind IN ('npm_registry','rubygems_api','github_releases','osv_advisories')", name: "radar_sources_kind_check"

    add_column :radar_entries, :locked_versions, :jsonb, null: false, default: []
    add_column :radar_entries, :advisory_check, :jsonb
    add_column :radar_entries, :assessment, :jsonb
    add_column :radar_entries, :relevance_score, :integer
    add_column :radar_entries, :expected_value_score, :integer
    add_column :radar_entries, :upgrade_effort, :string
    add_check_constraint :radar_entries, "relevance_score IS NULL OR relevance_score BETWEEN 0 AND 100", name: "radar_entries_relevance_range"
    add_check_constraint :radar_entries, "expected_value_score IS NULL OR expected_value_score BETWEEN 0 AND 100", name: "radar_entries_expected_value_range"
    add_check_constraint :radar_entries, "upgrade_effort IS NULL OR upgrade_effort IN ('none','low','medium','high','unknown')",
                         name: "radar_entries_upgrade_effort_check"

    add_column :radar_scans, :advisories_recorded, :integer, null: false, default: 0

    create_table :radar_advisories, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :radar_scan_id, null: false
      t.uuid :radar_source_id, null: false
      t.uuid :radar_entry_id
      t.string :repository_key, null: false
      t.string :ecosystem, null: false
      t.string :package_name, null: false
      t.string :version, null: false
      t.string :advisory_id, null: false
      t.jsonb :aliases, null: false, default: []
      t.text :summary
      t.string :severity, null: false
      t.string :severity_basis, null: false
      t.decimal :cvss_score, precision: 3, scale: 1
      t.string :cvss_vector
      t.string :database_severity
      t.jsonb :affected_ranges, null: false, default: []
      t.jsonb :fixed_versions, null: false, default: []
      t.string :range_check, null: false
      t.boolean :affects_version, null: false
      t.datetime :published_at
      t.datetime :modified_at
      t.datetime :withdrawn_at
      t.jsonb :references, null: false, default: []
      t.string :advisory_url, null: false
      t.string :source_url, null: false
      t.string :request_sha256, null: false
      t.datetime :retrieved_at, null: false
      t.string :content_sha256, null: false
      t.datetime :retired_at
      t.string :retired_reason
      t.uuid :superseded_by_advisory_id
      t.timestamps
    end
    add_index :radar_advisories, [ :id, :enterprise_id ], unique: true
    add_index :radar_advisories, [ :enterprise_id, :company_id, :repository_key, :ecosystem, :package_name, :version, :advisory_id ],
              unique: true, where: "retired_at IS NULL", name: "index_radar_advisories_one_current_per_version"
    add_index :radar_advisories, :radar_scan_id
    add_index :radar_advisories, :radar_entry_id
    add_check_constraint :radar_advisories, "ecosystem IN ('npm','rubygems')", name: "radar_advisories_ecosystem_check"
    add_check_constraint :radar_advisories, "severity IN ('critical','high','moderate','low','unknown')", name: "radar_advisories_severity_check"
    add_check_constraint :radar_advisories, "severity_basis IN ('database','cvss_v3','none')", name: "radar_advisories_severity_basis_check"
    add_check_constraint :radar_advisories, "range_check IN ('in_range','listed','not_confirmed','withdrawn')", name: "radar_advisories_range_check"
    add_check_constraint :radar_advisories, "source_url ~ '^https://' AND advisory_url ~ '^https://'", name: "radar_advisories_https_evidence"
    add_check_constraint :radar_advisories, "content_sha256 ~ '^[a-f0-9]{64}$' AND request_sha256 ~ '^[a-f0-9]{64}$'", name: "radar_advisories_digests"
    add_check_constraint :radar_advisories, "(retired_at IS NULL) = (retired_reason IS NULL)", name: "radar_advisories_retirement_complete"
    add_check_constraint :radar_advisories, "retired_reason IS NULL OR retired_reason IN ('superseded','resolved','dependency_removed','stale')",
                         name: "radar_advisories_retired_reason_check"
    add_foreign_key :radar_advisories, :enterprises
    add_foreign_key :radar_advisories, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_advisories, :radar_scans, column: [ :radar_scan_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_advisories, :radar_sources, column: [ :radar_source_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_advisories, :radar_entries, column: [ :radar_entry_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :radar_advisories, :radar_advisories, column: [ :superseded_by_advisory_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :academy_briefs, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.string :topic_key, null: false
      t.string :kind, null: false
      t.integer :version, null: false
      t.string :title, null: false
      t.text :summary, null: false
      t.jsonb :document, null: false
      t.string :digest, null: false
      t.string :inputs_digest, null: false
      t.text :body_markdown, null: false
      t.integer :priority, null: false, default: 0
      t.string :priority_basis, null: false
      t.jsonb :target_role_keys, null: false, default: []
      t.jsonb :target_capability_keys, null: false, default: []
      t.datetime :evidence_observed_at
      t.datetime :generated_at, null: false
      t.uuid :generated_by_principal_id, null: false
      t.datetime :retired_at
      t.string :retired_reason
      t.uuid :superseded_by_brief_id
      t.timestamps
    end
    add_index :academy_briefs, [ :id, :enterprise_id ], unique: true
    add_index :academy_briefs, [ :enterprise_id, :company_id, :topic_key ], unique: true, where: "retired_at IS NULL",
                                                                            name: "index_academy_briefs_one_current_per_topic"
    add_index :academy_briefs, [ :enterprise_id, :company_id, :topic_key, :version ], unique: true, name: "index_academy_briefs_topic_versions"
    add_check_constraint :academy_briefs, "kind IN ('security_advisory','major_upgrade','deprecation','unmaintained','verified_lesson')",
                         name: "academy_briefs_kind_check"
    add_check_constraint :academy_briefs, "document->>'authority' = 'data_only'", name: "academy_briefs_data_only"
    add_check_constraint :academy_briefs, "digest ~ '^[a-f0-9]{64}$' AND inputs_digest ~ '^[a-f0-9]{64}$'", name: "academy_briefs_digests"
    add_check_constraint :academy_briefs, "priority BETWEEN 0 AND 100", name: "academy_briefs_priority_range"
    add_check_constraint :academy_briefs, "(retired_at IS NULL) = (retired_reason IS NULL)", name: "academy_briefs_retirement_complete"
    add_check_constraint :academy_briefs, "retired_reason IS NULL OR retired_reason IN ('superseded','source_retired','stale')",
                         name: "academy_briefs_retired_reason_check"
    add_foreign_key :academy_briefs, :enterprises
    add_foreign_key :academy_briefs, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :academy_briefs, :principals, column: [ :generated_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :academy_briefs, :academy_briefs, column: [ :superseded_by_brief_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
