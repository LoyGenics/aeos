module Api
  module V1
    # JSON serializers for scheduled operations and the Technology Radar (ADR-0023).
    module SchedulingSerializer
      module_function

      # committed_usd and occurrence_counts are computed by the controller (no queries here).
      def schedule(schedule, committed_usd:)
        {
          id: schedule.id,
          company: OrganizationSerializer.company_ref(schedule.company),
          name: schedule.name,
          description: schedule.description,
          status: schedule.status,
          trigger_kind: schedule.trigger_kind,
          run_at: time(schedule.run_at),
          cron_expression: schedule.cron_expression,
          timezone: schedule.timezone,
          event_type: schedule.event_type,
          event_filter: schedule.event_filter || {},
          target_kind: schedule.target_kind,
          target: schedule.target || {},
          overlap_policy: schedule.overlap_policy,
          max_attempts: schedule.max_attempts,
          retry_backoff_seconds: schedule.retry_backoff_seconds,
          budget_limit_usd: money(schedule.budget_limit_usd),
          budget_period: schedule.budget_period,
          budget_committed_usd: money(committed_usd),
          notify_on: Array(schedule.notify_on),
          next_run_at: time(schedule.next_run_at),
          last_occurrence_at: time(schedule.last_occurrence_at),
          created_by_principal_id: schedule.created_by_principal_id,
          created_by_display: schedule.created_by.display_name,
          paused_at: time(schedule.paused_at),
          cancelled_at: time(schedule.cancelled_at),
          status_reason: schedule.status_reason,
          created_at: time(schedule.created_at),
          updated_at: time(schedule.updated_at)
        }
      end

      def schedule_detail(schedule, committed_usd:, occurrence_counts:, now: Time.current)
        schedule(schedule, committed_usd:).merge(
          upcoming_runs: schedule.upcoming_runs(5, from: now).map { time(_1) },
          occurrence_counts: Scheduling::Occurrence::STATUSES.index_with { occurrence_counts.fetch(_1, 0) }
        )
      end

      def occurrence(occurrence)
        schedule = occurrence.schedule
        {
          id: occurrence.id,
          schedule_id: occurrence.schedule_id,
          schedule_name: schedule.name,
          company: OrganizationSerializer.company_ref(occurrence.company),
          occurrence_key: occurrence.occurrence_key,
          trigger: occurrence.trigger,
          scheduled_for: time(occurrence.scheduled_for),
          trigger_event_id: occurrence.trigger_event_id,
          status: occurrence.status,
          attempts: occurrence.attempts,
          max_attempts: schedule.max_attempts,
          next_attempt_at: time(occurrence.next_attempt_at),
          claimed_by_principal_id: occurrence.claimed_by_principal_id,
          claimed_at: time(occurrence.claimed_at),
          lease_expires_at: time(occurrence.lease_expires_at),
          finished_at: time(occurrence.finished_at),
          committed_cost_usd: money(occurrence.committed_cost_usd),
          work_order_key: occurrence.work_order&.key,
          radar_scan_id: occurrence.radar_scan_id,
          result: occurrence.result || {},
          last_error: occurrence.last_error,
          skip_reason: occurrence.skip_reason,
          target_kind: schedule.target_kind,
          target: schedule.target || {},
          created_at: time(occurrence.created_at),
          updated_at: time(occurrence.updated_at)
        }
      end

      def radar_source(source)
        {
          id: source.id,
          company: OrganizationSerializer.company_ref(source.company),
          key: source.key,
          name: source.name,
          kind: source.kind,
          base_url: source.base_url,
          status: source.status,
          note: source.note,
          authorized_by_principal_id: source.authorized_by_principal_id,
          authorized_by_display: source.authorized_by.display_name,
          authorized_at: time(source.authorized_at),
          retired_at: time(source.retired_at),
          created_at: time(source.created_at)
        }
      end

      def radar_entry(entry, now: Time.current)
        {
          id: entry.id,
          company: OrganizationSerializer.company_ref(entry.company),
          scan_id: entry.radar_scan_id,
          repository_key: entry.repository_key,
          ecosystem: entry.ecosystem,
          package_name: entry.package_name,
          current_version: entry.current_version,
          latest_version: entry.latest_version,
          current_released_at: time(entry.current_released_at),
          latest_released_at: time(entry.latest_released_at),
          version_gap: entry.version_gap,
          ring: entry.ring,
          rationale: entry.rationale,
          deprecated_message: entry.deprecated_message,
          used_in: entry.used_in || [],
          source_key: entry.source.key,
          source_url: entry.source_url,
          retrieved_at: time(entry.retrieved_at),
          content_sha256: entry.content_sha256,
          freshness: entry.freshness(now),
          age_days: entry.age_days(now),
          retired_at: time(entry.retired_at),
          retired_reason: entry.retired_reason,
          created_at: time(entry.created_at),
          locked_versions: entry.locked_versions || [],
          advisory_check: entry.advisory_check,
          advisories: entry.advisories.sort_by { [ ::TechnologyRadar::AdvisoryEvaluation::SEVERITY_RANK.fetch(_1.severity, 9), _1.advisory_id ] }
                           .map { radar_advisory_summary(_1) },
          assessment: entry.assessment
        }
      end

      def radar_advisory_summary(advisory)
        {
          id: advisory.id,
          advisory_id: advisory.advisory_id,
          aliases: advisory.aliases || [],
          summary: advisory.summary,
          severity: advisory.severity,
          version: advisory.version,
          range_check: advisory.range_check,
          affects_version: advisory.affects_version,
          fixed_versions: advisory.fixed_versions || [],
          advisory_url: advisory.advisory_url
        }
      end

      def radar_advisory(advisory, now: Time.current)
        {
          id: advisory.id,
          company: OrganizationSerializer.company_ref(advisory.company),
          scan_id: advisory.radar_scan_id,
          entry_id: advisory.radar_entry_id,
          repository_key: advisory.repository_key,
          ecosystem: advisory.ecosystem,
          package_name: advisory.package_name,
          version: advisory.version,
          advisory_id: advisory.advisory_id,
          aliases: advisory.aliases || [],
          summary: advisory.summary,
          severity: advisory.severity,
          severity_basis: advisory.severity_basis,
          cvss_score: advisory.cvss_score&.to_f,
          cvss_vector: advisory.cvss_vector,
          database_severity: advisory.database_severity,
          affected_ranges: advisory.affected_ranges || [],
          fixed_versions: advisory.fixed_versions || [],
          range_check: advisory.range_check,
          affects_version: advisory.affects_version,
          published_at: time(advisory.published_at),
          modified_at: time(advisory.modified_at),
          withdrawn_at: time(advisory.withdrawn_at),
          references: advisory.references || [],
          advisory_url: advisory.advisory_url,
          source_key: advisory.source.key,
          source_url: advisory.source_url,
          request_sha256: advisory.request_sha256,
          retrieved_at: time(advisory.retrieved_at),
          content_sha256: advisory.content_sha256,
          freshness: advisory.freshness(now),
          retired_at: time(advisory.retired_at),
          retired_reason: advisory.retired_reason,
          created_at: time(advisory.created_at)
        }
      end

      def radar_scan(scan)
        {
          id: scan.id,
          company: OrganizationSerializer.company_ref(scan.company),
          repository_key: scan.repository_key,
          status: scan.status,
          schedule_occurrence_id: scan.schedule_occurrence_id,
          started_at: time(scan.started_at),
          finished_at: time(scan.finished_at),
          dependencies_found: scan.dependencies_found,
          entries_recorded: scan.entries_recorded,
          errors_count: scan.errors_count,
          ring_counts: ::TechnologyRadar::Entry::RINGS.index_with { (scan.ring_counts || {}).fetch(_1, 0) },
          recorded_by_principal_id: scan.recorded_by_principal_id,
          created_at: time(scan.created_at)
        }
      end

      def radar_scan_detail(scan)
        radar_scan(scan).merge(report: scan.report || {}, report_markdown: scan.report_markdown.to_s)
      end

      def time(value) = value&.utc&.iso8601

      def money(value) = format("%.2f", value || 0)
    end
  end
end
