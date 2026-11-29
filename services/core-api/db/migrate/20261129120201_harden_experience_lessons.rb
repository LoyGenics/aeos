# Evidence-gated lesson lifecycle (ADR-0020): lessons become versioned
# documents with a canonical digest, held-out evaluations reference recorded
# episodes and runs, L2/L3 promotions reference released registry versions, and
# every change is an append-only lesson event. Nothing is ever deleted.
class HardenExperienceLessons < ActiveRecord::Migration[8.1]
  LEGACY_REASON = "created before evidence-gated lessons (ADR-0020); its verification relied on claimed metadata".freeze

  def change
    add_column :experience_lessons, :digest, :string
    add_column :experience_lessons, :data_origin, :string, null: false, default: "production"
    add_column :experience_lessons, :author_principal_id, :uuid
    add_column :experience_lessons, :recommendation, :jsonb
    add_column :experience_lessons, :registry_item_version_id, :uuid
    add_column :experience_lessons, :verified_by_principal_id, :uuid
    add_column :experience_lessons, :verified_at, :datetime
    add_index :experience_lessons, [ :id, :enterprise_id ], unique: true
    add_foreign_key :experience_lessons, :principals, column: [ :author_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lessons, :principals, column: [ :verified_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lessons, :registry_item_versions, column: [ :registry_item_version_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    remove_check_constraint :experience_lessons, "distillation_level::text = ANY (ARRAY['L1'::character varying, 'L2'::character varying, 'L3'::character varying]::text[])", name: "experience_lessons_distillation_level_check"
    add_check_constraint :experience_lessons, "distillation_level IN ('L0', 'L1', 'L2', 'L3')", name: "experience_lessons_distillation_level_check"
    remove_check_constraint :experience_lessons, "status::text = ANY (ARRAY['candidate'::character varying, 'evaluated'::character varying, 'verified'::character varying, 'promoted'::character varying, 'monitored'::character varying, 'deprecated'::character varying, 'retired'::character varying]::text[])", name: "experience_lessons_status_check"
    add_check_constraint :experience_lessons, "status IN ('candidate', 'evaluated', 'verified', 'promoted', 'monitored', 'deprecated', 'retired', 'rejected')", name: "experience_lessons_status_check"
    add_check_constraint :experience_lessons, "data_origin IN ('production', 'research')", name: "experience_lessons_data_origin_check"

    create_table :experience_lesson_versions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :lesson_id, null: false
      t.integer :version, null: false
      t.string :distillation_level, null: false
      t.string :change_kind, null: false
      t.integer :rolled_back_to_version
      t.uuid :registry_item_version_id
      t.uuid :created_by_principal_id
      t.string :digest, null: false
      t.jsonb :document, null: false
      t.datetime :created_at, null: false
      t.index [ :lesson_id, :version ], unique: true
      t.index [ :id, :enterprise_id ], unique: true
      t.check_constraint "version >= 1", name: "experience_lesson_versions_version_positive"
      t.check_constraint "digest ~ '^sha256:[0-9a-f]{64}$'", name: "experience_lesson_versions_digest_format"
      t.check_constraint "distillation_level IN ('L0', 'L1', 'L2', 'L3')", name: "experience_lesson_versions_level_check"
      t.check_constraint "change_kind IN ('created', 'revised', 'promoted', 'rolled_back')", name: "experience_lesson_versions_change_kind_check"
    end
    add_foreign_key :experience_lesson_versions, :enterprises
    add_foreign_key :experience_lesson_versions, :experience_lessons, column: [ :lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_versions, :registry_item_versions, column: [ :registry_item_version_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_versions, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lesson_sources, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :lesson_id, null: false
      t.uuid :episode_id, null: false
      t.datetime :created_at, null: false
      t.index [ :lesson_id, :episode_id ], unique: true
      t.index :episode_id
    end
    add_foreign_key :experience_lesson_sources, :enterprises
    add_foreign_key :experience_lesson_sources, :experience_lessons, column: [ :lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_sources, :experience_episodes, column: [ :episode_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lesson_evaluations, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :lesson_id, null: false
      t.integer :lesson_version, null: false
      t.string :lesson_digest, null: false
      t.uuid :evaluator_principal_id, null: false
      t.string :data_origin, null: false
      t.boolean :passed, null: false
      t.integer :case_count, null: false
      t.integer :passed_case_count, null: false
      t.integer :regression_count, null: false
      t.integer :applied_case_count, null: false
      t.jsonb :outcome_problems, null: false, default: []
      t.jsonb :learning_cost, null: false, default: []
      t.string :digest, null: false
      t.datetime :evaluated_at, null: false
      t.datetime :created_at, null: false
      t.index [ :lesson_id, :evaluated_at ]
      t.index [ :id, :enterprise_id ], unique: true
      t.check_constraint "digest ~ '^sha256:[0-9a-f]{64}$' AND lesson_digest ~ '^sha256:[0-9a-f]{64}$'", name: "experience_lesson_evaluations_digest_format"
      t.check_constraint "data_origin IN ('production', 'research')", name: "experience_lesson_evaluations_data_origin_check"
      t.check_constraint "case_count >= 1 AND passed_case_count BETWEEN 0 AND case_count AND regression_count >= 0 AND applied_case_count BETWEEN 0 AND case_count", name: "experience_lesson_evaluations_counts"
    end
    add_foreign_key :experience_lesson_evaluations, :enterprises
    add_foreign_key :experience_lesson_evaluations, :experience_lessons, column: [ :lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_evaluations, :principals, column: [ :evaluator_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lesson_evaluation_cases, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :evaluation_id, null: false
      t.uuid :episode_id, null: false
      t.uuid :work_order_id, null: false
      t.string :result, null: false
      t.jsonb :failure_codes, null: false, default: []
      t.integer :regression_count, null: false
      t.boolean :lesson_applied, null: false
      t.datetime :created_at, null: false
      t.index [ :evaluation_id, :episode_id ], unique: true
      t.index :episode_id
      t.check_constraint "result IN ('pass', 'fail')", name: "experience_lesson_evaluation_cases_result_check"
      t.check_constraint "regression_count >= 0", name: "experience_lesson_evaluation_cases_regressions"
    end
    add_foreign_key :experience_lesson_evaluation_cases, :enterprises
    add_foreign_key :experience_lesson_evaluation_cases, :experience_lesson_evaluations, column: [ :evaluation_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_evaluation_cases, :experience_episodes, column: [ :episode_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_evaluation_cases, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lesson_events, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :lesson_id, null: false
      t.string :event_type, null: false
      t.string :from_status
      t.string :to_status
      t.integer :lesson_version, null: false
      t.string :actor_type, null: false
      t.uuid :actor_principal_id
      t.text :reason
      t.jsonb :data, null: false, default: {}
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
      t.index [ :lesson_id, :occurred_at ]
      t.check_constraint "actor_type IN ('human', 'ai', 'service', 'system')", name: "experience_lesson_events_actor_type_check"
      t.check_constraint "event_type IN ('created', 'transitioned', 'evaluated', 'revised', 'promoted', 'rolled_back', 'contradiction_flagged', 'contradiction_resolved', 'outcome_recorded')", name: "experience_lesson_events_type_check"
    end
    add_foreign_key :experience_lesson_events, :enterprises
    add_foreign_key :experience_lesson_events, :experience_lessons, column: [ :lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_events, :principals, column: [ :actor_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lesson_contradictions, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :lesson_id, null: false
      t.uuid :conflicting_lesson_id, null: false
      t.integer :lesson_version, null: false
      t.string :status, null: false, default: "open"
      t.string :resolution
      t.text :note
      t.uuid :resolved_by_principal_id
      t.datetime :detected_at, null: false
      t.datetime :resolved_at
      t.timestamps
      t.index [ :lesson_id, :conflicting_lesson_id, :lesson_version ], unique: true, name: "index_experience_lesson_contradictions_unique_pair"
      t.index :conflicting_lesson_id
      t.check_constraint "lesson_id <> conflicting_lesson_id", name: "experience_lesson_contradictions_not_self"
      t.check_constraint "status IN ('open', 'resolved')", name: "experience_lesson_contradictions_status_check"
      t.check_constraint "resolution IS NULL OR resolution IN ('not_conflicting', 'superseded_by_revision', 'counterpart_inactive')", name: "experience_lesson_contradictions_resolution_check"
      t.check_constraint "(status = 'open') = (resolution IS NULL AND resolved_at IS NULL)", name: "experience_lesson_contradictions_resolution_state"
    end
    add_foreign_key :experience_lesson_contradictions, :enterprises
    add_foreign_key :experience_lesson_contradictions, :experience_lessons, column: [ :lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_contradictions, :experience_lessons, column: [ :conflicting_lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_contradictions, :principals, column: [ :resolved_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :experience_lesson_outcomes, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :lesson_id, null: false
      t.integer :pinned_version, null: false
      t.uuid :agent_run_id, null: false
      t.uuid :episode_id, null: false
      t.boolean :regressed, null: false
      t.integer :regression_count, null: false
      t.string :action, null: false
      t.uuid :recorded_by_principal_id
      t.datetime :observed_at, null: false
      t.datetime :created_at, null: false
      t.index [ :lesson_id, :agent_run_id ], unique: true
      t.index [ :lesson_id, :observed_at ]
      t.check_constraint "action IN ('none', 'deprecated')", name: "experience_lesson_outcomes_action_check"
      t.check_constraint "regressed = (regression_count > 0)", name: "experience_lesson_outcomes_regressed_matches_count"
    end
    add_foreign_key :experience_lesson_outcomes, :enterprises
    add_foreign_key :experience_lesson_outcomes, :experience_lessons, column: [ :lesson_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_outcomes, :agent_runs, column: [ :agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_outcomes, :experience_episodes, column: [ :episode_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_lesson_outcomes, :principals, column: [ :recorded_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # Lessons written before this change were "verified" on claimed metadata
    # (held-out counts, a well-formed digest). They are retired, not deleted:
    # each keeps a version document with its digest and a lesson event saying why.
    up_only { retire_legacy_lessons! }

    change_column_null :experience_lessons, :digest, false
    add_check_constraint :experience_lessons, "digest ~ '^sha256:[0-9a-f]{64}$'", name: "experience_lessons_digest_format"
    add_check_constraint :experience_lessons, "distillation_level NOT IN ('L2', 'L3') OR registry_item_version_id IS NOT NULL OR status = 'retired'", name: "experience_lessons_registry_backed_levels"
    # One live lesson per key; its versions live in experience_lesson_versions.
    add_index :experience_lessons, [ :enterprise_id, :key ], name: "index_experience_lessons_one_live_row_per_key", unique: true, where: "status <> 'retired'"
  end

  private

  def retire_legacy_lessons!
    now = Time.current.utc
    select_all("SELECT * FROM experience_lessons ORDER BY created_at").to_a.each do |row|
      document = legacy_document(row)
      digest = Aeos::CanonicalJson.digest(document)
      version = document["version"]
      author = select_value(<<~SQL.squish)
        SELECT actor_principal_id FROM audit_events
        WHERE action = 'experience.lesson_created' AND subject_id = #{quote(row['id'])}
        ORDER BY occurred_at LIMIT 1
      SQL
      execute(<<~SQL.squish)
        UPDATE experience_lessons
        SET digest = #{quote(digest)}, status = 'retired', data_origin = #{quote(document['data_origin'])},
            author_principal_id = #{author ? quote(author) : 'NULL'}, updated_at = #{quote(now)}
        WHERE id = #{quote(row['id'])}
      SQL
      execute(<<~SQL.squish)
        INSERT INTO experience_lesson_versions (enterprise_id, lesson_id, version, distillation_level, change_kind, digest, document, created_at)
        VALUES (#{quote(row['enterprise_id'])}, #{quote(row['id'])}, #{version}, #{quote(row['distillation_level'])},
                #{quote(document.dig('change', 'kind'))}, #{quote(digest)}, #{quote(document.to_json)}, #{quote(now)})
      SQL
      document["source_episodes"].each do |source|
        execute(<<~SQL.squish)
          INSERT INTO experience_lesson_sources (enterprise_id, lesson_id, episode_id, created_at)
          VALUES (#{quote(row['enterprise_id'])}, #{quote(row['id'])}, #{quote(source['id'])}, #{quote(now)})
        SQL
      end
      previous = { previous_evaluation_evidence: JSON.parse(row["evaluation_evidence"].to_s.presence || "{}") }
      execute(<<~SQL.squish)
        INSERT INTO experience_lesson_events (enterprise_id, lesson_id, event_type, from_status, to_status, lesson_version, actor_type, reason, data, occurred_at, created_at)
        VALUES (#{quote(row['enterprise_id'])}, #{quote(row['id'])}, 'transitioned', #{quote(row['status'])}, 'retired', #{version}, 'system',
                #{quote(LEGACY_REASON)}, #{quote(previous.to_json)}, #{quote(now)}, #{quote(now)})
      SQL
    end
  end

  # Legacy rows were one row per version, so each keeps its own version number.
  def legacy_document(row)
    source = row["source_episode_id"] && select_one("SELECT id, digest, data_origin FROM experience_episodes WHERE id = #{quote(row['source_episode_id'])}")
    applicability = JSON.parse(row["applicability"].to_s.presence || "{}")
    version = row["version"].to_i
    {
      "schema" => "aeos.experience-lesson-version/v1",
      "lesson_id" => row["id"],
      "enterprise_id" => row["enterprise_id"],
      "company_id" => row["company_id"],
      "key" => row["key"],
      "version" => version,
      "distillation_level" => row["distillation_level"],
      "evidence_level" => row["evidence_level"],
      "data_origin" => source ? source["data_origin"] : "production",
      "title" => row["title"],
      "mechanism" => row["mechanism"],
      "applicability" => {
        "technologies" => Array(applicability["technologies"]).filter_map { |t| { "name" => (t.is_a?(Hash) ? t["name"] : t).to_s, "range" => nil } if t.present? },
        "conditions" => Array(applicability["conditions"]).map(&:to_s),
        "not_applicable_when" => Array(applicability["not_applicable_when"]).map(&:to_s)
      },
      "limitations" => Array(JSON.parse(row["limitations"].to_s.presence || "[]")).map(&:to_s),
      "recommendation" => nil,
      "source_episodes" => source ? [ { "id" => source["id"], "digest" => source["digest"] } ] : [],
      "registry_ref" => nil,
      "change" => { "kind" => version == 1 ? "created" : "revised", "supersedes_version" => version == 1 ? nil : version - 1, "rolled_back_to_version" => nil }
    }
  end

  def quote(value) = connection.quote(value)
end
