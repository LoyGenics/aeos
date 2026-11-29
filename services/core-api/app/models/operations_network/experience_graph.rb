module OperationsNetwork
  # Experience Graph (ADR-0026): episodes, lessons, Work Orders and sealed
  # impact predictions, linked only through persisted references:
  #
  # - episode_of: experience_episodes.work_order_id;
  # - distilled_into: experience_lessons.source_episode_id;
  # - retrieved_for: an agent run's context packet listed the lesson or episode
  #   in `experience_decision.selected_refs` (it was put in the context; that
  #   alone says nothing about whether it helped);
  # - predicted_for: impact_predictions.work_order_id;
  # - supersedes: impact_predictions.supersedes_prediction_id;
  # - assessed_in: an episode's prediction_assessments refer to the prediction
  #   (counts by recorded result: materialized, partially, not materialized).
  #
  # - supplied_to: an episode's `applied_experience` (ADR-0019) pins the lesson
  #   or episode as supplied to the model input of one of its executions; the
  #   episode's outcome is shown next to it, which is a count, not a cause.
  #
  # Statuses and evidence levels are copied as recorded, never recomputed.
  class ExperienceGraph
    DEFAULT_LIMIT = 200
    MAX_LIMIT = 500
    MAX_RETRIEVING_RUNS = 500
    ASSESSMENT_RESULTS = %w[materialized partially_materialized not_materialized].freeze
    RELATION_LEVELS = %w[observation hypothesis supported refuted inconclusive].freeze

    def self.build(...) = new(...).build

    def initialize(enterprise:, work_order_scope:, episode_scope:, lesson_scope:, run_scope:, prediction_scope:, focus: nil, limit: DEFAULT_LIMIT, now: Time.current)
      @enterprise = enterprise
      @work_order_scope = work_order_scope
      @episode_scope = episode_scope
      @lesson_scope = lesson_scope
      @run_scope = run_scope
      @prediction_scope = prediction_scope
      @focus = focus
      @limit = limit.clamp(1, MAX_LIMIT)
      @now = now
      @nodes = {}
      @truncated = false
    end

    def build
      edges = Graph::EdgeSet.new
      work_orders = {}
      episodes = load_episodes
      episodes.each { add_node(episode_node(_1)) }

      lessons = load_lessons(episodes)
      lessons.each { add_node(lesson_node(_1)) }

      episode_work_order_ids = episodes.filter_map(&:work_order_id)
      episode_work_order_ids << @focus.id if @focus
      @work_order_scope.where(id: episode_work_order_ids.uniq).includes(:company, :responsible_agent).find_each do |wo|
        work_orders[wo.id] = wo if add_node(Graph.work_order_node(wo))
      end

      add_retrievals(edges, work_orders)
      add_supplied_experience(edges, episodes)

      episodes.each do |episode|
        next unless node?(Graph.episode_node_id(episode.id))
        next unless episode.work_order_id && node?(Graph.work_order_node_id(episode.work_order_id))

        edges.add(
          type: "episode_of", source: Graph.episode_node_id(episode.id), target: Graph.work_order_node_id(episode.work_order_id),
          label: "Episode recorded for #{work_orders[episode.work_order_id]&.key}",
          evidence: [ Graph.evidence("experience_episode", episode.id, occurred_at: episode.recorded_at) ],
          occurred_at: episode.recorded_at
        )
      end

      sources = lesson_sources(lessons)
      lessons.each do |lesson|
        next unless node?(Graph.lesson_node_id(lesson.id))

        sources.fetch(lesson.id, []).each do |episode_id|
          next unless node?(Graph.episode_node_id(episode_id))

          edges.add(
            type: "distilled_into", source: Graph.episode_node_id(episode_id), target: Graph.lesson_node_id(lesson.id),
            label: "Lesson #{lesson.key} v#{lesson.version} names this episode as a source",
            evidence: [ Graph.evidence("experience_lesson", lesson.id, occurred_at: lesson.created_at) ],
            occurred_at: lesson.created_at, evidence_level: lesson.evidence_level
          )
        end
      end

      add_predictions(edges, work_orders.keys, episodes)

      Graph.document(
        graph: "experience",
        nodes: @nodes.values,
        edges: edges.to_a,
        limits: { "max_nodes" => @limit, "focus_work_order_key" => @focus&.key },
        truncated: @truncated,
        now: @now
      )
    end

    private

    def add_node(node)
      return true if @nodes.key?(node["id"])

      if @nodes.size >= @limit
        @truncated = true
        return false
      end
      @nodes[node["id"]] = node
      true
    end

    def node?(id) = @nodes.key?(id)

    def load_episodes
      scope = @focus ? @episode_scope.where(work_order_id: @focus.id) : @episode_scope
      records = scope.order(recorded_at: :desc, id: :desc).limit(@limit + 1).to_a
      @truncated ||= records.size > @limit
      records.first(@limit)
    end

    # Source episodes per lesson: the append-only lesson sources (ADR-0020)
    # plus the lesson's own source_episode_id.
    def lesson_sources(lessons)
      sources = lessons.to_h { [ _1.id, [ _1.source_episode_id ].compact ] }
      Experience::LessonSource.where(lesson_id: lessons.map(&:id)).pluck(:lesson_id, :episode_id).each do |lesson_id, episode_id|
        sources[lesson_id] |= [ episode_id ]
      end
      sources
    end

    def load_lessons(episodes)
      episode_ids = episodes.map(&:id)
      linked = @lesson_scope.where(source_episode_id: episode_ids)
                            .or(@lesson_scope.where(id: Experience::LessonSource.where(episode_id: episode_ids).select(:lesson_id)))
      scope = @focus ? linked : linked.or(@lesson_scope.where(source_episode_id: nil))
      records = scope.order(updated_at: :desc, id: :desc).limit(@limit + 1).to_a
      @truncated ||= records.size > @limit
      records.first(@limit)
    end

    def add_retrievals(edges, work_orders)
      runs = @run_scope.where("agent_runs.context_packet @> ?", { experience_decision: { outcome: "retrieved" } }.to_json)
      runs = runs.where(work_order_id: @focus.id) if @focus
      runs = runs.includes(work_order: %i[company responsible_agent]).order(created_at: :desc).limit(MAX_RETRIEVING_RUNS + 1).to_a
      @truncated ||= runs.size > MAX_RETRIEVING_RUNS
      runs = runs.first(MAX_RETRIEVING_RUNS)

      refs = runs.flat_map { |run| selected_refs(run).map { [ run, _1 ] } }
      lessons, episodes = resolve_refs(refs.map(&:last))

      refs.each do |run, ref|
        record = ref["kind"] == "lesson" ? lessons[ref["id"]] : episodes[ref["id"]]
        next unless record

        source_node = ref["kind"] == "lesson" ? lesson_node(record) : episode_node(record)
        next unless add_node(source_node)

        # A visible run always belongs to a visible Work Order (same company).
        wo = run.work_order
        next unless work_orders.key?(wo.id) || add_node(Graph.work_order_node(wo))

        work_orders[wo.id] ||= wo
        edges.add(
          type: "retrieved_for", source: source_node["id"], target: Graph.work_order_node_id(wo.id),
          label: "Selected into the context packet of a run on #{wo.key} (retrieval, not proof of use)",
          evidence: [ Graph.evidence("agent_run", run.id, occurred_at: run.started_at || run.created_at) ],
          occurred_at: run.started_at || run.created_at,
          attributes: { "disclosure_level" => ref["disclosure_level"], "version" => ref["version"] }
        )
      end
    end

    def add_supplied_experience(edges, episodes)
      supplied = episodes.flat_map do |episode|
        Array(episode.payload["applied_experience"]).select { _1.is_a?(Hash) }.flat_map do |applied|
          experience_refs(applied["refs"]).map { [ episode, applied, _1 ] }
        end
      end
      return if supplied.empty?

      lessons, episodes_by_ref = resolve_refs(supplied.map(&:last))
      supplied.each do |episode, applied, ref|
        next unless node?(Graph.episode_node_id(episode.id))

        record = ref["kind"] == "lesson" ? lessons[ref["id"]] : episodes_by_ref[ref["id"]]
        next unless record

        source_node = ref["kind"] == "lesson" ? lesson_node(record) : episode_node(record)
        next unless add_node(source_node)

        edges.add(
          type: "supplied_to", source: source_node["id"], target: Graph.episode_node_id(episode.id),
          label: "Supplied to the model input of a run in this episode (outcome #{episode.outcome_status}; a count, not a cause)",
          evidence: [ Graph.evidence("experience_episode", episode.id, occurred_at: episode.recorded_at) ],
          occurred_at: episode.recorded_at,
          attributes: {
            "outcome_status" => episode.outcome_status, "memory_mode" => applied["memory_mode"],
            "version" => ref["version"], "disclosure_level" => ref["disclosure_level"]
          }
        )
      end
    end

    def resolve_refs(refs)
      lesson_ids = refs.filter_map { _1["id"] if _1["kind"] == "lesson" }.uniq
      episode_ids = refs.filter_map { _1["id"] if _1["kind"] == "episode" }.uniq
      lessons = @lesson_scope.where(id: lesson_ids).index_by(&:id)
      episodes = {}
      @episode_scope.where(episode_id: episode_ids).or(@episode_scope.where(id: episode_ids)).find_each do |episode|
        episodes[episode.episode_id] = episode
        episodes[episode.id] = episode
      end
      [ lessons, episodes ]
    end

    def experience_refs(refs)
      Array(refs).select do |ref|
        ref.is_a?(Hash) && %w[lesson episode].include?(ref["kind"]) && WorkGraph::UUID_FORMAT.match?(ref["id"].to_s)
      end
    end

    def selected_refs(run)
      experience_refs(run.context_packet.dig("experience_decision", "selected_refs"))
    end

    def add_predictions(edges, work_order_ids, episodes)
      return if work_order_ids.empty?

      predictions = @prediction_scope.where(work_order_id: work_order_ids).order(received_at: :desc).limit(@limit + 1).to_a
      @truncated ||= predictions.size > @limit
      by_prediction_id = {}
      predictions.first(@limit).each do |prediction|
        next unless add_node(prediction_node(prediction))

        by_prediction_id[prediction.prediction_id] = prediction
        edges.add(
          type: "predicted_for", source: Graph.prediction_node_id(prediction.id), target: Graph.work_order_node_id(prediction.work_order_id),
          label: "Sealed impact prediction received before the first change",
          evidence: [ Graph.evidence("impact_prediction", prediction.id, occurred_at: prediction.received_at) ],
          occurred_at: prediction.received_at
        )
      end

      by_prediction_id.each_value do |prediction|
        superseded = by_prediction_id[prediction.supersedes_prediction_id]
        next unless superseded

        edges.add(
          type: "supersedes", source: Graph.prediction_node_id(prediction.id), target: Graph.prediction_node_id(superseded.id),
          label: "Correction recorded as a new sealed prediction",
          evidence: [ Graph.evidence("impact_prediction", prediction.id, occurred_at: prediction.received_at) ],
          occurred_at: prediction.received_at
        )
      end

      episodes.each do |episode|
        next unless node?(Graph.episode_node_id(episode.id))

        assessment_counts(episode).each do |prediction_id, counts|
          prediction = by_prediction_id[prediction_id]
          next unless prediction

          edges.add(
            type: "assessed_in", source: Graph.prediction_node_id(prediction.id), target: Graph.episode_node_id(episode.id),
            label: "Predicted effects assessed in the episode (results as recorded)",
            evidence: [ Graph.evidence("experience_episode", episode.id, occurred_at: episode.recorded_at) ],
            occurred_at: episode.recorded_at,
            attributes: counts
          )
        end
      end
    end

    def assessment_counts(episode)
      Array(episode.payload["prediction_assessments"]).each_with_object({}) do |assessment, acc|
        next unless assessment.is_a?(Hash) && ASSESSMENT_RESULTS.include?(assessment["result"])

        prediction_id = assessment["ref"].to_s.split("#", 2).first
        counts = acc[prediction_id] ||= ASSESSMENT_RESULTS.index_with(0)
        counts[assessment["result"]] += 1
      end
    end

    def episode_node(episode)
      payload = episode.payload
      relations = Array(payload["relations"]).select { _1.is_a?(Hash) }
      level_counts = RELATION_LEVELS.index_with { |level| relations.count { _1["evidence_level"] == level } }
      unpredicted = Array(payload["prediction_assessments"]).count { _1.is_a?(Hash) && _1["result"] == "unpredicted" }
      {
        "id" => Graph.episode_node_id(episode.id),
        "type" => "episode",
        "record_id" => episode.id,
        "key" => episode.episode_id,
        "label" => "Episode #{episode.episode_id.first(8)} (#{episode.outcome_status})",
        "company_key" => payload.dig("scope", "company_key"),
        "state" => episode.outcome_status,
        "attributes" => {
          "data_origin" => episode.data_origin,
          "governing_risk" => episode.governing_risk,
          "recorded_at" => Graph.iso(episode.recorded_at),
          "verified_by" => payload.dig("outcome", "verified_by"),
          "regressions" => Array(payload["regressions"]).size,
          "unpredicted_consequences" => unpredicted
        }.merge(level_counts.transform_keys { "relations_#{_1}" })
      }
    end

    def lesson_node(lesson)
      {
        "id" => Graph.lesson_node_id(lesson.id),
        "type" => "lesson",
        "record_id" => lesson.id,
        "key" => lesson.key,
        "label" => lesson.title,
        "company_key" => nil,
        "state" => lesson.status,
        "attributes" => {
          "evidence_level" => lesson.evidence_level,
          "distillation_level" => lesson.distillation_level,
          "version" => lesson.version,
          "updated_at" => Graph.iso(lesson.updated_at)
        }
      }
    end

    def prediction_node(prediction)
      payload = prediction.payload
      {
        "id" => Graph.prediction_node_id(prediction.id),
        "type" => "impact_prediction",
        "record_id" => prediction.id,
        "key" => prediction.prediction_id,
        "label" => "Prediction #{prediction.prediction_id.first(8)} (#{prediction.risk_level} risk, #{prediction.depth})",
        "company_key" => payload.dig("scope", "company_key"),
        "state" => prediction.supersedes_prediction_id ? "supersedes_earlier" : "sealed",
        "attributes" => {
          "risk_level" => prediction.risk_level,
          "depth" => prediction.depth,
          "received_at" => Graph.iso(prediction.received_at),
          "recorded_at" => Graph.iso(prediction.recorded_at),
          "predicted_effects" => Array(payload["predicted_effects"]).size,
          "digest" => prediction.digest
        }
      }
    end
  end
end
