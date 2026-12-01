module ActionItems
  # Shared wording of why a principal may not perform a human step.
  module Eligibility
    module_function

    def not_person(principal, step)
      "only a person can #{step}; #{principal.kind} principals never do"
    end

    def no_manage(company)
      return "this enterprise-wide record needs enterprise administration" unless company

      "you need manage rights on #{company.name} (company manager or enterprise administrator)"
    end
  end
end
