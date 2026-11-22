module Api
  module V1
    # Global search across companies, org units, agents and roles, limited to
    # what the principal may see. Prefix matches rank before substring matches.
    class SearchController < BaseController
      def index
        authorize :organization, :show?
        query = params[:q].to_s.strip.first(100)
        if query.length < 2
          return render_problem(:unprocessable_content, "invalid-parameters", "Query must be at least 2 characters")
        end

        limit = params.fetch(:limit, 20).to_i.clamp(1, 50)
        term = "%#{ActiveRecord::Base.sanitize_sql_like(query)}%"
        results = companies(term) + org_units(term) + agents(term) + roles(term)
        down = query.downcase
        ranked = results.sort_by { |r| [ r[:title].downcase.start_with?(down) ? 0 : 1, TYPE_ORDER.index(r[:type]), r[:title] ] }
        render json: { data: ranked.first(limit) }
      end

      TYPE_ORDER = %w[company org_unit agent role].freeze
      PER_TYPE = 25

      private

      def companies(term)
        policy_scope(Organizations::Company).current
          .where("name ILIKE :t OR short_name ILIKE :t OR key ILIKE :t", t: term).limit(PER_TYPE)
          .map { { type: "company", key: _1.key, title: _1.name, subtitle: _1.category, company_key: _1.key } }
      end

      def org_units(term)
        policy_scope(Organizations::OrgUnit).current.where.not(kind: "company_root").includes(:company)
          .where("org_units.name ILIKE :t OR org_units.key ILIKE :t OR org_units.mandate ILIKE :t", t: term).limit(PER_TYPE)
          .map { { type: "org_unit", key: _1.key, title: _1.name, subtitle: "#{_1.kind.humanize} · #{_1.company.short_name}", company_key: _1.company.key } }
      end

      def agents(term)
        policy_scope(Workforce::Agent).status_active.includes(AgentsController::SUMMARY_INCLUDES)
          .where("agents.handle ILIKE :t OR agents.display_name ILIKE :t", t: term).limit(PER_TYPE)
          .map do |agent|
            unit = agent.primary_assignment&.position&.org_unit
            { type: "agent", key: agent.handle, title: agent.display_name,
              subtitle: unit && "#{unit.name} · #{unit.company.short_name}", company_key: unit&.company&.key }
          end
      end

      def roles(term)
        policy_scope(Workforce::Role).where("title ILIKE :t OR key ILIKE :t", t: term).limit(PER_TYPE)
          .map { { type: "role", key: _1.key, title: _1.title, subtitle: _1.critical ? "Critical role" : "Role", company_key: nil } }
      end
    end
  end
end
