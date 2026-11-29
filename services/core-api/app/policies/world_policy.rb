# Read access to Living World scenes and visual state projections (ADR-0014).
class WorldPolicy < ApplicationPolicy
  def show? = principal.any_access?
end
