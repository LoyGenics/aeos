module Workforce
  # Computes how many positions (and staffed positions) cover each role, within
  # a set of visible companies. A critical role with zero covering positions is
  # a capability gap — reported, never silently filled.
  class RoleCoverage
    def initialize(enterprise:, company_ids:)
      @enterprise = enterprise
      @company_ids = company_ids
    end

    # { role_key => [position_count, staffed_count] }
    def counts_by_role_key
      @counts_by_role_key ||= begin
        scope = Position.current.where(enterprise: @enterprise).joins(:role, :org_unit).where(org_units: { company_id: @company_ids })
        totals = scope.group("roles.key").count
        staffed = scope.where(id: PositionAssignment.current.select(:position_id)).group("roles.key").count
        totals.to_h { |key, count| [ key, [ count, staffed.fetch(key, 0) ] ] }
      end
    end

    def coverage(role)
      role.coverage_keys.map { counts_by_role_key.fetch(_1, [ 0, 0 ]) }.transpose.map(&:sum).then { _1.empty? ? [ 0, 0 ] : _1 }
    end

    def critical_gaps
      Role.where(enterprise: @enterprise).critical.select { coverage(_1).first.zero? }
    end
  end
end
