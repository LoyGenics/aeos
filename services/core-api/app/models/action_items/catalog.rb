module ActionItems
  # Pending human actions (directive v5.1 §3), aggregated read-only across the
  # contexts that own them, for one principal: Work Order approvals and
  # acceptances, lesson verification and review, skill and transfer
  # assessments, Academy practice decisions and blocked execution backends.
  # Nothing here performs a step; each item says what to do, the exact rule the
  # performing endpoint enforces, the evidence, and whether this principal is
  # eligible. Agents and services are never eligible for a person-only step.
  #
  # Extension point: a provider is a module with `KIND` (a value of the OpenAPI
  # `ActionItemKind` enum) and `collect(context, limit:)` returning
  # `[total, items]`, where `items` are at most `limit` ActionItems::Item built
  # from the principal's policy scope with a bounded number of queries
  # (independent of the number of items). To add a kind (for example
  # clarification questions), write the provider, append it to PROVIDERS, add
  # its KIND to `ActionItemKind` in packages/contracts/openapi/core-api.v1.yaml
  # and give it a label and link in apps/manager-web
  # (src/features/needs-you/actionItemKinds.ts).
  module Catalog
    PROVIDERS = [
      ClarificationAnswers,
      WorkOrderApprovals,
      WorkOrderAcceptances,
      LessonVerifications,
      LessonReviews,
      SkillAssessments,
      TransferAssessments,
      PracticeDecisions,
      BackendUnblocks
    ].freeze

    # Items returned per kind; the per-kind total is always the full count.
    LIMIT_PER_KIND = 100

    Group = Data.define(:kind, :total, :items)

    module_function

    def kinds = PROVIDERS.map { _1::KIND }

    def collect(principal:, kinds: self.kinds, now: Time.current)
      context = Context.new(principal:, now:)
      PROVIDERS.select { kinds.include?(_1::KIND) }.map do |provider|
        total, items = provider.collect(context, limit: LIMIT_PER_KIND)
        Group.new(kind: provider::KIND, total:, items:)
      end
    end
  end
end
