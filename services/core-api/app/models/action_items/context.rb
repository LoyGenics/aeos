module ActionItems
  # The principal the items are computed for. Every record an item names comes
  # from that principal's Pundit policy scope, and eligibility is answered by
  # the same policies the performing endpoints use.
  Context = Data.define(:principal, :now) do
    def enterprise_id = principal.enterprise_id
    def scope(model) = Pundit.policy_scope!(principal, model)
    def policy(record) = Pundit.policy!(principal, record)

    # The total behind a page of at most `limit` rows, without a count query
    # when the page already holds everything.
    def total(scope, page, limit)
      page.size < limit ? page.size : scope.count
    end
  end
end
