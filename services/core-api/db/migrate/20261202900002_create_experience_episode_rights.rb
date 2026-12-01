# Data rights of a sealed experience episode (ADR-0040): when the retention sweep
# recorded that its retention date passed, and a person's reuse-consent decision.
# Episodes stay append-only; this row is created on the first such record and
# every change is audited. Retention itself is read from the sealed payload.
class CreateExperienceEpisodeRights < ActiveRecord::Migration[8.1]
  def change
    create_table :experience_episode_rights, id: :uuid, default: -> { "uuidv7()" } do |t|
      t.uuid :enterprise_id, null: false
      t.uuid :episode_id, null: false
      t.datetime :retention_expired_at
      t.boolean :reuse_consent, null: false, default: false
      t.text :consent_basis
      t.uuid :consent_decided_by_principal_id
      t.datetime :consent_decided_at
      t.timestamps
    end

    add_index :experience_episode_rights, [ :episode_id, :enterprise_id ], unique: true, name: "index_experience_episode_rights_on_episode"
    add_index :experience_episode_rights, [ :enterprise_id, :retention_expired_at ], name: "index_experience_episode_rights_on_expiry"
    add_check_constraint :experience_episode_rights,
                         "(consent_decided_at IS NULL) = (consent_decided_by_principal_id IS NULL) " \
                         "AND (consent_decided_at IS NULL) = (consent_basis IS NULL)",
                         name: "experience_episode_rights_consent_decision_complete"
    add_check_constraint :experience_episode_rights, "reuse_consent = false OR consent_decided_at IS NOT NULL",
                         name: "experience_episode_rights_consent_decided"
    add_check_constraint :experience_episode_rights, "consent_basis IS NULL OR char_length(consent_basis) BETWEEN 10 AND 2000",
                         name: "experience_episode_rights_consent_basis_length"
    add_foreign_key :experience_episode_rights, :enterprises
    add_foreign_key :experience_episode_rights, :experience_episodes, column: [ :episode_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
    add_foreign_key :experience_episode_rights, :principals, column: [ :consent_decided_by_principal_id, :enterprise_id ], primary_key: [ :id, :enterprise_id ]
  end
end
