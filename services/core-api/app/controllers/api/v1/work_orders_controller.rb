module Api
  module V1
    class WorkOrdersController < BaseController
      SUMMARY_INCLUDES = %i[company requesting_company responsible_org_unit responsible_agent].freeze

      rescue_from WorkManagement::Lifecycle::TransitionError do |error|
        render_problem(:unprocessable_content, "work-order-transition-invalid", "Work order transition rejected", detail: error.message)
      end
      rescue_from WorkManagement::Lifecycle::IdempotencyConflict do |error|
        render_problem(:unprocessable_content, "idempotency-key-conflict", "Idempotency key already used", detail: error.message)
      end
      rescue_from WorkManagement::Lifecycle::ClarificationRequired do |error|
        render_problem(:unprocessable_content, "work-order-clarification-required", "Business analyst questions need answers",
                       detail: error.message, errors: { clarifications: error.open_questions })
      end
      # Handlers declared later win: the Locked subclass comes after its parent.
      rescue_from WorkManagement::DataClassificationChange::Error do |error|
        render_problem(:unprocessable_content, "invalid-parameters", "Data classification change rejected", detail: error.message)
      end
      rescue_from WorkManagement::DataClassificationChange::Locked do |error|
        render_problem(:unprocessable_content, "work-order-classification-locked", "Data classification is locked", detail: error.message)
      end

      def index
        authorize WorkManagement::WorkOrder
        page, per_page = page_params
        scope = policy_scope(WorkManagement::WorkOrder)
        scope = scope.where(state: params[:state]) if params[:state].present?
        if params[:company].present?
          company_ids = Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id)
          scope = scope.where(company_id: company_ids)
        end
        if params[:org_unit].present?
          org_unit_ids = Organizations::OrgUnit.where(enterprise: current_principal.enterprise, key: params[:org_unit]).select(:id)
          scope = scope.where(responsible_org_unit_id: org_unit_ids)
        end
        total = scope.count
        work_orders = scope.includes(SUMMARY_INCLUDES).order(created_at: :desc).offset((page - 1) * per_page).limit(per_page)

        render json: {
          data: work_orders.map { OperationsSerializer.work_order_summary(_1) },
          meta: { page:, per_page:, total: }
        }
      end

      def show
        wo = policy_scope(WorkManagement::WorkOrder).includes(SUMMARY_INCLUDES).find_by!(key: params[:key])
        authorize wo

        transitions = wo.transitions.order(occurred_at: :asc)
        approvals = wo.approvals.includes(:work_order).newest_first
        agent_runs = wo.agent_runs.includes(:company, :work_order, :agent, :execution_backend).newest_first
        render json: { data: OperationsSerializer.work_order_detail(wo, transitions:, approvals:, agent_runs:) }
      end

      def create
        authorize WorkManagement::WorkOrder, :create?
        body = json_body
        company_key = body["company_key"].to_s.strip
        if company_key.blank? || body["title"].to_s.strip.blank?
          return render_problem(:unprocessable_content, "invalid-parameters", "company_key and title are required")
        end

        company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: company_key)
        unless company
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key '#{company_key}'")
        end

        authorize WorkManagement::WorkOrder.new(enterprise: current_principal.enterprise, company:), :create?

        requesting_company = nil
        if body["requesting_company_key"].present?
          requesting_company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["requesting_company_key"])
          unless requesting_company
            return render_problem(:unprocessable_content, "invalid-parameters", "Unknown requesting_company_key")
          end
        end

        responsible_org_unit = nil
        if body["responsible_org_unit_key"].present?
          responsible_org_unit = Organizations::OrgUnit.find_by(enterprise: current_principal.enterprise, company:, key: body["responsible_org_unit_key"])
          unless responsible_org_unit
            return render_problem(:unprocessable_content, "invalid-parameters", "Unknown responsible_org_unit_key in company")
          end
        end

        # Referenced agents and parent Work Orders must be visible to the principal;
        # an invisible one is reported exactly like a missing one (ADR-0004).
        responsible_agent = nil
        if body["responsible_agent_handle"].present?
          responsible_agent = policy_scope(Workforce::Agent).find_by(handle: body["responsible_agent_handle"])
          unless responsible_agent
            return render_problem(:unprocessable_content, "invalid-parameters", "Unknown responsible_agent_handle")
          end
          unless responsible_agent.current_company_ids.include?(company.id)
            return render_problem(:unprocessable_content, "invalid-parameters", "responsible_agent_handle holds no position in #{company.key}")
          end
        end

        parent_id = body["parent_work_order_id"].presence
        if parent_id && !policy_scope(WorkManagement::WorkOrder).exists?(id: parent_id.to_s)
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown parent_work_order_id")
        end

        data_classification = body["data_classification"]
        unless data_classification.nil? || WorkManagement::WorkOrder::DATA_CLASSIFICATIONS.include?(data_classification)
          return render_problem(:unprocessable_content, "invalid-parameters",
                                "data_classification must be one of #{WorkManagement::WorkOrder::DATA_CLASSIFICATIONS.join(', ')}")
        end

        attrs = {
          "key" => body["key"],
          "title" => body["title"],
          "description" => body["description"],
          "parent_work_order_id" => parent_id,
          "requesting_company_id" => requesting_company&.id,
          "responsible_org_unit_id" => responsible_org_unit&.id,
          "responsible_agent_id" => responsible_agent&.id,
          "required_capabilities" => body["required_capabilities"] || [],
          "requirements" => body["requirements"] || [],
          "acceptance_criteria" => body["acceptance_criteria"] || [],
          "deliverables" => body["deliverables"] || [],
          "dependencies" => body["dependencies"] || [],
          "budget" => body["budget"] || {},
          "risk" => body["risk"] || {},
          "approval_policy" => body["approval_policy"] || {},
          "data_classification" => data_classification,
          "deadline_at" => body["deadline_at"],
          "idempotency_key" => body["idempotency_key"]
        }

        wo, created = WorkManagement::Lifecycle.create!(
          enterprise: current_principal.enterprise,
          company:,
          requester_principal: current_principal,
          attributes: attrs,
          actor: current_actor
        )

        render json: { data: OperationsSerializer.work_order_summary(wo) }, status: created ? :created : :ok
      end

      # ADR-0040: a person changes the classification while the Work Order is draft,
      # clarifying or ready and no before_execution approval was granted.
      def data_classification
        wo = policy_scope(WorkManagement::WorkOrder).includes(SUMMARY_INCLUDES).find_by!(key: params[:key])
        authorize wo, :classify?

        body = json_body
        updated = WorkManagement::DataClassificationChange.change!(
          work_order: wo, data_classification: body["data_classification"], reason: body["reason"], actor: current_actor
        )
        render json: { data: OperationsSerializer.work_order_summary(updated) }
      end

      def transitions
        wo = policy_scope(WorkManagement::WorkOrder).includes(SUMMARY_INCLUDES).find_by!(key: params[:key])
        authorize wo, :transition?

        body = json_body
        event = body["event"].to_s.strip
        if event.blank?
          return render_problem(:unprocessable_content, "invalid-parameters", "event is required")
        end
        idempotency_key = body["idempotency_key"]
        unless idempotency_key.nil? || (idempotency_key.is_a?(String) && idempotency_key.match?(/\A[\x21-\x7e]{1,128}\z/))
          return render_problem(:unprocessable_content, "invalid-parameters", "idempotency_key must be 1 to 128 printable ASCII characters without spaces")
        end

        updated_wo, transition = WorkManagement::Lifecycle.transition!(
          work_order: wo,
          event:,
          actor: current_actor,
          to_state: body["to_state"],
          reason: body["reason"],
          approval_id: body["approval_id"],
          blocking_approval_id: body["blocking_approval_id"],
          reviewer_principal: current_principal,
          reason_code: body["reason_code"].is_a?(String) ? body["reason_code"] : nil,
          idempotency_key:
        )

        render json: {
          data: {
            work_order: OperationsSerializer.work_order_summary(updated_wo),
            transition: OperationsSerializer.work_order_transition(transition)
          }
        }
      end
    end
  end
end
