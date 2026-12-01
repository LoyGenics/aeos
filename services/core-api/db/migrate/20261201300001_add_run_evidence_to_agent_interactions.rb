# Binds each recorded interaction to the two agent runs it connects and to the
# digests of the artifacts that passed between them (ADR-0026 amendment). The
# columns stay nullable so rows recorded before this change remain valid; the
# producer in Execution::InteractionRecorder always sets them.
class AddRunEvidenceToAgentInteractions < ActiveRecord::Migration[8.1]
  def change
    add_column :agent_interactions, :source_agent_run_id, :uuid
    add_column :agent_interactions, :target_agent_run_id, :uuid
    add_column :agent_interactions, :artifact_digests, :jsonb, null: false, default: []
    add_index :agent_interactions, [ :target_agent_run_id, :source_agent_run_id, :kind ],
              unique: true, where: "source_agent_run_id IS NOT NULL AND target_agent_run_id IS NOT NULL",
              name: "index_agent_interactions_on_runs_and_kind"
    add_index :agent_interactions, :source_agent_run_id
    add_check_constraint :agent_interactions,
                         "(source_agent_run_id IS NULL) = (target_agent_run_id IS NULL)",
                         name: "agent_interactions_runs_paired"
    add_check_constraint :agent_interactions,
                         "source_agent_run_id IS NULL OR source_agent_run_id <> target_agent_run_id",
                         name: "agent_interactions_distinct_runs"
    add_check_constraint :agent_interactions, "jsonb_typeof(artifact_digests) = 'array'",
                         name: "agent_interactions_artifact_digests_array"
    add_foreign_key :agent_interactions, :agent_runs, column: [ :source_agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :agent_interactions, :agent_runs, column: [ :target_agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
