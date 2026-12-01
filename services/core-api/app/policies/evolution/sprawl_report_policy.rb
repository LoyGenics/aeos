module Evolution
  # The anti-sprawl report is computed on demand over the organization of the
  # companies the principal can see (Evolution::SprawlReport, ADR-0037).
  class SprawlReportPolicy < ApplicationPolicy
    def show? = principal.any_access?
  end
end
