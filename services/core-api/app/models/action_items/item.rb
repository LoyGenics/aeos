module ActionItems
  # One pending human action as shown to one principal. `subject_*` names the
  # record the action is about and `step` the next human step (one of STEPS);
  # `ineligibility_reason` is nil exactly when this principal may perform the
  # step (the endpoint that performs it still checks every gate again);
  # `blocker` names an item-level obstacle nobody can act past until it is
  # resolved (for example an open lesson contradiction).
  Item = Data.define(:kind, :step, :subject_type, :subject_id, :subject_key, :title, :company, :agent, :action, :acceptance_rule,
                     :evidence, :ineligibility_reason, :blocker, :waiting_since) do
    def initialize(company: nil, agent: nil, evidence: [], ineligibility_reason: nil, blocker: nil, **rest)
      super
    end

    def id = "#{kind}:#{subject_id}"
    def eligible_to_act? = ineligibility_reason.nil?
  end
end
