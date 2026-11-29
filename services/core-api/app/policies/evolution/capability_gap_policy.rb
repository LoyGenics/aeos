module Evolution
  # Capability gaps are computed on demand from Work Orders, runs and episodes
  # in the companies the principal can see (Evolution::CapabilityGapDetector).
  class CapabilityGapPolicy < ApplicationPolicy
    def index? = principal.any_access?
  end
end
