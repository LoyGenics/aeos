module Api
  module V1
    # Customer requests (ADR-0025): intake, list and detail with plan versions,
    # progress roll-up and blockers; lifecycle events, delivery and the
    # customer's acceptance. Plans live in CustomerRequestPlansController.
    class CustomerRequestsController < BaseController
      INCLUDES = [ :company, :requesting_company, :submitted_by,
                   { parent_work_order: %i[company requesting_company responsible_org_unit responsible_agent] },
                   { plans: %i[authored_by decided_by supersedes trigger_work_order] } ].freeze
      CREATE_FIELDS = %w[title requester_name requester_contact requester_organization problem_statement desired_outcome
                         constraints attachments priority idempotency_key].freeze
      API_EVENTS = %w[start_analysis decline start_delivery].freeze
      DECISION_EVENTS = %w[decline start_delivery].freeze

      rescue_from CustomerIntake::Lifecycle::Error, CustomerIntake::Delivery::Error, WorkManagement::Lifecycle::TransitionError do |error|
        render_problem(:unprocessable_content, "customer-request-rejected", "Customer request change rejected", detail: error.message)
      end
      rescue_from CustomerIntake::Lifecycle::IdempotencyConflict do |error|
        render_problem(:unprocessable_content, "idempotency-key-conflict", "Idempotency key already used", detail: error.message)
      end
      rescue_from CustomerIntake::Delivery::NotPermitted do |error|
        render_problem(:forbidden, "forbidden", "You are not permitted to perform this action", detail: error.message)
      end

      def index
        authorize CustomerIntake::CustomerRequest
        page, per_page = page_params
        scope = policy_scope(CustomerIntake::CustomerRequest)
        scope = scope.where(state: params[:state]) if params[:state].present?
        if params[:company].present?
          scope = scope.where(company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id))
        end
        total = scope.count
        requests = scope.includes(:company, :requesting_company, :parent_work_order, :plans).newest_first.offset((page - 1) * per_page).limit(per_page)
        render json: { data: requests.map { CustomerIntakeSerializer.request_summary(_1) }, meta: { page:, per_page:, total: } }
      end

      def show
        req = find_request
        authorize req
        render json: { data: detail(req) }
      end

      def create
        authorize CustomerIntake::CustomerRequest, :create?
        body = json_body
        company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"].to_s.strip)
        return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key") unless company

        authorize CustomerIntake::CustomerRequest.new(enterprise: current_principal.enterprise, company:), :create?
        requesting_company = nil
        if body["requesting_company_key"].present?
          requesting_company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["requesting_company_key"])
          return render_problem(:unprocessable_content, "invalid-parameters", "Unknown requesting_company_key") unless requesting_company
        end

        req, created = CustomerIntake::Lifecycle.create!(
          enterprise: current_principal.enterprise, company:, principal: current_principal, actor: current_actor,
          attributes: body.slice(*CREATE_FIELDS).merge("requesting_company_id" => requesting_company&.id)
        )
        render json: { data: CustomerIntakeSerializer.request_summary(req) }, status: created ? :created : :ok
      end

      def transitions
        req = find_request
        event = json_body["event"].to_s
        authorize req, DECISION_EVENTS.include?(event) ? :decide? : :contribute?
        unless API_EVENTS.include?(event)
          return render_problem(:unprocessable_content, "invalid-parameters", "event must be one of #{API_EVENTS.join(', ')}",
                                detail: "Plans move a request to planned; delivery and the customer's answer have their own endpoints.")
        end

        CustomerIntake::Lifecycle.transition!(request: req, event:, actor: current_actor, reason: json_body["reason"])
        render json: { data: CustomerIntakeSerializer.request_summary(req.reload) }
      end

      def delivery
        req = find_request
        authorize req, :decide?
        CustomerIntake::Delivery.deliver!(request: req, principal: current_principal, note: json_body["note"], actor: current_actor)
        render json: { data: CustomerIntakeSerializer.request_summary(req.reload) }
      end

      def customer_acceptance
        req = find_request
        authorize req, :decide?
        body = json_body
        CustomerIntake::Delivery.record_acceptance!(request: req, principal: current_principal, decision: body["decision"],
                                                    note: body["note"], actor: current_actor)
        render json: { data: CustomerIntakeSerializer.request_summary(req.reload) }
      end

      private

      def find_request
        policy_scope(CustomerIntake::CustomerRequest).includes(INCLUDES).find_by!(key: params[:key])
      end

      def detail(req)
        progress = CustomerIntake::Progress.new(
          req,
          stale_run_minutes: bounded_param(:stale_run_minutes, CustomerIntake::Progress::DEFAULT_STALE_RUN_MINUTES, 1..1440),
          approval_pending_hours: bounded_param(:approval_pending_hours, CustomerIntake::Progress::DEFAULT_APPROVAL_PENDING_HOURS, 1..720),
          visible_company_ids: visibility.company_ids
        )
        work_order_keys = WorkManagement::WorkOrder.where(id: req.plans.flat_map { _1.work_order_map.values }).pluck(:id, :key).to_h
        events = req.events.order(:occurred_at, :created_at)
        CustomerIntakeSerializer.request_detail(req, progress:, events:, work_order_keys:)
      end

      def bounded_param(name, default, range)
        value = Integer(params[name], exception: false)
        value ? value.clamp(range.min, range.max) : default
      end
    end
  end
end
