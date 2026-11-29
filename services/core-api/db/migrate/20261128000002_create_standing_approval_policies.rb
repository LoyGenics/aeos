# A person pre-authorizes before-execution approvals for low-risk Work Orders of
# one company for a bounded period (ADR-0018). Approvals resolved this way record
# the policy next to the authorizing person.
class CreateStandingApprovalPolicies < ActiveRecord::Migration[8.1]
  def change
    create_table :standing_approval_policies, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :company_id, null: false
      t.uuid :created_by_principal_id, null: false
      t.string :approval_kind, null: false, default: "before_execution"
      t.string :max_risk, null: false, default: "low"
      t.text :note
      t.datetime :expires_at, null: false
      t.datetime :revoked_at
      t.uuid :revoked_by_principal_id
      t.timestamps
    end
    add_index :standing_approval_policies, [ :id, :enterprise_id ], unique: true
    add_index :standing_approval_policies, [ :enterprise_id, :company_id ]
    add_check_constraint :standing_approval_policies, "approval_kind = 'before_execution'", name: "standing_approval_policies_kind_check"
    add_check_constraint :standing_approval_policies, "max_risk = 'low'", name: "standing_approval_policies_low_risk_only"
    add_check_constraint :standing_approval_policies, "expires_at <= created_at + interval '90 days'", name: "standing_approval_policies_bounded"
    add_check_constraint :standing_approval_policies, "(revoked_at IS NULL) = (revoked_by_principal_id IS NULL)", name: "standing_approval_policies_revocation_complete"
    add_foreign_key :standing_approval_policies, :enterprises
    add_foreign_key :standing_approval_policies, :companies, column: [ :company_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :standing_approval_policies, :principals, column: [ :created_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :standing_approval_policies, :principals, column: [ :revoked_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    add_column :approvals, :resolved_by_policy_id, :uuid
    add_foreign_key :approvals, :standing_approval_policies, column: [ :resolved_by_policy_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_check_constraint :approvals, "resolved_by_policy_id IS NULL OR (status = 'approved' AND resolved_by_principal_id IS NOT NULL)",
                         name: "approvals_policy_resolution_names_authorizer"
  end
end
