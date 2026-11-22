module Api
  module V1
    class RolesController < BaseController
      def index
        authorize Workforce::Role
        roles = policy_scope(Workforce::Role).order(critical: :desc, title: :asc)
        roles = roles.critical if ActiveModel::Type::Boolean.new.cast(params[:critical])
        if params[:q].present?
          term = "%#{ActiveRecord::Base.sanitize_sql_like(params[:q].to_s.strip.first(100))}%"
          roles = roles.where("title ILIKE :t OR key ILIKE :t", t: term)
        end
        coverage = Workforce::RoleCoverage.new(enterprise: current_principal.enterprise, company_ids: visibility.company_ids)

        render json: { data: roles.map do |role|
          position_count, staffed_count = coverage.coverage(role)
          WorkforceSerializer.role(role, position_count:, staffed_count:)
        end }
      end
    end
  end
end
