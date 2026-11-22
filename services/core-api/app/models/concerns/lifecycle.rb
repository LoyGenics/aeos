# Organizational lifecycle shared by companies, org units and positions
# (master prompt §7.4). Rows are retired or merged — never deleted — so that
# historical ownership and reporting relationships remain queryable.
module Lifecycle
  extend ActiveSupport::Concern

  STATES = %w[proposed review pilot active reassessment merged retired].freeze
  ENDED_STATES = %w[merged retired].freeze

  included do
    enum :lifecycle_state, STATES.index_by(&:itself), prefix: :lifecycle, validate: true

    scope :current, -> { where.not(lifecycle_state: ENDED_STATES) }
  end

  def ended?
    ENDED_STATES.include?(lifecycle_state)
  end
end
