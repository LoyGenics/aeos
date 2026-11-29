# Applying an authorized Organization Change Proposal changes the real
# organization (ADR-0024). Each application and each reversal is one
# append-only row holding the ordered effects needed to restore the prior
# structure; temporary units, positions and assignments carry an expiry.
class CreateOrganizationChangeApplications < ActiveRecord::Migration[8.1]
  def change
    create_table :organization_change_applications, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :organization_change_proposal_id, null: false
      t.string :kind, null: false
      t.uuid :reverses_application_id
      t.uuid :actor_principal_id
      t.string :actor_display, null: false
      t.string :impact, null: false
      t.string :interventions_digest, null: false
      t.jsonb :interventions, null: false, default: []
      t.jsonb :effects, null: false, default: []
      t.integer :change_event_count, null: false, default: 0
      t.text :reason
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false
    end
    add_index :organization_change_applications, [ :id, :enterprise_id ], unique: true
    add_index :organization_change_applications, :organization_change_proposal_id, unique: true, where: "kind = 'apply'",
              name: "index_org_change_applications_one_apply_per_proposal"
    add_index :organization_change_applications, :reverses_application_id, unique: true, where: "reverses_application_id IS NOT NULL",
              name: "index_org_change_applications_one_revert_per_apply"
    add_check_constraint :organization_change_applications, "kind IN ('apply', 'revert')", name: "org_change_applications_kind_check"
    add_check_constraint :organization_change_applications, "(kind = 'revert') = (reverses_application_id IS NOT NULL)",
                         name: "org_change_applications_revert_names_apply"
    add_check_constraint :organization_change_applications, "impact IN ('low', 'high')", name: "org_change_applications_impact_check"
    add_check_constraint :organization_change_applications, "interventions_digest ~ '^sha256:[0-9a-f]{64}$'",
                         name: "org_change_applications_digest_format"
    add_check_constraint :organization_change_applications, "kind = 'apply' OR reason IS NOT NULL", name: "org_change_applications_revert_has_reason"
    add_foreign_key :organization_change_applications, :enterprises
    add_foreign_key :organization_change_applications, :organization_change_proposals,
                    column: [ :organization_change_proposal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :organization_change_applications, :organization_change_applications,
                    column: [ :reverses_application_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :organization_change_applications, :principals,
                    column: [ :actor_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    add_column :organization_change_events, :organization_change_application_id, :uuid
    add_index :organization_change_events, :organization_change_application_id, name: "index_org_change_events_on_application"
    add_foreign_key :organization_change_events, :organization_change_applications,
                    column: [ :organization_change_application_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]

    add_column :org_units, :expires_at, :datetime
    add_column :positions, :expires_at, :datetime
    add_column :position_assignments, :expires_at, :datetime
    add_check_constraint :org_units, "kind <> 'temporary_team' OR expires_at IS NOT NULL", name: "org_units_temporary_team_expires"
    add_check_constraint :position_assignments, "expires_at IS NULL OR expires_at > started_at", name: "position_assignments_expiry_after_start"

    add_column :roles, :retired_at, :datetime
    remove_check_constraint :roles, "source::text = ANY (ARRAY['blueprint'::character varying, 'role_catalog'::character varying]::text[])",
                            name: "roles_source_check"
    add_check_constraint :roles, "source IN ('blueprint', 'role_catalog', 'org_change')", name: "roles_source_check"
  end
end
