# Read access to the Operations Network graph projections, Work Order traces,
# investigations and organization change history (ADR-0026). Every query
# behind these endpoints is additionally limited to the principal's visible
# companies through the owning contexts' policy scopes.
class OperationsNetworkPolicy < ApplicationPolicy
  def show? = principal.any_access?
end
