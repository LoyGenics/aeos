module Api
  module V1
    # Standing approval policies (ADR-0018): bounded, revocable pre-authorization
    # of before-execution approvals for low-risk Work Orders of one company.
    class StandingApprovalPoliciesController < BaseController
      INCLUDES = %i[company created_by revoked_by].freeze

      rescue_from Governance::StandingApprovalPolicies::Error do |error|
        render_problem(:unprocessable_content, "standing-approval-policy-error", "Standing approval policy rejected", detail: error.message)
      end

      def index
        authorize Governance::StandingApprovalPolicy
        scope = policy_scope(Governance::StandingApprovalPolicy).includes(INCLUDES).order(created_at: :desc)
        render json: { data: scope.limit(200).map { OperationsSerializer.standing_approval_policy(_1) } }
      end

      def create
        authorize Governance::StandingApprovalPolicy, :create?
        body = json_body
        company = Organizations::Company.find_by(enterprise: current_principal.enterprise, key: body["company_key"].to_s)
        return render_problem(:unprocessable_content, "invalid-parameters", "Unknown company_key") unless company

        authorize Governance::StandingApprovalPolicy.new(enterprise: current_principal.enterprise, company:), :create?
        policy = Governance::StandingApprovalPolicies.create!(company:, principal: current_principal, expires_in_days: body["expires_in_days"],
                                                              note: body["note"], actor: current_actor)
        render json: { data: OperationsSerializer.standing_approval_policy(policy) }, status: :created
      end

      def revoke
        policy = policy_scope(Governance::StandingApprovalPolicy).includes(INCLUDES).find(params[:id])
        authorize policy, :revoke?
        revoked = Governance::StandingApprovalPolicies.revoke!(policy:, principal: current_principal, actor: current_actor)
        render json: { data: OperationsSerializer.standing_approval_policy(revoked) }
      end
    end
  end
end
