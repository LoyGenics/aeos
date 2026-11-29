module Workforce
  # Employee performance grounded in verified contributions (Constitution §4.3,
  # ADR-0024). Every number is derived from persisted control-plane records:
  # human-accepted Work Orders, independent QA outcomes in production
  # experience episodes, sealed impact predictions and their assessments,
  # Work Order transitions and FinOps usage events. Task counts, token volume
  # and self-reported competence never count, and agents are never ranked by a
  # combined score.
  #
  # Read-only over Execution, Experience, Finance and Work Management; only
  # records in `company_ids` (what the caller may see) are considered.
  class PerformanceReport
    ACCEPTED_WORK_ORDER_STATES = %w[accepted delivered].freeze
    OPEN_WORK_ORDER_STATES = (WorkManagement::WorkOrder::STATES - %w[accepted delivered rejected cancelled]).freeze
    AUTHOR_PARTICIPATIONS = %w[author repairer].freeze
    QA_REJECTED_OUTCOMES = %w[rejected partially_resolved].freeze
    PARTIAL_WEIGHT = BigDecimal("0.5")
    EVIDENCE_LIMIT = 20

    ACHIEVEMENTS = {
      "first_accepted_outcome" => [ "First accepted outcome", "A Work Order this agent authored was accepted by an independent person." ],
      "five_accepted_outcomes" => [ "Five accepted outcomes", "Five Work Orders this agent authored were accepted by an independent person." ],
      "clean_delivery" => [ "Clean delivery", "Three runs accepted by independent QA with no regression detected in any authored episode." ],
      "first_time_right" => [ "First time right", "Three accepted Work Orders that never needed a rework cycle." ],
      "calibrated_forecaster" => [ "Calibrated forecaster", "At least five assessed predicted effects with precision and recall of 0.8 or more." ],
      "independent_verifier" => [ "Independent verifier", "Recorded three independent QA verifications of other agents' work." ]
    }.freeze

    def self.for_agents(enterprise:, agents:, company_ids:)
      new(enterprise:, agents:, company_ids:).call
    end

    def initialize(enterprise:, agents:, company_ids:)
      @enterprise = enterprise
      @agents = agents
      @company_ids = company_ids
    end

    # Returns { agent_id => report hash }.
    def call
      ids = @agents.map(&:id)
      return {} if ids.empty?

      load_records(ids)
      @agents.to_h { [ _1.id, report_for(_1) ] }
    end

    private

    def load_records(ids)
      @runs_by_agent = Execution::AgentRun.where(enterprise: @enterprise, agent_id: ids, company_id: @company_ids).to_a.group_by(&:agent_id)
      run_ids = @runs_by_agent.values.flatten.map(&:id)
      @episodes = Experience::Episode.where(enterprise: @enterprise, data_origin: "production", company_id: @company_ids)
                                     .where("EXISTS (SELECT 1 FROM jsonb_array_elements(experience_episodes.payload->'agents') AS a " \
                                            "WHERE a->>'agent_id' IN (?))", ids)
                                     .order(:recorded_at).to_a
      @predictions_by_run = Experience::ImpactPrediction.where(enterprise: @enterprise, agent_run_id: run_ids).to_a.group_by(&:agent_run_id)
      work_order_ids = @episodes.filter_map(&:work_order_id).uniq
      @work_orders = WorkManagement::WorkOrder.where(enterprise: @enterprise, id: work_order_ids).index_by(&:id)
      transitions = WorkManagement::WorkOrderTransition.where(enterprise: @enterprise, work_order_id: work_order_ids, to_state: %w[rework_required accepted])
                                                       .order(:occurred_at).to_a
      @rework_by_work_order = transitions.select { _1.to_state == "rework_required" }.group_by(&:work_order_id).transform_values(&:size)
      @accepted_at = transitions.select { _1.to_state == "accepted" }.group_by(&:work_order_id).transform_values { _1.first.occurred_at }
      @costs_by_agent = Finance::UsageEvent.external_only.where(enterprise: @enterprise, agent_id: ids, company_id: @company_ids, kind: "cost")
                                           .to_a.group_by(&:agent_id)
      @assignments = Workforce::PositionAssignment.current.where(enterprise: @enterprise, agent_id: ids).group(:agent_id).count
      @open_work_orders = WorkManagement::WorkOrder.where(enterprise: @enterprise, responsible_agent_id: ids, company_id: @company_ids,
                                                          state: OPEN_WORK_ORDER_STATES).group(:responsible_agent_id).count
    end

    def report_for(agent)
      runs = @runs_by_agent.fetch(agent.id, [])
      run_ids = runs.map(&:id).to_set
      participation = @episodes.filter_map do |episode|
        entry = Array(episode.payload["agents"]).find { _1["agent_id"] == agent.id }
        entry && [ episode, entry["participation"] ]
      end
      authored = participation.select { |_, role| AUTHOR_PARTICIPATIONS.include?(role) }.map(&:first)
      reviewed = participation.select { |_, role| role == "reviewer" }.map(&:first)

      qa_accepted = authored.select { _1.outcome_status == "accepted" }
      qa_rejected = authored.select { QA_REJECTED_OUTCOMES.include?(_1.outcome_status) }
      accepted_work_orders = authored.filter_map { @work_orders[_1.work_order_id] }.uniq
                                     .select { ACCEPTED_WORK_ORDER_STATES.include?(_1.state) }
                                     .sort_by { @accepted_at[_1.id] || _1.updated_at }
      authored_work_order_ids = authored.filter_map(&:work_order_id).uniq
      regressions = authored.flat_map { Array(_1.payload["regressions"]) }
      accuracy = prediction_accuracy(runs, authored)
      cost = cost_per_accepted_outcome(@costs_by_agent.fetch(agent.id, []), accepted_work_orders.size)

      metrics = {
        accepted_work_orders: {
          count: accepted_work_orders.size,
          work_orders: accepted_work_orders.first(EVIDENCE_LIMIT).map { { key: _1.key, title: _1.title, state: _1.state } }
        },
        qa_verified_runs: {
          accepted: authored_runs(qa_accepted, run_ids).size,
          rejected: authored_runs(qa_rejected, run_ids).size
        },
        regressions_introduced: { total: regressions.size, open: regressions.count { _1["status"] == "open" } },
        rework_cycles: authored_work_order_ids.sum { @rework_by_work_order.fetch(_1, 0) },
        prediction_accuracy: accuracy,
        cost_per_accepted_outcome: cost,
        independent_reviews: reviewed.size,
        workload: {
          active_assignments: @assignments.fetch(agent.id, 0),
          active_runs: runs.count(&:active?),
          open_work_orders: @open_work_orders.fetch(agent.id, 0)
        }
      }
      metrics.merge(
        has_verified_contributions: authored.any? || reviewed.any?,
        achievements: achievements(accepted_work_orders:, qa_accepted:, regressions:, accuracy:, reviewed:, authored:),
        evidence: participation.last(EVIDENCE_LIMIT).reverse.map do |episode, role|
          { episode_id: episode.id, work_order_key: @work_orders[episode.work_order_id]&.key, outcome: episode.outcome_status,
            participation: role, recorded_at: episode.recorded_at.utc.iso8601 }
        end
      )
    end

    def authored_runs(episodes, run_ids)
      episodes.flat_map { |episode| Array(episode.payload["executions"]).map { _1["execution_id"] } }.select { run_ids.include?(_1) }.uniq
    end

    # Same scoring as @aeos/intelligence scoreImpactPredictions: every predicted
    # effect of every stored, non-superseded prediction is scored; an effect
    # with no assessment counts as not materialized; regressions not linked to
    # a materialized prediction are unpredicted.
    def prediction_accuracy(runs, authored)
      predictions = runs.flat_map { @predictions_by_run.fetch(_1.id, []) }
      superseded = predictions.filter_map(&:supersedes_prediction_id).to_set
      active = predictions.reject { superseded.include?(_1.prediction_id) }
      episode_for_run = authored.each_with_object({}) do |episode, acc|
        Array(episode.payload["executions"]).each { acc[_1["execution_id"]] ||= episode }
      end

      counts = Hash.new(0)
      scored_episodes = {}
      active.each do |prediction|
        episode = episode_for_run[prediction.agent_run_id]
        unless episode
          counts[:awaiting_assessment] += 1
          next
        end

        assessments = Array(episode.payload["prediction_assessments"]).reject { _1["result"] == "unpredicted" }.index_by { _1["ref"] }
        linked = (scored_episodes[episode.id] ||= Set.new)
        Array(prediction.payload["predicted_effects"]).each do |effect|
          assessment = assessments["#{prediction.prediction_id}##{effect['id']}"]
          case assessment&.fetch("result")
          when "materialized" then counts[:materialized] += 1
          when "partially_materialized" then counts[:partially_materialized] += 1
          else counts[:not_materialized] += 1
          end
          linked.merge(Array(assessment&.fetch("regression_refs", nil))) if %w[materialized partially_materialized].include?(assessment&.fetch("result"))
        end
      end
      scored_episodes.each do |episode_id, linked|
        episode = authored.find { _1.id == episode_id }
        unpredicted = Array(episode.payload["regressions"]).map { _1["id"] }.reject { linked.include?(_1) }.to_set
        Array(episode.payload["prediction_assessments"]).each { unpredicted << _1["ref"] if _1["result"] == "unpredicted" }
        counts[:unpredicted_regressions] += unpredicted.size
      end

      hits = counts[:materialized] + (PARTIAL_WEIGHT * counts[:partially_materialized])
      assessed = counts[:materialized] + counts[:partially_materialized] + counts[:not_materialized]
      recall_denominator = counts[:materialized] + counts[:partially_materialized] + counts[:unpredicted_regressions]
      {
        assessed_effects: assessed,
        materialized: counts[:materialized],
        partially_materialized: counts[:partially_materialized],
        not_materialized: counts[:not_materialized],
        unpredicted_regressions: counts[:unpredicted_regressions],
        awaiting_assessment: counts[:awaiting_assessment],
        precision: assessed.positive? ? (hits / assessed).round(6).to_f : nil,
        recall: recall_denominator.positive? ? (hits / recall_denominator).round(6).to_f : nil
      }
    end

    # Actual and estimated spend are never summed together (Finance::CostSummary).
    def cost_per_accepted_outcome(events, accepted_count)
      events.group_by { [ _1.measurement, _1.currency || _1.unit ] }.sort_by { |key, _| key.map(&:to_s) }.map do |(measurement, currency), items|
        known = measurement != "unknown"
        total = known ? items.sum(BigDecimal("0")) { _1.amount || BigDecimal("0") } : nil
        {
          measurement:, currency:, event_count: items.size,
          total: total && decimal(total),
          per_accepted_outcome: total && accepted_count.positive? ? decimal((total / accepted_count).round(6)) : nil
        }
      end
    end

    def achievements(accepted_work_orders:, qa_accepted:, regressions:, accuracy:, reviewed:, authored:)
      earned = []
      acceptance_time = ->(work_order) { @accepted_at[work_order.id] || work_order.updated_at }
      work_order_refs = ->(list) { list.map { { kind: "work_order", id: _1.id, key: _1.key } } }
      episode_refs = ->(list) { list.map { { kind: "experience_episode", id: _1.id, key: @work_orders[_1.work_order_id]&.key } } }

      earned << achievement("first_accepted_outcome", acceptance_time.call(accepted_work_orders[0]), work_order_refs.call(accepted_work_orders.first(1))) if accepted_work_orders.size >= 1
      earned << achievement("five_accepted_outcomes", acceptance_time.call(accepted_work_orders[4]), work_order_refs.call(accepted_work_orders.first(5))) if accepted_work_orders.size >= 5
      if qa_accepted.size >= 3 && regressions.empty?
        earned << achievement("clean_delivery", qa_accepted[2].recorded_at, episode_refs.call(qa_accepted.first(3)))
      end
      first_time = accepted_work_orders.select { @rework_by_work_order.fetch(_1.id, 0).zero? }
      earned << achievement("first_time_right", acceptance_time.call(first_time[2]), work_order_refs.call(first_time.first(3))) if first_time.size >= 3
      if accuracy[:assessed_effects] >= 5 && accuracy[:precision].to_f >= 0.8 && !accuracy[:recall].nil? && accuracy[:recall] >= 0.8
        earned << achievement("calibrated_forecaster", authored.last.recorded_at, episode_refs.call(authored.last(5)))
      end
      earned << achievement("independent_verifier", reviewed[2].recorded_at, episode_refs.call(reviewed.first(3))) if reviewed.size >= 3
      earned
    end

    def achievement(key, earned_at, evidence)
      title, description = ACHIEVEMENTS.fetch(key)
      { key:, title:, description:, earned_at: earned_at&.utc&.iso8601, evidence: evidence.first(EVIDENCE_LIMIT) }
    end

    def decimal(value)
      return "0" if value.zero?

      value.to_s("F").sub(/(\.[0-9]*[1-9])0+\z/, '\1').sub(/\.0+\z/, "")
    end
  end
end
