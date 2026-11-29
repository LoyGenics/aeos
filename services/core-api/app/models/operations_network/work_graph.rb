module OperationsNetwork
  # Work Dependency Graph (ADR-0026): Work Orders as nodes; edges only from
  # persisted records — `parent_work_order_id` (parent_of), active
  # `work_order_dependencies` edges (blocks / informs; authoritative per
  # ADR-0025 §5 — the `work_orders.dependencies` input is never read) and
  # `requesting_company_id` (requested, cross-company work). Bounded by a node
  # limit and, around a root Work Order, by a traversal depth.
  class WorkGraph
    DEFAULT_LIMIT = 200
    MAX_LIMIT = 500
    DEFAULT_DEPTH = 2
    MAX_DEPTH = 5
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

      dependency_edges(included.keys).each do |edge|
        dependency = included[edge.depends_on_work_order_id]
        wo = included[edge.work_order_id]
        edges.add(
          type: edge.kind, source: Graph.work_order_node_id(dependency.id), target: Graph.work_order_node_id(wo.id),
          label: "#{wo.key} depends on #{dependency.key} (#{edge.kind})",
          evidence: [ Graph.evidence("work_order_dependency", edge.id, occurred_at: edge.created_at) ], occurred_at: edge.created_at
        )
      end

      included.each_value do |wo|
        if wo.parent_work_order_id && included.key?(wo.parent_work_order_id)
          parent = included[wo.parent_work_order_id]
          edges.add(
            type: "parent_of", source: Graph.work_order_node_id(parent.id), target: Graph.work_order_node_id(wo.id),
            label: "#{parent.key} is the parent of #{wo.key}",
            evidence: [ Graph.evidence("work_order", wo.id, occurred_at: wo.created_at) ], occurred_at: wo.created_at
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
        linked_ids = (frontier_records.filter_map(&:parent_work_order_id) + dependency_neighbour_ids(frontier)).uniq
        neighbours = @scope.where("work_orders.id IN (?) OR work_orders.parent_work_order_id IN (?)", linked_ids.presence || [ nil ], frontier).to_a
        fresh = neighbours.uniq(&:id).reject { included.key?(_1.id) }.sort_by { [ -_1.updated_at.to_f, _1.id ] }

        room = @limit - included.size
        truncated ||= fresh.size > room
        added = fresh.first([ room, 0 ].max)
        added.each { included[_1.id] = _1 }
        frontier = added.map(&:id)
      end

      [ included, truncated ]
    end

    # Active dependency edges between Work Orders that are both in the graph.
    def dependency_edges(ids)
      return [] if ids.empty?

      WorkManagement::WorkOrderDependency.active.where(work_order_id: ids, depends_on_work_order_id: ids).order(:created_at, :id).to_a
    end

    # Work Orders linked to the given ones by an active dependency edge, either
    # way (the traversal still keeps only visible ones through @scope).
    def dependency_neighbour_ids(ids)
      edges = WorkManagement::WorkOrderDependency.active
      (edges.where(work_order_id: ids).pluck(:depends_on_work_order_id) + edges.where(depends_on_work_order_id: ids).pluck(:work_order_id)).uniq
    end
  end
end
