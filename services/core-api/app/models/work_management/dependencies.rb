module WorkManagement
  # Application service for Work Order dependency edges (ADR-0025): adds edges
  # after proving they close no cycle, retires them with a reason, and answers
  # which blocking dependencies are still unmet. The enterprise's dependency
  # graph is changed under a transaction-scoped advisory lock so two concurrent
  # additions cannot form a cycle together.
  module Dependencies
    class Error < StandardError; end

    SATISFIED_STATES = %w[accepted delivered].freeze
    CLOSED_STATES = %w[delivered rejected cancelled].freeze
    GATED_EVENTS = %w[enqueue start].freeze

    module_function

    # Returns [edge, created]. Re-adding an active edge of the same kind is a no-op.
    # visible_company_ids (nil = all): a cycle is checked over the whole graph, but
    # the error names only Work Orders the caller can see (ADR-0004).
    def add!(work_order:, depends_on:, actor:, origin:, kind: "blocks", visible_company_ids: nil)
      kind = kind.to_s
      raise Error, "kind must be one of #{WorkOrderDependency::KINDS.join(', ')}" unless WorkOrderDependency::KINDS.include?(kind)
      raise Error, "a work order cannot depend on itself" if work_order.id == depends_on.id
      raise Error, "dependencies must stay within one enterprise" unless work_order.enterprise_id == depends_on.enterprise_id

      WorkOrderDependency.transaction do
        lock_graph!(work_order.enterprise_id)
        existing = WorkOrderDependency.active.find_by(work_order_id: work_order.id, depends_on_work_order_id: depends_on.id)
        if existing
          raise Error, "#{work_order.key} already #{existing.kind} on #{depends_on.key}" unless existing.kind == kind

          return [ existing, false ]
        end
        if CLOSED_STATES.include?(work_order.reload.state)
          raise Error, "#{work_order.key} is #{work_order.state}; dependencies can only be added to open work orders"
        end
        if (path = path_between(enterprise_id: work_order.enterprise_id, from_id: depends_on.id, to_id: work_order.id))
          chain_ids = [ work_order.id, depends_on.id ] + path
          keys = WorkOrder.where(id: chain_ids).pluck(:id, :key, :company_id).to_h do |id, key, company_id|
            [ id, visible_company_ids.nil? || visible_company_ids.include?(company_id) ? key : "(a Work Order you cannot see)" ]
          end
          chain = chain_ids.map { keys.fetch(_1) }
          raise Error, "dependency cycle: #{chain.join(' → ')} (each depends on the next)"
        end

        now = Time.current
        edge = WorkOrderDependency.create!(
          enterprise_id: work_order.enterprise_id, work_order:, depends_on:, kind:, origin: origin.to_s.first(200),
          created_by_principal_id: actor.principal_id, created_by_display: actor.display_name
        )
        Governance::AuditEvent.record!(enterprise: work_order.enterprise, action: "work_order.dependency_added", actor:, subject: work_order,
                                       data: { depends_on_key: depends_on.key, kind:, origin: edge.origin }, occurred_at: now)
        Governance::Events.publish!(
          event_type: "work_order.dependency_added", enterprise: work_order.enterprise, subject: work_order,
          company_id: work_order.company_id, work_order_id: work_order.id, actor:, occurred_at: now,
          data: { dependency_id: edge.id, work_order_id: work_order.id, work_order_key: work_order.key,
                  depends_on_work_order_id: depends_on.id, depends_on_work_order_key: depends_on.key, kind: }
        )
        [ edge, true ]
      end
    end

    def retire!(edge:, actor:, reason:)
      reason = reason.to_s.strip.first(2000)
      raise Error, "a retirement reason is required" if reason.blank?

      WorkOrderDependency.transaction do
        edge.lock!
        return edge unless edge.active?

        now = Time.current
        edge.update!(retired_at: now, retired_by_display: actor.display_name, retired_reason: reason)
        work_order = edge.work_order
        Governance::AuditEvent.record!(enterprise: work_order.enterprise, action: "work_order.dependency_retired", actor:, subject: work_order,
                                       data: { depends_on_work_order_id: edge.depends_on_work_order_id, reason: }, occurred_at: now)
        Governance::Events.publish!(
          event_type: "work_order.dependency_retired", enterprise: work_order.enterprise, subject: work_order,
          company_id: work_order.company_id, work_order_id: work_order.id, actor:, occurred_at: now,
          data: { dependency_id: edge.id, work_order_id: work_order.id, depends_on_work_order_id: edge.depends_on_work_order_id, reason: }
        )
        edge
      end
    end

    # Active `blocks` dependencies of the work order that are not accepted or delivered yet.
    def unmet_blocking(work_order)
      WorkOrderDependency.active.kind_blocks.where(work_order_id: work_order.id).includes(:depends_on)
                         .map(&:depends_on).reject { SATISFIED_STATES.include?(_1.state) }
    end

    # Ids on a depends-on path from from_id to to_id (excluding from_id, ending
    # with to_id), or nil when to_id is not reachable.
    def path_between(enterprise_id:, from_id:, to_id:)
      parents = { from_id => nil }
      frontier = [ from_id ]
      until frontier.empty?
        pairs = WorkOrderDependency.active.where(enterprise_id:, work_order_id: frontier).pluck(:work_order_id, :depends_on_work_order_id)
        frontier = []
        pairs.each do |from, to|
          next if parents.key?(to)

          parents[to] = from
          if to == to_id
            path = [ to ]
            path.unshift(parents[path.first]) while parents[path.first] && parents[path.first] != from_id
            return path
          end
          frontier << to
        end
      end
      nil
    end

    # First cycle in an adjacency map { node => [nodes it depends on] }, as a
    # closed list (first node repeated at the end), or nil when acyclic.
    def find_cycle(adjacency)
      state = {}
      stack = []
      visit = lambda do |node|
        state[node] = :visiting
        stack.push(node)
        Array(adjacency[node]).each do |dep|
          if state[dep] == :visiting
            return stack[stack.index(dep)..] + [ dep ]
          elsif state[dep].nil? && (cycle = visit.call(dep))
            return cycle
          end
        end
        stack.pop
        state[node] = :done
        nil
      end
      adjacency.each_key do |node|
        next if state[node]

        cycle = visit.call(node)
        return cycle if cycle
      end
      nil
    end

    def lock_graph!(enterprise_id)
      sql = ActiveRecord::Base.sanitize_sql_array([ "SELECT pg_advisory_xact_lock(hashtext(?))", "work_order_dependencies:#{enterprise_id}" ])
      ActiveRecord::Base.connection.execute(sql)
    end
    private_class_method :lock_graph!
  end
end
