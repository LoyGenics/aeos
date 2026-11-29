module OperationsNetwork
  # Shared building blocks for the Operations Network graph projections
  # (ADR-0026). Every node stands for one persisted record and every edge lists
  # the persisted records it was derived from (`evidence`), so nothing in a
  # graph exists without a row behind it.
  module Graph
    EVIDENCE_PER_EDGE = 25

    module_function

    def iso(time)
      time&.utc&.change(usec: 0)&.iso8601
    end

    def evidence(record_type, record_id, occurred_at: nil)
      { "record_type" => record_type, "record_id" => record_id, "occurred_at" => iso(occurred_at) }
    end

    def work_order_node_id(id) = "work_order:#{id}"
    def agent_node_id(id) = "agent:#{id}"
    def company_node_id(id) = "company:#{id}"
    def episode_node_id(id) = "episode:#{id}"
    def lesson_node_id(id) = "lesson:#{id}"
    def prediction_node_id(id) = "impact_prediction:#{id}"

    def work_order_node(work_order)
      {
        "id" => work_order_node_id(work_order.id),
        "type" => "work_order",
        "record_id" => work_order.id,
        "key" => work_order.key,
        "label" => work_order.title,
        "company_key" => work_order.company.key,
        "state" => work_order.state,
        "attributes" => {
          "risk_classification" => work_order.risk_classification,
          "delegation_depth" => work_order.delegation_depth,
          "responsible_agent_handle" => work_order.responsible_agent&.handle,
          "updated_at" => iso(work_order.updated_at)
        }
      }
    end

    def company_node(company)
      {
        "id" => company_node_id(company.id),
        "type" => "company",
        "record_id" => company.id,
        "key" => company.key,
        "label" => company.name,
        "company_key" => company.key,
        "state" => company.lifecycle_state,
        "attributes" => { "kind" => company.kind }
      }
    end

    # Agent nodes carry the agent's current primary position (company, unit,
    # role) so the UI can link to the agent page and the Living World.
    def agent_nodes(enterprise, agent_ids)
      return {} if agent_ids.empty?

      Workforce::Agent.where(enterprise:, id: agent_ids.uniq)
                      .includes(primary_position: [ :role, { org_unit: :company } ])
                      .to_h do |agent|
        position = agent.primary_position
        node = {
          "id" => agent_node_id(agent.id),
          "type" => "agent",
          "record_id" => agent.id,
          "key" => agent.handle,
          "label" => agent.display_name,
          "company_key" => position&.org_unit&.company&.key,
          "state" => agent.status,
          "attributes" => {
            "role_key" => position&.role&.key,
            "org_unit_key" => position&.org_unit&.key
          }
        }
        [ agent.id, node ]
      end
    end

    def document(graph:, nodes:, edges:, limits:, truncated:, now:)
      {
        "graph" => graph,
        "generated_at" => iso(now),
        "nodes" => nodes,
        "edges" => edges,
        "limits" => limits,
        "truncated" => truncated
      }
    end

    # Collects edges, merging repeated (type, source, target) observations into
    # one edge with a count, the latest occurrence and up to
    # EVIDENCE_PER_EDGE evidence references.
    class EdgeSet
      def initialize
        @edges = {}
      end

      def add(type:, source:, target:, label:, evidence:, occurred_at: nil, evidence_level: nil, active: nil, attributes: {})
        key = [ type, source, target ]
        edge = @edges[key] ||= {
          "id" => "#{type}:#{source}->#{target}",
          "type" => type,
          "source" => source,
          "target" => target,
          "label" => label,
          "count" => 0,
          "occurred_at" => nil,
          "evidence_level" => evidence_level,
          "active" => active,
          "evidence" => [],
          "evidence_truncated" => false,
          "attributes" => {}
        }
        edge["count"] += 1
        time = Graph.iso(occurred_at)
        edge["occurred_at"] = time if time && (edge["occurred_at"].nil? || time > edge["occurred_at"])
        edge["active"] = true if active == true
        edge["attributes"] = edge["attributes"].merge(attributes.compact.transform_keys(&:to_s))
        Array(evidence).each do |item|
          next if edge["evidence"].include?(item)

          if edge["evidence"].size < EVIDENCE_PER_EDGE
            edge["evidence"] << item
          else
            edge["evidence_truncated"] = true
          end
        end
        edge
      end

      def to_a
        @edges.values
      end

      def size
        @edges.size
      end
    end
  end
end
