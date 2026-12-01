# Business Analyst clarification loop (ADR-0032).
#
# work_order_clarifications is append-only history: revision 1 is the question
# a Business Analyst run asked; every answer (or corrected answer) by a person is
# the next revision, which supersedes the previous one. Nothing is edited.
#
# work_order_transitions.reason_code records why a Work Order was blocked in a
# structured way (`clarification_required`), so core-api can decide how it may
# unblock without parsing free text. Adding a nullable column rewrites no rows.
class CreateWorkOrderClarifications < ActiveRecord::Migration[8.1]
  def change
    create_table :work_order_clarifications, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :work_order_id, null: false
      t.integer :sequence, null: false
      t.integer :revision, null: false
      t.uuid :supersedes_clarification_id
      t.text :question, null: false
      t.boolean :blocking, null: false
      t.uuid :asked_by_agent_run_id, null: false
      t.string :analysis_digest, limit: 71, null: false
      t.datetime :asked_at, null: false
      t.text :answer
      t.uuid :answered_by_principal_id
      t.datetime :answered_at
      t.datetime :created_at, null: false
    end

    add_index :work_order_clarifications, [ :id, :enterprise_id ], unique: true
    add_index :work_order_clarifications, [ :work_order_id, :sequence, :revision ], unique: true,
              name: "index_work_order_clarifications_on_revision"
    add_index :work_order_clarifications, :supersedes_clarification_id, unique: true,
              where: "supersedes_clarification_id IS NOT NULL",
              name: "index_work_order_clarifications_superseded_once"
    add_index :work_order_clarifications, :asked_by_agent_run_id

    add_check_constraint :work_order_clarifications, "sequence >= 1", name: "work_order_clarifications_sequence_positive"
    add_check_constraint :work_order_clarifications,
                         "(revision = 1 AND supersedes_clarification_id IS NULL AND answer IS NULL) OR " \
                         "(revision > 1 AND supersedes_clarification_id IS NOT NULL AND answer IS NOT NULL)",
                         name: "work_order_clarifications_revision_shape"
    add_check_constraint :work_order_clarifications,
                         "(answer IS NULL) = (answered_by_principal_id IS NULL) AND (answer IS NULL) = (answered_at IS NULL)",
                         name: "work_order_clarifications_answer_complete"
    add_check_constraint :work_order_clarifications, "char_length(question) BETWEEN 5 AND 1000",
                         name: "work_order_clarifications_question_length"
    add_check_constraint :work_order_clarifications, "answer IS NULL OR char_length(answer) BETWEEN 1 AND 4000",
                         name: "work_order_clarifications_answer_length"
    add_check_constraint :work_order_clarifications, "analysis_digest ~ '^sha256:[0-9a-f]{64}$'",
                         name: "work_order_clarifications_analysis_digest_format"

    add_foreign_key :work_order_clarifications, :enterprises
    add_foreign_key :work_order_clarifications, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_order_clarifications, :agent_runs, column: [ :asked_by_agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_order_clarifications, :principals, column: [ :answered_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :work_order_clarifications, :work_order_clarifications,
                    column: [ :supersedes_clarification_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    add_column :work_order_transitions, :reason_code, :string
    add_check_constraint :work_order_transitions, "reason_code IS NULL OR reason_code = 'clarification_required'",
                         name: "work_order_transitions_reason_code_check"
    add_check_constraint :work_order_transitions, "reason_code IS NULL OR event = 'block'",
                         name: "work_order_transitions_reason_code_only_on_block"
  end
end
