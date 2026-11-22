# Read access to the enterprise overview and organization structure.
class OrganizationPolicy < ApplicationPolicy
  def show? = principal.any_access?
end
