module Aeos
  # Data classification vocabulary (ADR-0040), lowest first. The same three levels
  # are the execution router's `DataSensitivity` (packages/execution/src/router.ts,
  # an AI connection's `max_data_classification`) and an experience episode's
  # `access.classification` (experience-episode.v1).
  module DataClassification
    LEVELS = %w[internal confidential restricted].freeze

    module_function

    # Unknown values rank above `restricted`, so a comparison with them fails closed.
    def rank(level)
      LEVELS.index(level.to_s) || LEVELS.size
    end

    def exceeds?(level, ceiling)
      rank(level) > rank(ceiling)
    end

    # The highest level of `levels`; `internal` when there are none.
    def highest(levels)
      Array(levels).max_by { rank(_1) } || LEVELS.first
    end
  end
end
