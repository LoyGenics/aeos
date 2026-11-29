module Scheduling
  # A person's standing instruction to run an operation once, on a cron
  # schedule or when a domain event occurs (ADR-0023). Targets are a Work Order
  # template (the Work Order still needs a person or a standing approval policy
  # to be approved) or a deterministic operation such as a Technology Radar scan.
  class Schedule < ApplicationRecord
    self.table_name = "schedules"

    include EnterpriseScoped

    STATUSES = %w[active paused cancelled completed].freeze
    TRIGGER_KINDS = %w[once cron event].freeze
    TARGET_KINDS = %w[work_order_template technology_radar_scan evolution_expire_temporary].freeze
    # Deterministic operations core-api executes itself when the leasing worker
    # asks (POST /schedule_occurrences/:id/operation). They act on the whole
    # enterprise, so only enterprise admins create or manage such schedules.
    CORE_OPERATIONS = %w[evolution_expire_temporary].freeze
    OVERLAP_POLICIES = %w[skip queue allow].freeze
    BUDGET_PERIODS = %w[day week month].freeze
    NOTIFY_ON = %w[succeeded failed skipped].freeze
    # Events a schedule may react to. schedule.* events are excluded so a
    # schedule can never trigger itself through its own outcomes.
    EVENT_TYPES = %w[
      work_order.state_changed approval.resolved agent_run.completed agent_run.failed
      experience.episode_recorded technology_radar.scan_recorded
    ].freeze
    MIN_CRON_INTERVAL_SECONDS = 300
    MAX_EVENT_FILTER_KEYS = 5
    REPOSITORY_KEY_FORMAT = /\A[a-z0-9][a-z0-9._-]{0,62}\z/
    WORK_ORDER_TEMPLATE_KEYS = %w[title description risk budget requirements acceptance_criteria required_capabilities submit_for_approval].freeze

    enum :status, STATUSES.index_by(&:itself), prefix: true, validate: true
    enum :trigger_kind, TRIGGER_KINDS.index_by(&:itself), prefix: :trigger, validate: true
    enum :target_kind, TARGET_KINDS.index_by(&:itself), prefix: :target, validate: true
    enum :overlap_policy, OVERLAP_POLICIES.index_by(&:itself), prefix: :overlap, validate: true
    enum :budget_period, BUDGET_PERIODS.index_by(&:itself), prefix: :budget, validate: true

    belongs_to :company, class_name: "Organizations::Company"
    belongs_to :created_by, class_name: "Identity::Principal", foreign_key: :created_by_principal_id
    has_many :occurrences, class_name: "Scheduling::Occurrence", inverse_of: :schedule

    validates :name, presence: true, length: { in: 3..120 }
    validates :description, length: { maximum: 2000 }
    validates :max_attempts, numericality: { only_integer: true, in: 1..10 }
    validates :retry_backoff_seconds, numericality: { only_integer: true, in: 10..3600 }
    validates :budget_limit_usd, numericality: { greater_than_or_equal_to: 0, less_than: 10**10 }
    validate { validate_same_enterprise(:company, :created_by) }
    validate :validate_trigger
    validate :validate_target
    validate :validate_notify_on
    validate :validate_budget_covers_one_occurrence

    scope :newest_first, -> { order(created_at: :desc) }

    def cron
      return nil unless trigger_cron? && cron_expression.present?

      @cron = nil if @cron&.source != cron_expression.strip || @cron&.time_zone_name != timezone
      @cron ||= CronExpression.parse(cron_expression, timezone)
    end

    def zone
      CronExpression.time_zone!(timezone)
    end

    def core_operation?
      CORE_OPERATIONS.include?(target_kind)
    end

    # First run time after `time` for time-based triggers.
    def run_time_after(time)
      case trigger_kind
      when "cron" then cron.next_after(time)
      when "once" then run_at && run_at > time ? run_at : nil
      end
    end

    def upcoming_runs(count = 5, from: Time.current)
      return [] unless status_active? || status_paused?

      case trigger_kind
      when "cron" then cron.upcoming([ from, next_run_at || from ].compact.max - 1.second, count)
      when "once" then next_run_at ? [ next_run_at ] : []
      else []
      end
    end

    # The most an occurrence of this schedule can commit against its budget:
    # a Work Order commits its template budget limit (the most it may spend);
    # deterministic operations make no paid calls.
    def committed_cost_per_occurrence
      return BigDecimal("0") unless target_work_order_template?

      limit = (target || {}).dig("budget", "limit")
      BigDecimal((limit.presence || WorkManagement::WorkOrder::DEFAULT_BUDGET["limit"]).to_s)
    rescue ArgumentError
      BigDecimal("0")
    end

    def budget_period_start(now = Time.current)
      local = now.in_time_zone(zone)
      case budget_period
      when "day" then local.beginning_of_day
      when "week" then local.beginning_of_week(:monday)
      else local.beginning_of_month
      end
    end

    def budget_committed_usd(now = Time.current)
      occurrences.where(status: %w[claimed succeeded]).where(claimed_at: budget_period_start(now)..).sum(:committed_cost_usd)
    end

    # Committed amounts of many schedules in their current budget periods, in one query.
    def self.budget_committed_by_id(schedules, now = Time.current)
      starts = schedules.to_h { [ _1.id, _1.budget_period_start(now) ] }
      totals = Hash.new { BigDecimal("0") }
      return totals if starts.empty?

      Occurrence.where(schedule_id: starts.keys, status: %w[claimed succeeded]).where(claimed_at: starts.values.min..)
                .pluck(:schedule_id, :claimed_at, :committed_cost_usd).each do |id, claimed_at, cost|
        totals[id] += cost if claimed_at >= starts[id]
      end
      totals
    end

    private

    def validate_trigger
      begin
        zone
      rescue CronExpression::InvalidError => error
        errors.add(:timezone, error.message)
        return
      end

      case trigger_kind
      when "once"
        errors.add(:run_at, "is required for a one-time schedule") if run_at.blank?
        errors.add(:cron_expression, "must be empty for a one-time schedule") if cron_expression.present?
      when "cron"
        validate_cron
      when "event"
        errors.add(:event_type, "must be one of #{EVENT_TYPES.join(', ')}") unless EVENT_TYPES.include?(event_type)
        validate_event_filter
      end
      errors.add(:event_type, "is only allowed for event-triggered schedules") if event_type.present? && !trigger_event?
    end

    def validate_cron
      expression = cron
      if expression.nil?
        errors.add(:cron_expression, "is required for a recurring schedule")
        return
      end
      # The interval depends only on the expression and time zone; it is computed
      # when they are set, not on every bookkeeping save of the schedule.
      return unless new_record? || will_save_change_to_cron_expression? || will_save_change_to_timezone?

      interval = expression.min_interval_seconds
      if interval && interval < MIN_CRON_INTERVAL_SECONDS
        errors.add(:cron_expression, "fires more often than every #{MIN_CRON_INTERVAL_SECONDS / 60} minutes")
      end
    rescue CronExpression::InvalidError => error
      errors.add(:cron_expression, error.message)
    end

    def validate_event_filter
      filter = event_filter
      unless filter.is_a?(Hash) && filter.size <= MAX_EVENT_FILTER_KEYS
        errors.add(:event_filter, "must be an object with at most #{MAX_EVENT_FILTER_KEYS} keys")
        return
      end
      filter.each do |key, value|
        errors.add(:event_filter, "keys must be snake_case field names") unless key.to_s.match?(/\A[a-z][a-z0-9_]{0,62}\z/)
        errors.add(:event_filter, "values must be strings, booleans or null") unless value.nil? || value == true || value == false || value.is_a?(String)
      end
    end

    def validate_target
      unless target.is_a?(Hash)
        errors.add(:target, "must be an object")
        return
      end

      case target_kind
      when "technology_radar_scan"
        errors.add(:target, "repository_key must match #{REPOSITORY_KEY_FORMAT.source}") unless target["repository_key"].to_s.match?(REPOSITORY_KEY_FORMAT)
        errors.add(:target, "only repository_key is allowed for a radar scan") if (target.keys - %w[repository_key]).any?
      when "evolution_expire_temporary"
        errors.add(:target, "must be an empty object for the expiry sweep (it always covers the whole enterprise)") if target.any?
      when "work_order_template"
        validate_work_order_template
      end
    end

    def validate_work_order_template
      unknown = target.keys - WORK_ORDER_TEMPLATE_KEYS
      errors.add(:target, "unknown template keys: #{unknown.join(', ')}") if unknown.any?
      title = target["title"].to_s.strip
      errors.add(:target, "title must be 3 to 180 characters") unless title.length.between?(3, 180)
      risk = target["risk"]
      if risk.present?
        classification = risk.is_a?(Hash) ? risk["classification"] : nil
        errors.add(:target, "risk.classification must be one of #{WorkManagement::WorkOrder::RISK_CLASSIFICATIONS.join(', ')}") unless
          WorkManagement::WorkOrder::RISK_CLASSIFICATIONS.include?(classification)
      end
      limit = target.dig("budget", "limit") if target["budget"].is_a?(Hash)
      if target["budget"].present? && !(target["budget"].is_a?(Hash) && limit.to_s.match?(/\A[0-9]{1,10}(\.[0-9]{1,2})?\z/))
        errors.add(:target, "budget.limit must be a non-negative amount in USD")
      end
      %w[requirements acceptance_criteria required_capabilities].each do |key|
        errors.add(:target, "#{key} must be an array") if target.key?(key) && !target[key].is_a?(Array)
      end
      errors.add(:target, "submit_for_approval must be a boolean") if target.key?("submit_for_approval") && ![ true, false ].include?(target["submit_for_approval"])
    end

    def validate_notify_on
      values = Array(notify_on)
      errors.add(:notify_on, "may only contain #{NOTIFY_ON.join(', ')}") unless (values - NOTIFY_ON).empty?
    end

    def validate_budget_covers_one_occurrence
      return if budget_limit_usd.nil? || errors.include?(:target)

      if committed_cost_per_occurrence > budget_limit_usd
        errors.add(:budget_limit_usd, "#{budget_limit_usd.to_s('F')} cannot cover one occurrence (#{committed_cost_per_occurrence.to_s('F')} USD committed per Work Order)")
      end
    end
  end
end
