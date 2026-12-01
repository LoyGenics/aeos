module Api
  module V1
    module Evolution
      # Read-only anti-sprawl report (C-14.5-01, ADR-0037).
      class SprawlReportsController < BaseController
        def show
          authorize ::Evolution::SprawlReport, :show?, policy_class: ::Evolution::SprawlReportPolicy

          companies = visibility.companies
          companies = companies.where(key: params[:company]) if params[:company].present?
          refs = companies.to_a.index_by(&:id)
          report = ::Evolution::SprawlReport.call(enterprise: current_principal.enterprise, company_ids: refs.keys)
          findings = report[:findings].map do |finding|
            finding.except(:company_id).merge(company: OrganizationSerializer.company_ref(refs.fetch(finding[:company_id])))
          end
          render json: { data: report.merge(findings:) }
        end
      end
    end
  end
end
