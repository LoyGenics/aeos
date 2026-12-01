module Capabilities
  # A transfer is visible with its recipient company. Importing needs manage
  # rights on the recipient company and, for a package exported from another
  # company of this enterprise, on that company too (authority over both).
  class TransferPolicy < ApplicationPolicy
    def show?
      same_enterprise? && visibility.company_ids.include?(record.recipient_company_id)
    end

    def create?
      principal.human? && same_enterprise? && can_manage_company?(record.recipient_company_id) &&
        (record.source_company_id.nil? || can_manage_company?(record.source_company_id))
    end

    # The compatibility dry run (ADR-0034) reveals the recipients' recent run
    # environments, so it needs the authority of the import it previews.
    alias evaluate? create?

    def quarantine?
      same_enterprise? && can_manage_company?(record.recipient_company_id)
    end

    alias rollback? quarantine?

    class Scope < ApplicationPolicy::Scope
      def resolve
        scope.where(enterprise_id: principal.enterprise_id, recipient_company_id: visibility.company_ids)
      end
    end
  end
end
