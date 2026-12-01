# Company monthly budgets and budget alerts (ADR-0037). Both tables are
# append-only history: a budget change is a new row, an alert is never edited.
class CreateCompanyBudgetsAndBudgetAlerts < ActiveRecord::Migration[8.1]
  def change
    create_table :company_budgets, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      # NULL clears the budget (no company limit from this row on).
      t.decimal :monthly_limit_usd, precision: 12, scale: 2
      t.uuid :set_by_principal_id, null: false
      t.text :reason, null: false
      t.datetime :created_at, null: false
    end

    add_index :company_budgets, [ :company_id, :created_at ]
    add_index :company_budgets, [ :id, :enterprise_id ], unique: true
    add_check_constraint :company_budgets, "monthly_limit_usd IS NULL OR monthly_limit_usd >= 0", name: "company_budgets_limit_non_negative"
    add_check_constraint :company_budgets, "char_length(reason) BETWEEN 1 AND 2000", name: "company_budgets_reason_length"
    add_foreign_key :company_budgets, :enterprises
    add_foreign_key :company_budgets, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :company_budgets, :principals, column: [ :set_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    create_table :budget_alerts, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.string :kind, null: false
      t.integer :threshold_percent
      t.datetime :period_start
      t.decimal :limit_usd, precision: 18, scale: 6, null: false
      t.decimal :observed_usd, precision: 18, scale: 6, null: false
      t.uuid :company_budget_id
      t.uuid :work_order_id
      t.uuid :agent_run_id
      t.uuid :schedule_id
      t.string :dedupe_key, null: false
      t.text :message, null: false
      t.datetime :raised_at, null: false
      t.datetime :created_at, null: false
    end

    add_index :budget_alerts, [ :enterprise_id, :dedupe_key ], unique: true
    add_index :budget_alerts, [ :enterprise_id, :company_id, :raised_at ]
    add_check_constraint :budget_alerts,
                         "kind IN ('company_budget_threshold', 'run_budget_exceeded', 'schedule_budget_exceeded', 'schedule_budget_exhausted')",
                         name: "budget_alerts_kind_check"
    add_check_constraint :budget_alerts,
                         "(kind = 'company_budget_threshold') = (threshold_percent IS NOT NULL AND company_budget_id IS NOT NULL)",
                         name: "budget_alerts_threshold_only_for_company"
    add_check_constraint :budget_alerts, "threshold_percent IS NULL OR threshold_percent IN (80, 100)", name: "budget_alerts_threshold_values"
    add_check_constraint :budget_alerts, "kind <> 'run_budget_exceeded' OR (agent_run_id IS NOT NULL AND work_order_id IS NOT NULL)",
                         name: "budget_alerts_run_has_run"
    add_check_constraint :budget_alerts, "kind NOT IN ('schedule_budget_exceeded', 'schedule_budget_exhausted') OR schedule_id IS NOT NULL",
                         name: "budget_alerts_schedule_has_schedule"
    add_check_constraint :budget_alerts, "limit_usd >= 0 AND observed_usd >= 0", name: "budget_alerts_amounts_non_negative"
    add_foreign_key :budget_alerts, :enterprises
    add_foreign_key :budget_alerts, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :budget_alerts, :company_budgets, column: [ :company_budget_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :budget_alerts, :work_orders, column: [ :work_order_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :budget_alerts, :agent_runs, column: [ :agent_run_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :budget_alerts, :schedules, column: [ :schedule_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    # The Work Order USD limit an accepted execution request commits against
    # its company's monthly budget (NULL: the Work Order had no USD limit).
    add_column :execution_requests, :budget_committed_usd, :decimal, precision: 12, scale: 2
    add_check_constraint :execution_requests, "budget_committed_usd IS NULL OR budget_committed_usd >= 0",
                         name: "execution_requests_budget_committed_non_negative"
  end
end
