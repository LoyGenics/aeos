module Api
  module V1
    # JSON serializers for the AI Academy (ADR-0028).
    module AcademySerializer
      module_function

      # Display names of the briefs' target roles and capabilities, loaded once for a list.
      def target_names(briefs)
        return { roles: {}, capabilities: {} } if briefs.empty?

        enterprise_id = briefs.first.enterprise_id
        { roles: Workforce::Role.where(enterprise_id:, key: briefs.flat_map(&:target_role_keys).uniq).pluck(:key, :title).to_h,
          capabilities: Capabilities::Capability.where(enterprise_id:, key: briefs.flat_map(&:target_capability_keys).uniq).pluck(:key, :name).to_h }
      end

      def brief(brief, now: Time.current, names: target_names([ brief ]))
        targets = brief.targets
        roles = names[:roles]
        capabilities = names[:capabilities]
        {
          id: brief.id,
          company: OrganizationSerializer.company_ref(brief.company),
          topic_key: brief.topic_key,
          kind: brief.kind,
          title: brief.title,
          summary: brief.summary,
          authority: brief.document["authority"],
          generation_method: brief.document.dig("generation", "method"),
          version: brief.version,
          digest: brief.digest,
          sources: brief.sources,
          target_roles: targets["roles"].map { { key: _1["key"], name: roles[_1["key"]], basis: _1["basis"] } },
          target_capabilities: targets["capabilities"].map { { key: _1["key"], name: capabilities[_1["key"]], basis: _1["basis"] } },
          priority: brief.priority,
          priority_basis: brief.priority_basis,
          freshness: brief.freshness(now),
          evidence_observed_at: time(brief.evidence_observed_at),
          generated_at: time(brief.generated_at),
          retired_at: time(brief.retired_at),
          retired_reason: brief.retired_reason,
          superseded_by_brief_id: brief.superseded_by_brief_id,
          created_at: time(brief.created_at)
        }
      end

      def brief_detail(brief, history:)
        brief(brief).merge(
          document: brief.document,
          body_markdown: brief.body_markdown,
          history: history.map do |version|
            { id: version.id, version: version.version, digest: version.digest, generated_at: time(version.generated_at),
              retired_at: time(version.retired_at), retired_reason: version.retired_reason }
          end
        )
      end

      def practice_assignment(assignment)
        {
          id: assignment.id,
          brief_id: assignment.brief_id,
          brief_version: assignment.brief.version,
          brief_digest: assignment.brief.digest,
          learner: OrganizationSerializer.agent_ref(assignment.learner),
          work_order: OperationsSerializer.work_order_summary(assignment.work_order),
          created_at: time(assignment.created_at)
        }
      end

      def build_result(result)
        {
          company: OrganizationSerializer.company_ref(result.company),
          created: result.count("created"),
          superseded: result.count("superseded"),
          refreshed: result.count("refreshed"),
          unchanged: result.count("unchanged"),
          retired: result.count("retired"),
          current: result.current,
          topics: result.topics.map { { topic_key: _1[:topic_key], outcome: _1[:outcome], brief_id: _1[:brief_id] } }
        }
      end

      def time(value) = value&.utc&.iso8601
    end
  end
end
