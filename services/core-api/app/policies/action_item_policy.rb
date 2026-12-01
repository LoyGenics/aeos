# Read access to the pending human actions of the signed-in principal
# (ActionItems::Catalog). Every record behind an item comes from the owning
# context's policy scope, and eligibility from the policies of the endpoints
# that perform each step.
class ActionItemPolicy < ApplicationPolicy
  def index? = principal.any_access?
end
