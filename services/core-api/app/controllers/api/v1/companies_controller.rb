module Api
  module V1
    class CompaniesController < BaseController
      POSITION_INCLUDES = [ :role, { current_assignment: :agent }, { current_reporting_line: :manager_position } ].freeze

      def index
        authorize Organizations::Company
        companies = policy_scope(Organizations::Company).current.ordered.to_a
        ceos = ceo_positions(companies.map(&:id))
        counts = company_counts(companies.map(&:id))

        render json: { data: companies.map { |c| OrganizationSerializer.company_summary(c, ceo: ceos[c.id], counts: counts[c.id]) } }
      end

      def show
        company = policy_scope(Organizations::Company).find_by!(key: params[:key])
        authorize company

        units = Organizations::OrgUnit.current.where(company:).ordered.to_a
        positions = Workforce::Position.current.where(org_unit_id: units.map(&:id)).includes(POSITION_INCLUDES).ordered.to_a
        root = units.find(&:company_root?) or raise ActiveRecord::RecordNotFound
        units_by_parent = units.group_by(&:parent_id)
        positions_by_unit = positions.group_by(&:org_unit_id)
        ceo = positions.find { _1.id == root.head_position_id }

        summary = OrganizationSerializer.company_summary(company, ceo:, counts: company_counts([ company.id ])[company.id])
        root_node = OrganizationSerializer.org_unit_node(root, units_by_parent:, positions_by_unit:)
        render json: { data: summary.merge(root_unit: root_node) }
      end

      private

      def ceo_positions(company_ids)
        roots = Organizations::OrgUnit.where(company_id: company_ids, kind: "company_root")
                                      .includes(head_position: POSITION_INCLUDES)
        roots.to_h { [ _1.company_id, _1.head_position ] }
      end

      def company_counts(company_ids)
        units = Organizations::OrgUnit.current.where(company_id: company_ids)
        positions = Workforce::Position.current.joins(:org_unit).merge(units)
        unit_counts = units.where.not(kind: "company_root").group(:company_id).count
        department_counts = units.department.group(:company_id).count
        position_counts = positions.group("org_units.company_id").count
        agent_counts = positions.joins(:current_assignment).group("org_units.company_id").distinct.count("position_assignments.agent_id")
        company_ids.index_with do |id|
          { units: unit_counts.fetch(id, 0), departments: department_counts.fetch(id, 0),
            positions: position_counts.fetch(id, 0), agents: agent_counts.fetch(id, 0) }
        end
      end
    end
  end
end
