module Api
  module V1
    # JSON serializers for Work Order clarification questions (ADR-0032).
    module WorkManagementSerializer
      module_function

      # `row` is a current revision; `rows` are every revision of the Work Order
      # (preloaded), from which the earlier revisions of its question are taken.
      def clarification(row, rows:, work_order:)
        run = row.asked_by_agent_run
        {
          id: row.id,
          work_order_key: work_order.key,
          sequence: row.sequence,
          label: row.label,
          revision: row.revision,
          supersedes_clarification_id: row.supersedes_clarification_id,
          status: row.status,
          question: row.question,
          blocking: row.blocking,
          asked_by: { agent_run_id: run.id, agent: OrganizationSerializer.agent_ref(run.agent) },
          analysis_digest: row.analysis_digest,
          asked_at: row.asked_at.utc.iso8601,
          answer: row.answer,
          answered_by: clarification_actor(row.answered_by),
          answered_at: row.answered_at&.utc&.iso8601,
          history: rows.select { _1.sequence == row.sequence && _1.revision < row.revision }.map { clarification_revision(_1) }
        }
      end

      def clarification_revision(row)
        {
          id: row.id,
          revision: row.revision,
          answer: row.answer,
          answered_by: clarification_actor(row.answered_by),
          answered_at: row.answered_at&.utc&.iso8601,
          recorded_at: row.created_at.utc.iso8601
        }
      end

      def clarification_actor(principal)
        principal && { principal_id: principal.id, display_name: principal.display_name }
      end
    end
  end
end
