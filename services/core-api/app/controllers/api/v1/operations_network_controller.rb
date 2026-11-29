module Api
  module V1
    # Operations Network read endpoints (ADR-0026): bounded graph projections,
    # Work Order execution traces, root-cause investigation material and
    # organization change history. Everything is read from persisted records
    # through the owning contexts' policy scopes; detail endpoints return 404
    # for Work Orders the principal cannot see.
    class OperationsNetworkController < BaseController
      class InvalidParameter < StandardError; end

      WORK_ORDER_INCLUDES = %i[company requesting_company responsible_org_unit responsible_agent].freeze

      rescue_from InvalidParameter do |error|
        render_problem(:unprocessable_content, "invalid-parameters", "Invalid request parameters", detail: error.message)
      end

      def work_graph
        authorize :operations_network, :show?
        scope = policy_scope(WorkManagement::WorkOrder)
        root = params[:root].present? ? scope.find_by!(key: params[:root]) : nil
        unless root
          scope = filter_by_company(scope)
          scope = scope.where(state: state_filter) if params[:state].present?
        end

        graph = OperationsNetwork::WorkGraph.build(
          scope:,
          root:,
          depth: integer_param(:depth, default: OperationsNetwork::WorkGraph::DEFAULT_DEPTH, min: 1, max: OperationsNetwork::WorkGraph::MAX_DEPTH),
          limit: integer_param(:limit, default: OperationsNetwork::WorkGraph::DEFAULT_LIMIT, min: 1, max: OperationsNetwork::WorkGraph::MAX_LIMIT)
        )
        render json: { data: graph }
      end

      def interaction_graph
        authorize :operations_network, :show?
        scope = filter_by_company(policy_scope(WorkManagement::WorkOrder))
        scope = scope.where(id: focus_work_order.id) if params[:work_order].present?

        graph = OperationsNetwork::InteractionGraph.build(
          enterprise: current_principal.enterprise,
          work_order_scope: scope,
          episode_scope: policy_scope(::Experience::Episode),
          since: time_param(:since),
          until_time: time_param(:until),
          limit: integer_param(:limit, default: OperationsNetwork::InteractionGraph::DEFAULT_LIMIT, min: 1, max: OperationsNetwork::InteractionGraph::MAX_LIMIT)
        )
        render json: { data: graph }
      end

      def experience_graph
        authorize :operations_network, :show?
        work_orders = filter_by_company(policy_scope(WorkManagement::WorkOrder))
        runs = policy_scope(Execution::AgentRun).where(work_order_id: work_orders.select(:id))

        graph = OperationsNetwork::ExperienceGraph.build(
          enterprise: current_principal.enterprise,
          work_order_scope: work_orders,
          episode_scope: filter_by_company(policy_scope(::Experience::Episode)),
          lesson_scope: filter_by_company(policy_scope(::Experience::Lesson)),
          run_scope: runs,
          prediction_scope: ::Experience::ImpactPrediction.where(enterprise: current_principal.enterprise, agent_run_id: runs.select(:id)),
          focus: params[:work_order].present? ? focus_work_order : nil,
          limit: integer_param(:limit, default: OperationsNetwork::ExperienceGraph::DEFAULT_LIMIT, min: 1, max: OperationsNetwork::ExperienceGraph::MAX_LIMIT)
        )
        render json: { data: graph }
      end

      def trace
        work_order = find_work_order
        trace = OperationsNetwork::WorkOrderTrace.new(
          work_order:,
          episode_scope: policy_scope(::Experience::Episode),
          staleness_threshold_seconds: integer_param(:staleness_threshold_seconds, default: 120, min: 5, max: 86_400)
        )
        document = trace.build
        render json: {
          data: {
            work_order: OperationsSerializer.work_order_summary(work_order),
            runs: trace.runs.map { OperationsSerializer.agent_run_summary(_1) }
          }.merge(document)
        }
      end

      def investigation
        work_order = find_work_order
        document = OperationsNetwork::Investigation.build(
          work_order:,
          episode_scope: policy_scope(::Experience::Episode),
          lesson_scope: policy_scope(::Experience::Lesson)
        )
        render json: { data: { work_order: OperationsSerializer.work_order_summary(work_order) }.merge(document) }
      end

      def organization_changes
        authorize :operations_network, :show?
        from = time_param(:from)
        to = time_param(:to, end_of_day: true)
        raise InvalidParameter, "from must not be after to" if from && to && from > to

        company = nil
        if params[:company].present?
          company = visibility.companies.find_by(key: params[:company])
          raise InvalidParameter, "Unknown company '#{params[:company]}'" unless company
        end

        changes = OperationsNetwork::OrganizationChanges.new(visibility:, from:, to:, company:)
        page = integer_param(:page, default: 1, min: 1, max: 1_000_000)
        per_page = integer_param(:per_page, default: OperationsNetwork::OrganizationChanges::DEFAULT_PER_PAGE, min: 1,
                                            max: OperationsNetwork::OrganizationChanges::MAX_PER_PAGE)
        scope = changes.scope
        total = scope.count
        events = scope.order(:occurred_at, :id).offset((page - 1) * per_page).limit(per_page)

        render json: {
          data: events.map { OperationsNetworkSerializer.organization_change(_1) },
          meta: {
            page:, per_page:, total:,
            from: from&.utc&.iso8601, to: to&.utc&.iso8601,
            counts_by_change_type: changes.counts_by_change_type
          }
        }
      end

      private

      def find_work_order
        work_order = policy_scope(WorkManagement::WorkOrder).includes(WORK_ORDER_INCLUDES).find_by!(key: params[:key])
        authorize work_order, :show?
        work_order
      end

      def focus_work_order
        @focus_work_order ||= policy_scope(WorkManagement::WorkOrder).includes(WORK_ORDER_INCLUDES).find_by!(key: params[:work_order])
      end

      def filter_by_company(scope)
        return scope if params[:company].blank?

        scope.where(company_id: visibility.companies.where(key: params[:company]).select(:id))
      end

      def state_filter
        states = params[:state].to_s.split(",").map(&:strip).reject(&:empty?)
        invalid = states - WorkManagement::WorkOrder::STATES
        raise InvalidParameter, "Unknown Work Order state(s): #{invalid.join(', ')}" if invalid.any?

        states
      end

      def integer_param(name, default:, min:, max:)
        return default if params[name].blank?

        value = Integer(params[name].to_s, 10)
        raise InvalidParameter, "#{name} must be between #{min} and #{max}" unless value.between?(min, max)

        value
      rescue ArgumentError
        raise InvalidParameter, "#{name} must be an integer"
      end

      # Accepts an ISO 8601 timestamp or a calendar date (the start of that
      # day, or its end when end_of_day is set) in UTC.
      def time_param(name, end_of_day: false)
        raw = params[name].to_s.strip
        return nil if raw.empty?

        if raw.match?(/\A\d{4}-\d{2}-\d{2}\z/)
          date = Date.iso8601(raw)
          end_of_day ? date.in_time_zone("UTC").end_of_day : date.in_time_zone("UTC")
        else
          Time.iso8601(raw)
        end
      rescue ArgumentError, Date::Error
        raise InvalidParameter, "#{name} must be an ISO 8601 date or timestamp"
      end
    end
  end
end
