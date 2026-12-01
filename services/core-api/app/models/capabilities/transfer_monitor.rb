module Capabilities
  # Negative-transfer prevention after recognition (ADR-0034).
  #
  # Outcomes attributed to a recognized transfer — operational outcome and
  # regression evidence recorded on the recipient skill, and ADR-0031 lesson
  # outcomes of the recipient's runs that pinned a lesson the transfer delivered
  # — are compared with the recipient's own pre-transfer baseline (its authored
  # production episodes in the company before the import) by
  # Aeos::CapabilityGates.negative_transfer_decision. When regressions exceed
  # the baseline by more than the margin, the monitor suspends a verified or
  # operational recipient skill (a privilege reduction the system may make),
  # records the finding on the transfer and on the skill's history, and
  # recommends a quarantine to a person. Only a person quarantines, rolls back or
  # re-verifies. Associations, never causes.
  #
  # Runs inside the transaction that recorded the outcome. Reads Experience
  # lesson outcomes and episodes as facts; writes only capability tables.
  module TransferMonitor
    ACTOR_NAME = "negative_transfer_monitor".freeze

    module_function

    # After a lesson outcome (ADR-0031) is recorded: every recognized transfer of
    # the run's agent in the run's company that delivered the pinned lesson.
    def observe_lesson_outcome!(outcome)
      run = outcome.agent_run
      return [] unless outcome.pinned_digest && run

      Transfer.where(enterprise_id: outcome.enterprise_id, recipient_agent_id: run.agent_id, recipient_company_id: run.company_id, status: "recognized")
              .includes(:package, :recipient_skill).order(:created_at, :id).to_a
              .select { delivered_lesson_digests(_1).include?(outcome.pinned_digest) }
              .filter_map { observe!(_1) }
    end

    # Evaluates the transfer and flags it when the decision says so. Returns the
    # decision, or nil when the transfer is not monitored or was already flagged
    # since the skill's latest passing assessment (a person's re-verification
    # starts a new window).
    def observe!(transfer, now: Time.current.utc.change(usec: 0))
      return nil unless transfer&.status_recognized? && !transfer.quarantined?
      return nil if transfer.flagged_since_latest_verification?

      decision = evaluate(transfer)
      flag!(transfer, decision, now) if decision["flagged"]
      decision
    end

    # Recognition, or a later re-verification by a person, starts a new window.
    def window_start(transfer)
      [ transfer.decided_at, transfer.recipient_skill.verified_at ].compact.max
    end

    def evaluate(transfer)
      Aeos::CapabilityGates.negative_transfer_decision(baseline: baseline(transfer), outcomes: attributed_outcomes(transfer))
                           .merge("window_start" => SkillFacts.time(window_start(transfer)))
    end

    # Source digests of the lessons the transfer delivered (withheld lessons of a
    # cross-technology transfer were never delivered, so they are not attributed).
    def delivered_lesson_digests(transfer)
      Transfers.recipient_context(transfer)["lessons"].filter_map { _1["source_digest"] }.uniq
    end

    # Outcomes of runs started in the window, one per run (oldest first); a run
    # regressed when any attributed record says so.
    def attributed_outcomes(transfer)
      skill = transfer.recipient_skill
      since = window_start(transfer)
      outcomes = {}
      record = lambda do |run, regressed, source|
        next unless run && run_time(run) >= since

        entry = outcomes[run.id] ||= { "agent_run_id" => run.id, "started_at" => run_time(run), "regressed" => false, "sources" => [] }
        entry["regressed"] ||= regressed
        entry["sources"] |= [ source ]
      end

      Evidence.where(enterprise_id: skill.enterprise_id, agent_skill_id: skill.id, kind: %w[outcome regression]).includes(:agent_run).find_each do |evidence|
        record.call(evidence.agent_run, evidence.regression_count.positive?, "capability_evidence")
      end
      digests = delivered_lesson_digests(transfer)
      if digests.any?
        Experience::LessonOutcome.where(enterprise_id: skill.enterprise_id, pinned_digest: digests)
                                 .joins(:agent_run).where(agent_runs: { agent_id: transfer.recipient_agent_id, company_id: transfer.recipient_company_id })
                                 .includes(:agent_run).find_each do |outcome|
          harmed = outcome.attribution.is_a?(Hash) && outcome.attribution["association"] == "harmed"
          record.call(outcome.agent_run, outcome.regressed || harmed, "lesson_outcome")
        end
      end
      outcomes.values.sort_by { [ _1["started_at"], _1["agent_run_id"] ] }.map { _1.except("started_at") }
    end

    # The recipient's authored production episodes in the company recorded before
    # the import (newest first, at most BASELINE_WINDOW).
    def baseline(transfer)
      agent = transfer.recipient_agent
      runs = Execution::AgentRun.where(enterprise_id: agent.enterprise_id, agent_id: agent.id, company_id: transfer.recipient_company_id, status: "completed")
                                .where(created_at: ...transfer.created_at).to_a.select { SkillFacts.data_origin(_1) == "production" }
      run_ids = runs.map(&:id)
      return { "episodes" => 0, "regressed" => 0 } if run_ids.empty?

      window = Aeos::CapabilityGates::BASELINE_WINDOW
      episodes = Experience::Episode.where(enterprise_id: agent.enterprise_id, company_id: transfer.recipient_company_id, data_origin: "production")
                                    .where(recorded_at: ...transfer.created_at)
                                    .where("EXISTS (SELECT 1 FROM jsonb_array_elements(experience_episodes.payload->'agents') AS a " \
                                           "WHERE a->>'agent_id' = ? OR a->>'handle' = ?)", agent.id, agent.handle)
                                    .order(recorded_at: :desc, id: :desc).limit(window * 3).to_a
                                    .select { SkillFacts.authored_by?(_1, agent, run_ids) }.first(window)
      { "episodes" => episodes.size, "regressed" => episodes.count { Array(_1.payload["regressions"]).any? } }
    end

    def run_time(run) = (run.started_at || run.created_at).utc.change(usec: 0)

    def flag!(transfer, decision, now)
      actor = Governance::Actor.system(ACTOR_NAME)
      transfer.lock!
      skill = transfer.recipient_skill.lock!
      from = skill.status
      reason = "negative transfer detected: #{decision['reason']}".first(2000)
      finding = decision.merge("detected_at" => now.iso8601, "skill_status_before" => from, "quarantine_recommended" => true,
                               "verification_assessment_id" => transfer.latest_passed_assessment_id)
      transfer.update!(negative_transfer_detected_at: now, negative_transfer_finding: finding, regressed_at: transfer.regressed_at || now)
      suspend = Aeos::CapabilityGates::MONITORED_STATUSES.include?(from)
      skill.update!(status: "suspended", status_reason: reason) if suspend
      SkillEvent.record!(skill:, event_type: "transfer_regression_detected", actor:, occurred_at: now, from_status: from, to_status: skill.status,
                         reason:, data: { "transfer_id" => transfer.id, "finding" => finding })
      if suspend
        SkillManager.changed!(skill, from:, to: "suspended", reason:, actor:, principal: nil, now:, audit_action: "capabilities.skill_suspended",
                                     audit_data: { transfer_id: transfer.id, negative_transfer_detected: true })
      end
      SkillManager.audit!(skill, "capabilities.negative_transfer_detected", actor, now,
                          transfer_id: transfer.id, regression_rate: finding["regression_rate"], baseline: finding["baseline"],
                          agent_run_ids: finding["agent_run_ids"], quarantine_recommended: true)
      Transfers.publish!(transfer, actor:, from: "recognized", action: "negative_transfer_detected")
      transfer
    end
  end
end
