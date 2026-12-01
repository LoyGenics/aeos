module Api
  module V1
    # JSON for pending human actions (ActionItems::Catalog).
    module ActionItemsSerializer
      module_function

      def index(groups, limit_per_kind:)
        items = groups.flat_map(&:items)
        {
          data: items.map { item(_1) },
          meta: {
            total: groups.sum(&:total),
            returned: items.size,
            eligible: items.count(&:eligible_to_act?),
            limit_per_kind:,
            kinds: groups.map do |group|
              { kind: group.kind, total: group.total, returned: group.items.size, eligible: group.items.count(&:eligible_to_act?) }
            end
          }
        }
      end

      def item(item)
        {
          id: item.id,
          kind: item.kind,
          step: item.step,
          subject: { type: item.subject_type, id: item.subject_id, key: item.subject_key },
          title: item.title,
          company: item.company && OrganizationSerializer.company_ref(item.company),
          agent: item.agent && OrganizationSerializer.agent_ref(item.agent),
          action: item.action,
          acceptance_rule: item.acceptance_rule,
          evidence: item.evidence,
          eligible_to_act: item.eligible_to_act?,
          ineligibility_reason: item.ineligibility_reason,
          blocker: item.blocker,
          waiting_since: item.waiting_since&.utc&.iso8601
        }
      end
    end
  end
end
