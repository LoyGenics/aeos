module TechnologyRadar
  # Recorded advisories are read-only through the API; they are written only by
  # ScanRecorder when a scan is recorded (ADR-0028).
  class AdvisoryPolicy < ApplicationPolicy
    def index? = principal.any_access?

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, company_id: visibility.company_ids)
      end
    end
  end
end
