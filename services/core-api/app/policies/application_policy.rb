# Pundit base policy. The "user" is always an Identity::Principal; every policy
# denies by default and every scope filters by the principal's enterprise.
class ApplicationPolicy
  attr_reader :principal, :record

  def initialize(principal, record)
    @principal = principal
    @record = record
  end

  def index? = false
  def show? = false

  private

  def visibility
    @visibility ||= Visibility.new(principal)
  end

  def same_enterprise?
    record.respond_to?(:enterprise_id) && record.enterprise_id == principal.enterprise_id
  end

  def enterprise_admin?
    principal.has_role?(:enterprise_admin)
  end

  def can_manage_company?(company_id)
    return true if enterprise_admin?
    return false if company_id.blank?

    principal.grant_roles.any? { |g| g.role == "company_manager" && g.company_id == company_id }
  end

  def can_manage_any_company?
    enterprise_admin? || principal.has_role?(:company_manager)
  end

  class Scope
    attr_reader :principal, :scope

    def initialize(principal, scope)
      @principal = principal
      @scope = scope
    end

    def resolve
      scope.none
    end

    private

    def visibility
      @visibility ||= Visibility.new(principal)
    end
  end
end
