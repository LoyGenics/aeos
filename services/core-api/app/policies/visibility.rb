# Computes which companies a principal may see. Organization membership never
# grants access; only explicit AccessGrants do (master prompt §10.1).
#
# - Enterprise-wide grants (enterprise_admin, viewer, auditor with company_id NULL)
#   see every company in their enterprise.
# - Company-scoped grants (viewer, company_manager) see their granted companies
#   plus the holding company, whose executive structure forms the top of every
#   subsidiary's reporting chain.
# - Principals without grants see nothing.
class Visibility
  attr_reader :principal

  def initialize(principal)
    @principal = principal
  end

  def enterprise
    principal.enterprise
  end

  def company_ids
    @company_ids ||=
      if !principal.any_access?
        []
      elsif principal.enterprise_wide_access?
        Organizations::Company.where(enterprise:).pluck(:id)
      else
        holding_id = Organizations::Company.where(enterprise:, kind: "holding").pluck(:id)
        (holding_id + principal.granted_company_ids).uniq
      end
  end

  def companies
    Organizations::Company.where(enterprise:, id: company_ids)
  end

  def company?(company)
    company.enterprise_id == enterprise.id && company_ids.include?(company.id)
  end

  def enterprise_wide?
    principal.enterprise_wide_access?
  end
end
