module Api
  module V1
    class CapabilitiesController < BaseController
      def index
        authorize Capabilities::Capability
        capabilities = policy_scope(Capabilities::Capability).order(:name)
        if params[:q].present?
          term = "%#{ActiveRecord::Base.sanitize_sql_like(params[:q].to_s.strip.first(100))}%"
          capabilities = capabilities.where("capabilities.name ILIKE :t OR capabilities.key ILIKE :t OR capabilities.description ILIKE :t", t: term)
        end
        owners = Capabilities::Ownership.current.where(capability_id: capabilities.select(:id))
                                        .joins(:org_unit).where(org_units: { company_id: visibility.company_ids })
                                        .includes(org_unit: :company)
        owners = owners.where(org_units: { company_id: Organizations::Company.where(enterprise: current_principal.enterprise, key: params[:company]).select(:id) }) if params[:company].present?
        owners_by_capability = owners.group_by(&:capability_id)
        capabilities = capabilities.select { owners_by_capability.key?(_1.id) } if params[:company].present?

        render json: { data: capabilities.map { GovernanceSerializer.capability(_1, owners: owners_by_capability.fetch(_1.id, [])) } }
      end

      def match
        authorize Capabilities::Capability, :index?
        raw = params[:capabilities]
        keys =
          case raw
          when Array then raw.map(&:to_s)
          when String then raw.split(",")
          else []
          end
        keys = keys.map(&:strip).reject(&:blank?).uniq
        if keys.empty?
          return render_problem(:unprocessable_content, "invalid-parameters", "capabilities query parameter is required")
        end

        result = Execution::CapabilityMatcher.match(
          enterprise: current_principal.enterprise,
          capability_keys: keys,
          visible_company_ids: visibility.company_ids
        )
        render json: { data: result }
      end
    end
  end
end
