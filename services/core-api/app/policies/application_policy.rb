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
