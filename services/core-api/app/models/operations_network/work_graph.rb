module OperationsNetwork
  # Work Dependency Graph (ADR-0026): Work Orders as nodes; edges only from
  # persisted fields — `parent_work_order_id` (parent_of), declared
  # `dependencies` entries (blocks / informs) and `requesting_company_id`
  # (requested, cross-company work). Bounded by a node limit and, around a
  # root Work Order, by a traversal depth.
  class WorkGraph
    DEFAULT_LIMIT = 200
    MAX_LIMIT = 500
    DEFAULT_DEPTH = 2
    MAX_DEPTH = 5
    DEPENDENCY_TYPES = %w[blocks informs].freeze
    UUID_FORMAT = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

    def self.build(...) = new(...).build

    # scope: the Work Orders the principal may see (already filtered for the
    # overview mode); root: a visible Work Order to traverse from.
    def initialize(scope:, root: nil, depth: DEFAULT_DEPTH, limit: DEFAULT_LIMIT, now: Time.current)
      @scope = scope.includes(:company, :requesting_company, :responsible_agent)
      @root = root
      @depth = depth.clamp(1, MAX_DEPTH)
      @limit = limit.clamp(1, MAX_LIMIT)
      @now = now
    end

    def build
      included, truncated = @root ? traverse : overview
      nodes = included.values.map { Graph.work_order_node(_1) }
      edges = Graph::EdgeSet.new

      included.each_value do |wo|
        if wo.parent_work_order_id && included.key?(wo.parent_work_order_id)
          parent = included[wo.parent_work_order_id]
          edges.add(
            type: "parent_of", source: Graph.work_order_node_id(parent.id), target: Graph.work_order_node_id(wo.id),
            label: "#{parent.key} is the parent of #{wo.key}",
            evidence: [ Graph.evidence("work_order", wo.id, occurred_at: wo.created_at) ], occurred_at: wo.created_at
          )
        end

        declared_dependencies(wo).each do |dependency_id, type|
          next unless included.key?(dependency_id)

          dependency = included[dependency_id]
          edges.add(
            type:, source: Graph.work_order_node_id(dependency.id), target: Graph.work_order_node_id(wo.id),
            label: "#{dependency.key} #{type} #{wo.key} (declared dependency)",
            evidence: [ Graph.evidence("work_order", wo.id, occurred_at: wo.updated_at) ], occurred_at: wo.updated_at
          )
        end
      end

      company_nodes = {}
      included.each_value do |wo|
        requester = wo.requesting_company
        next if requester.nil? || requester.id == wo.company_id

        company_nodes[requester.id] ||= Graph.company_node(requester)
        edges.add(
          type: "requested", source: Graph.company_node_id(requester.id), target: Graph.work_order_node_id(wo.id),
          label: "#{requester.short_name} requested #{wo.key} from #{wo.company.short_name}",
          evidence: [ Graph.evidence("work_order", wo.id, occurred_at: wo.created_at) ], occurred_at: wo.created_at
        )
      end

      Graph.document(
        graph: "work",
        nodes: nodes + company_nodes.values,
        edges: edges.to_a,
        limits: { "max_nodes" => @limit, "depth" => @root ? @depth : nil, "root_work_order_key" => @root&.key },
        truncated:,
        now: @now
      )
    end

    private

    def overview
      records = @scope.order(updated_at: :desc, id: :desc).limit(@limit + 1).to_a
      [ records.first(@limit).index_by(&:id), records.size > @limit ]
    end

    def traverse
      included = { @root.id => @root }
      frontier = [ @root.id ]
      truncated = false

      @depth.times do
        break if frontier.empty?

        frontier_records = included.values_at(*frontier)
        linked_ids = frontier_records.flat_map { |wo| declared_dependencies(wo).map(&:first) + [ wo.parent_work_order_id ] }.compact.uniq
        neighbours = @scope.where("work_orders.id IN (?) OR work_orders.parent_work_order_id IN (?)", linked_ids.presence || [ nil ], frontier).to_a
        neighbours += dependents_of(frontier)
        fresh = neighbours.uniq(&:id).reject { included.key?(_1.id) }.sort_by { [ -_1.updated_at.to_f, _1.id ] }

        room = @limit - included.size
        truncated ||= fresh.size > room
        added = fresh.first([ room, 0 ].max)
        added.each { included[_1.id] = _1 }
        frontier = added.map(&:id)
      end

      [ included, truncated ]
    end

    # Work Orders whose declared `dependencies` name one of the given ids.
    def dependents_of(ids)
      return [] if ids.empty?

      @scope.where(<<~SQL.squish, ids).to_a
        CASE WHEN jsonb_typeof(work_orders.dependencies) = 'array'
        THEN EXISTS (
          SELECT 1 FROM jsonb_array_elements(work_orders.dependencies) AS dependency
          WHERE dependency->>'work_order_id' IN (?)
        )
        ELSE false END
      SQL
    end

    def declared_dependencies(work_order)
      Array(work_order.dependencies).filter_map do |entry|
        next unless entry.is_a?(Hash)

        id = entry["work_order_id"]
        type = entry["type"]
        [ id, type ] if id.is_a?(String) && UUID_FORMAT.match?(id) && DEPENDENCY_TYPES.include?(type)
      end
    end
  end
end
