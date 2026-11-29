module OperationsNetwork
  # Agent Interaction Graph (ADR-0026). Edges come only from persisted records:
  #
  # - handoff / review / consultation / escalation: Execution::AgentInteraction rows;
  # - ran_after: two consecutive agent runs by different agents on the same
  #   Work Order (an ordering observation, not a recorded message between them);
  # - verified: an experience episode whose outcome names an independent
  #   reviewer for the authoring agents;
  # - cross_company_request: a Work Order whose requesting company differs
  #   from its lead company.
  #
  # Only production episodes count as operational activity. The graph keeps the
  # `limit` most recent edges and reports `truncated` when it dropped any.
  class InteractionGraph
    DEFAULT_LIMIT = 300
    MAX_LIMIT = 1000
    MAX_RUNS = 2000
    MAX_EPISODES = 500
    MAX_INTERACTIONS = 2000
    AUTHOR_PARTICIPATIONS = %w[author repairer].freeze

    def self.build(...) = new(...).build

    def initialize(enterprise:, work_order_scope:, episode_scope:, since: nil, until_time: nil, limit: DEFAULT_LIMIT, now: Time.current)
      @enterprise = enterprise
      @work_order_ids = work_order_scope.select(:id)
      @work_order_scope = work_order_scope
      @episode_scope = episode_scope
      @since = since
      @until = until_time
      @limit = limit.clamp(1, MAX_LIMIT)
      @now = now
      @truncated = false
    end

    def build
      edges = Graph::EdgeSet.new
      work_order_keys = {}

      add_recorded_interactions(edges, work_order_keys)
      add_run_sequences(edges, work_order_keys)
      add_episode_verifications(edges)
      company_nodes = add_cross_company_requests(edges)

      sorted = edges.to_a.sort_by { [ _1["occurred_at"] || "", _1["id"] ] }.reverse
      @truncated ||= sorted.size > @limit
      kept = sorted.first(@limit)

      agent_ids = kept.flat_map { [ _1["source"], _1["target"] ] }.filter_map { _1.delete_prefix("agent:") if _1.start_with?("agent:") }
      agent_nodes = Graph.agent_nodes(@enterprise, agent_ids)
      used_companies = kept.flat_map { [ _1["source"], _1["target"] ] }.select { _1.start_with?("company:") }.to_set

      Graph.document(
        graph: "interaction",
        nodes: agent_nodes.values + company_nodes.values.select { used_companies.include?(_1["id"]) },
        edges: kept,
        limits: { "max_edges" => @limit, "since" => Graph.iso(@since), "until" => Graph.iso(@until) },
        truncated: @truncated,
        now: @now
      )
    end

    private

    def in_window(relation, column)
      relation = relation.where(column => @since..) if @since
      relation = relation.where(column => ..@until) if @until
      relation
    end

    def add_recorded_interactions(edges, work_order_keys)
      scope = Execution::AgentInteraction.where(enterprise: @enterprise, work_order_id: @work_order_ids).includes(:work_order)
      interactions = in_window(scope, :started_at).order(started_at: :desc).limit(MAX_INTERACTIONS + 1).to_a
      @truncated ||= interactions.size > MAX_INTERACTIONS

      interactions.first(MAX_INTERACTIONS).each do |interaction|
        work_order_keys[interaction.work_order_id] ||= interaction.work_order.key
        edges.add(
          type: interaction.kind,
          source: Graph.agent_node_id(interaction.source_agent_id),
          target: Graph.agent_node_id(interaction.target_agent_id),
          label: "#{interaction.kind.humanize} recorded on #{interaction.work_order.key}",
          evidence: [
            Graph.evidence("agent_interaction", interaction.id, occurred_at: interaction.started_at),
            Graph.evidence("outbox_event", interaction.started_event_id, occurred_at: interaction.started_at)
          ],
          occurred_at: interaction.started_at,
          active: interaction.ended_at.nil?,
          attributes: { "last_work_order_key" => interaction.work_order.key, "ended_at" => Graph.iso(interaction.ended_at) }
        )
      end
    end

    def add_run_sequences(edges, work_order_keys)
      scope = Execution::AgentRun.where(enterprise: @enterprise, work_order_id: @work_order_ids).includes(:work_order)
      runs = in_window(scope, :created_at).order(created_at: :desc).limit(MAX_RUNS + 1).to_a
      @truncated ||= runs.size > MAX_RUNS

      runs.first(MAX_RUNS).group_by(&:work_order_id).each_value do |work_order_runs|
        ordered = work_order_runs.sort_by { [ (_1.started_at || _1.created_at), _1.created_at, _1.id ] }
        ordered.each_cons(2) do |previous, following|
          next if previous.agent_id == following.agent_id

          key = work_order_keys[following.work_order_id] ||= following.work_order.key
          started = following.started_at || following.created_at
          edges.add(
            type: "ran_after",
            source: Graph.agent_node_id(previous.agent_id),
            target: Graph.agent_node_id(following.agent_id),
            label: "Run on #{key} started after this agent's run (order observed; no message recorded)",
            evidence: [
              Graph.evidence("agent_run", previous.id, occurred_at: previous.started_at || previous.created_at),
              Graph.evidence("agent_run", following.id, occurred_at: started)
            ],
            occurred_at: started,
            attributes: { "last_work_order_key" => key, "previous_run_status" => previous.status }
          )
        end
      end
    end

    def add_episode_verifications(edges)
      scope = @episode_scope.where(data_origin: "production", work_order_id: @work_order_ids)
      episodes = in_window(scope, :recorded_at).order(recorded_at: :desc).limit(MAX_EPISODES + 1).to_a
      @truncated ||= episodes.size > MAX_EPISODES
      episodes = episodes.first(MAX_EPISODES)

      handles = episodes.flat_map { |ep| Array(ep.payload["agents"]).filter_map { _1["handle"] if _1.is_a?(Hash) } }.uniq
      agent_ids_by_handle = Workforce::Agent.where(enterprise: @enterprise, handle: handles).pluck(:handle, :id).to_h

      episodes.each do |episode|
        participants = Array(episode.payload["agents"]).select { _1.is_a?(Hash) }
        reviewer_handle = episode.payload.dig("outcome", "verified_by")
        next if reviewer_handle.blank?

        reviewer_id = agent_ids_by_handle[reviewer_handle]
        next unless reviewer_id

        participants.each do |participant|
          next unless AUTHOR_PARTICIPATIONS.include?(participant["participation"])
          next if participant["handle"] == reviewer_handle

          author_id = agent_ids_by_handle[participant["handle"]]
          next unless author_id

          edges.add(
            type: "verified",
            source: Graph.agent_node_id(reviewer_id),
            target: Graph.agent_node_id(author_id),
            label: "Independent verification recorded in an experience episode (outcome #{episode.outcome_status})",
            evidence: [ Graph.evidence("experience_episode", episode.id, occurred_at: episode.recorded_at) ],
            occurred_at: episode.recorded_at,
            attributes: { "last_outcome_status" => episode.outcome_status }
          )
        end
      end
    end

    def add_cross_company_requests(edges)
      scope = @work_order_scope.where.not(requesting_company_id: nil)
                               .where("work_orders.requesting_company_id <> work_orders.company_id")
                               .includes(:company, :requesting_company)
      company_nodes = {}
      in_window(scope, :created_at).order(created_at: :desc).limit(MAX_RUNS).each do |wo|
        company_nodes[wo.company_id] ||= Graph.company_node(wo.company)
        company_nodes[wo.requesting_company_id] ||= Graph.company_node(wo.requesting_company)
        edges.add(
          type: "cross_company_request",
          source: Graph.company_node_id(wo.requesting_company_id),
          target: Graph.company_node_id(wo.company_id),
          label: "#{wo.requesting_company.short_name} requested work from #{wo.company.short_name}",
          evidence: [ Graph.evidence("work_order", wo.id, occurred_at: wo.created_at) ],
          occurred_at: wo.created_at,
          attributes: { "last_work_order_key" => wo.key }
        )
      end
      company_nodes
    end
  end
end
