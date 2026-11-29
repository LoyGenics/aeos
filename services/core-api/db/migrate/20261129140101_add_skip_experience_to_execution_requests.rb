# A requester may ask for a run without prior experience (memory "none",
# ADR-0019 integration amendment); the workflow worker passes it to the run.
class AddSkipExperienceToExecutionRequests < ActiveRecord::Migration[8.1]
  def change
    add_column :execution_requests, :skip_experience, :boolean, null: false, default: false
  end
end
